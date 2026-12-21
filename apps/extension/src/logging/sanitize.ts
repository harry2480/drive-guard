/**
 * ログ保存前の共通サニタイズ処理（要件 FR-045・FR-029・FR-032）。
 *
 * トークン・Cookie・Authorization ヘッダー・パスワード・ハッシュ・リカバリーコード・
 * 秘密鍵・認証チャレンジ/アサーション等を、キー名と値パターンの両面から除去する。
 * 副作用のない純粋関数として実装し、chrome API・ストレージ・DOM に依存しない。
 */

/** 除去した箇所に置き換える文字列 */
export const REDACTED = '[REDACTED]';

/** 切り詰めた末尾に付与する文字列 */
const TRUNCATED_SUFFIX = '…[TRUNCATED]';

export const MAX_ERROR_MESSAGE_LENGTH = 2000;
export const MAX_STACK_TRACE_LENGTH = 8000;

/**
 * 正規化したキー名（小文字・英数字のみ）にこれらを含む場合は機密情報とみなす。
 * 誤検知で情報が欠けるのは許容し、取りこぼしを避ける（安全側）。
 */
const SENSITIVE_KEY_FRAGMENTS = [
	'token',
	'password',
	'passwd',
	'passphrase',
	'secret',
	'cookie',
	'authorization',
	'privatekey',
	'apikey',
	'credential',
	'recoverycode',
	'challenge',
	'assertion',
	'attestation',
	'signature',
	'clientdatajson',
	'authenticatordata',
	'userhandle',
	'biometric',
	'hash',
	'session',
	'nonce',
	'filecontent',
	'responsebody',
	'requestbody',
] as const;

/** 部分一致では誤検知が多いため、正規化後の完全一致でのみ機密とみなすキー名 */
const SENSITIVE_EXACT_KEYS = new Set(['code', 'body', 'auth', 'pwd', 'pin', 'sid', 'key', 'otp']);

const normalizeKey = (key: string): string => key.toLowerCase().replace(/[^a-z0-9]/g, '');

/** キー名が保存禁止情報を指すかを判定する */
export const isSensitiveKey = (key: string): boolean => {
	const normalized = normalizeKey(key);
	if (SENSITIVE_EXACT_KEYS.has(normalized)) {
		return true;
	}
	return SENSITIVE_KEY_FRAGMENTS.some((fragment) => normalized.includes(fragment));
};

type Rule = {
	readonly pattern: RegExp;
	readonly replace: (match: string, ...groups: string[]) => string;
};

/** 値の形だけで機密と判断できるパターン。上から順に適用する */
const VALUE_RULES: readonly Rule[] = [
	// PEM 形式の秘密鍵（終端が欠けていても末尾まで除去する）
	{
		pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
		replace: () => REDACTED,
	},
	// 認証系ヘッダーの行（値は行末まで除去する）
	{
		pattern: /\b(proxy-authorization|authorization|set-cookie|cookie)(\s*[:=]\s*)[^\r\n]*/gi,
		replace: (_match, name = '', separator = '') => `${name}${separator}${REDACTED}`,
	},
	// Authorization スキーム付きの資格情報
	{
		pattern: /\b(Bearer|Basic|Digest|Negotiate)\s+[A-Za-z0-9._~+/=-]+/gi,
		replace: (_match, scheme = '') => `${scheme} ${REDACTED}`,
	},
	// URL のユーザー情報（https://user:pass@host）
	{
		pattern: /\b([a-z][a-z0-9+.-]*:\/\/)[^\s/?#@]+@/gi,
		replace: (_match, scheme = '') => `${scheme}${REDACTED}@`,
	},
	// JWT（ID トークン等）
	{
		pattern: /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g,
		replace: () => REDACTED,
	},
	// Google のアクセストークン・リフレッシュトークン・API キー・クライアントシークレット
	{
		pattern:
			/\bya29\.[A-Za-z0-9._-]+|(?<![A-Za-z0-9])1\/\/[A-Za-z0-9._-]+|\bAIza[A-Za-z0-9_-]{35}|\bGOCSPX-[A-Za-z0-9_-]+/g,
		replace: () => REDACTED,
	},
	// パスワードハッシュ（Argon2・bcrypt・scrypt の符号化形式）
	{
		pattern: /\$(?:argon2(?:id|i|d)|2[abxy]|scrypt)\$[^\s"';]+/g,
		replace: () => REDACTED,
	},
	// 長い不透明な文字列（ハッシュ値、認証チャレンジ/アサーションの生データ等）
	{
		pattern: /[A-Za-z0-9+_=-]{64,}/g,
		replace: () => REDACTED,
	},
];

/**
 * `name=value`・`name: value`・`"name": "value"` 形式（URL のクエリ・フラグメントを含む）の検出パターン。
 * `https://` のようなスキーム区切りはキーと値の組とみなさない。
 */
const KEY_VALUE_SOURCE =
	/(["']?)([A-Za-z0-9_.-]+)\1(\s*[:=]\s*)(?!\/\/)("[^"]*"|'[^']*'|\[REDACTED\]|[^\s&#,;"'}\]]+)/
		.source;

/**
 * キー名が機密情報を指す組の値を除去する。
 * 機密でない組は値の先頭から走査を再開し、値の中に埋め込まれた組（`url=https://x/?token=...`）も検査する。
 */
const redactKeyValues = (text: string): string => {
	const pattern = new RegExp(KEY_VALUE_SOURCE, 'g');
	let result = '';
	let copiedUntil = 0;
	for (let match = pattern.exec(text); match !== null; match = pattern.exec(text)) {
		const [whole, quote = '', key = '', separator = '', value = ''] = match;
		const end = match.index + whole.length;
		if (!isSensitiveKey(key) || value === REDACTED) {
			pattern.lastIndex = end - value.length;
			continue;
		}
		const valueQuote = value.startsWith('"') || value.startsWith("'") ? value.charAt(0) : '';
		result += text.slice(copiedUntil, match.index);
		result += `${quote}${key}${quote}${separator}${valueQuote}${REDACTED}${valueQuote}`;
		copiedUntil = end;
	}
	return result + text.slice(copiedUntil);
};

const truncate = (text: string, maxLength: number): string =>
	text.length <= maxLength ? text : `${text.slice(0, maxLength)}${TRUNCATED_SUFFIX}`;

/**
 * 任意の文字列から保存禁止情報を除去する。
 * 切り詰めは除去後に行い、途中で切れた秘密情報がパターンをすり抜けないようにする。
 */
export const sanitizeText = (text: string, maxLength?: number): string => {
	let result = text;
	for (const rule of VALUE_RULES) {
		result = result.replace(rule.pattern, rule.replace);
	}
	result = redactKeyValues(result);
	return maxLength === undefined ? result : truncate(result, maxLength);
};

/** URL 中のユーザー情報・クエリ・フラグメントに含まれるトークン類を除去する */
export const sanitizeUrl = (url: string): string => sanitizeText(url);

/** エラーメッセージを除去・切り詰めする */
export const sanitizeErrorMessage = (message: string): string =>
	sanitizeText(message, MAX_ERROR_MESSAGE_LENGTH);

/** スタックトレースを除去・切り詰めする */
export const sanitizeStackTrace = (stack: string): string =>
	sanitizeText(stack, MAX_STACK_TRACE_LENGTH);

export type SanitizedErrorDetails = {
	readonly errorMessage: string | null;
	readonly stackTrace: string | null;
};

/**
 * 捕捉した値からログに保存できるエラーメッセージとスタックトレースを取り出す。
 * Error 以外のオブジェクトは中身に機密情報を含みうるため文字列化しない。
 */
export const sanitizeErrorDetails = (error: unknown): SanitizedErrorDetails => {
	if (error instanceof Error) {
		return {
			errorMessage: sanitizeErrorMessage(`${error.name}: ${error.message}`),
			stackTrace: error.stack === undefined ? null : sanitizeStackTrace(error.stack),
		};
	}
	if (typeof error === 'string') {
		return { errorMessage: sanitizeErrorMessage(error), stackTrace: null };
	}
	if (typeof error === 'number' || typeof error === 'boolean' || typeof error === 'bigint') {
		return { errorMessage: String(error), stackTrace: null };
	}
	return { errorMessage: null, stackTrace: null };
};
