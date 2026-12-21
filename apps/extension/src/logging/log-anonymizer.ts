import { isSensitiveKey, REDACTED, sanitizeText } from '@/src/logging/sanitize';
import type { LogEntry } from '@/src/schemas/log-entry';

/**
 * 診断ログの匿名化（要件 FR-041、AC-065）。
 *
 * GitHub Issue 等へ添付しても個人を特定できないよう、アカウント識別子・メールアドレス・
 * リソース名・リソースID・フォルダパス・個人を識別できるURL・端末固有の情報を匿名識別子に置き換える。
 * 1つのエクスポートにつき1つの匿名化器を作り、同一識別子には同一の匿名識別子を割り当てて
 * 処理の追跡可能性を保つ。匿名化器を作り直すと対応表は破棄され、エクスポートをまたいで識別子は対応しない。
 *
 * 保存時のサニタイズ（sanitize.ts）を再利用して秘密情報を除去したうえで匿名化する。
 * 副作用のない処理で、chrome API・ストレージ・DOM・外部送信に依存しない。
 */

/** 匿名化する情報の種類 */
export const ANONYMIZED_KINDS = [
	'account',
	'email',
	'resource',
	'resource-name',
	'path',
	'url',
	'device',
] as const;
export type AnonymizedKind = (typeof ANONYMIZED_KINDS)[number];

/** 匿名識別子の書式（例: `[account-1]`）。角括弧で元の値と区別する */
const toAlias = (kind: AnonymizedKind, n: number): string => `[${kind}-${n}]`;

/**
 * 自由記述に埋め込まれた既知の識別子を探すトークン。
 * 識別子との照合はトークン単位の完全一致で行い、ログ件数が増えても照合コストが文字列長に比例するようにする。
 * 短いトークンは無関係な語と一致しやすいため対象外とする。
 */
const EMBEDDED_TOKEN_PATTERN = /[A-Za-z0-9_@+-](?:[A-Za-z0-9_.@+-]*[A-Za-z0-9_@+-])?/g;
const MIN_EMBEDDED_TOKEN_LENGTH = 4;

/**
 * context のキー名から匿名化する種類を判定する。上から順に評価し、最初に一致したものを使う。
 * 誤検知で情報が欠けるのは許容し、取りこぼしを避ける（安全側）。
 */
const KEY_KIND_RULES: readonly { readonly kind: AnonymizedKind; readonly fragments: string[] }[] = [
	{ kind: 'email', fragments: ['email', 'mail'] },
	{ kind: 'url', fragments: ['url', 'uri', 'href', 'link'] },
	{ kind: 'path', fragments: ['path', 'breadcrumb', 'directory'] },
	{
		kind: 'device',
		fragments: [
			'useragent',
			'device',
			'platform',
			'hostname',
			'machine',
			'ipaddress',
			'fingerprint',
			'installation',
			'osversion',
			'browserversion',
			'screen',
			'hardware',
		],
	},
	{ kind: 'account', fragments: ['account', 'user', 'owner', 'login', 'profile'] },
	{ kind: 'resource-name', fragments: ['name', 'title', 'label'] },
	{
		kind: 'resource',
		fragments: ['resource', 'file', 'folder', 'drive', 'item', 'ancestor', 'parent', 'target'],
	},
];

const normalizeKey = (key: string): string => key.toLowerCase().replace(/[^a-z0-9]/g, '');

/** context のキー名が指す匿名化対象の種類。対象外なら null */
export const classifyContextKey = (key: string): AnonymizedKind | null => {
	const normalized = normalizeKey(key);
	return (
		KEY_KIND_RULES.find(({ fragments }) =>
			fragments.some((fragment) => normalized.includes(fragment)),
		)?.kind ?? null
	);
};

/** ブラウザ拡張機能の URL。拡張機能 ID は未パッケージ版では端末ごとに異なるため端末固有情報とみなす */
const EXTENSION_URL_PATTERN = /\b((?:chrome|moz)-extension:\/\/)([a-z0-9-]+)/gi;
/** その他の URL（スキーム付き、およびスキームのない Google Drive / Docs の URL） */
const URL_PATTERN =
	/\b(?:(?!(?:chrome|moz)-extension:)[a-z][a-z0-9+.-]*:\/\/|(?:drive|docs)\.google\.com\/)[^\s"'<>()[\]{}]+/gi;
const EMAIL_PATTERN = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
/** 利用者名を含むローカルのファイルパス（Windows のドライブパス、macOS・Linux のホーム配下） */
const LOCAL_PATH_PATTERN = /(?:\b[A-Za-z]:\\[^\s"'<>|]+|(?:~|\/(?:Users|home))\/[^\s"'<>|():]+)/g;
/** ユーザーエージェント文字列 */
const USER_AGENT_PATTERN = /Mozilla\/\d+\.\d+ \([^)]*\)[^\r\n"]*/g;
/** Drive のリソースIDに見える長い不透明な文字列（英字と数字を両方含む25文字以上） */
const OPAQUE_ID_PATTERN =
	/(?<![A-Za-z0-9_-])(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{25,}(?![A-Za-z0-9_-])/g;
/** Trace ID 等の UUID は乱数で個人と結び付かず、追跡に必要なため残す */
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type LogAnonymizer = {
	/** 1件のログを匿名化した新しいログを返す。元のログは変更しない */
	anonymize(entry: LogEntry): LogEntry;
};

/**
 * 1回のエクスポート用の匿名化器を作る。
 * 同じ匿名化器に渡したログの間では、同一の識別子に同一の匿名識別子を割り当てる。
 */
export const createLogAnonymizer = (): LogAnonymizer => {
	const aliases = new Map<AnonymizedKind, Map<string, string>>(
		ANONYMIZED_KINDS.map((kind) => [kind, new Map()]),
	);
	/** 自由記述との照合に使う、アカウント・リソース・メールアドレスの識別子と匿名識別子の対応 */
	const embeddedIdentifiers = new Map<string, string>();

	const aliasOf = (kind: AnonymizedKind, value: string): string => {
		const table = aliases.get(kind) as Map<string, string>;
		const existing = table.get(value);
		if (existing !== undefined) {
			return existing;
		}
		const alias = toAlias(kind, table.size + 1);
		table.set(value, alias);
		if (
			(kind === 'account' || kind === 'resource' || kind === 'email') &&
			!embeddedIdentifiers.has(value)
		) {
			embeddedIdentifiers.set(value, alias);
		}
		return alias;
	};

	const replaceKnownIdentifiers = (text: string): string =>
		embeddedIdentifiers.size === 0
			? text
			: text.replace(EMBEDDED_TOKEN_PATTERN, (token) =>
					token.length < MIN_EMBEDDED_TOKEN_LENGTH
						? token
						: (embeddedIdentifiers.get(token) ?? token),
				);

	/** 自由記述の文字列を匿名化する。先に保存禁止情報を除去する */
	const anonymizeText = (text: string): string => {
		let result = replaceKnownIdentifiers(sanitizeText(text));
		result = result.replace(USER_AGENT_PATTERN, (match) => aliasOf('device', match));
		result = result.replace(
			EXTENSION_URL_PATTERN,
			(_match, scheme: string, id: string) => `${scheme}${aliasOf('device', id)}`,
		);
		result = result.replace(URL_PATTERN, (match) => aliasOf('url', match));
		result = result.replace(EMAIL_PATTERN, (match) => aliasOf('email', match));
		result = result.replace(LOCAL_PATH_PATTERN, (match) => aliasOf('path', match));
		result = result.replace(OPAQUE_ID_PATTERN, (match) =>
			UUID_PATTERN.test(match) ? match : aliasOf('resource', match),
		);
		return result;
	};

	/** 種類が分かっている値を匿名化する。文字列以外の値は中を再帰的に処理する */
	const anonymizeKnownKind = (kind: AnonymizedKind, value: unknown): unknown => {
		if (typeof value === 'string') {
			return value === '' ? value : aliasOf(kind, value);
		}
		if (Array.isArray(value)) {
			return value.map((item) => anonymizeKnownKind(kind, item));
		}
		if (value !== null && typeof value === 'object') {
			return anonymizeObject(value as Record<string, unknown>, kind);
		}
		// 数値・真偽値（アカウント番号、件数等）は個人を識別しないため残す
		return value;
	};

	const anonymizeValue = (value: unknown): unknown => {
		if (typeof value === 'string') {
			return anonymizeText(value);
		}
		if (Array.isArray(value)) {
			return value.map(anonymizeValue);
		}
		if (value !== null && typeof value === 'object') {
			return anonymizeObject(value as Record<string, unknown>, null);
		}
		return value;
	};

	/**
	 * オブジェクトの各値を匿名化する。キー名で種類が決まらない値は親の種類を引き継ぎ、
	 * 親もなければ自由記述として扱う。保存禁止情報を指すキーの値は除去する。
	 */
	function anonymizeObject(
		object: Record<string, unknown>,
		inheritedKind: AnonymizedKind | null,
	): Record<string, unknown> {
		const result: Record<string, unknown> = {};
		for (const [key, value] of Object.entries(object)) {
			if (isSensitiveKey(key)) {
				result[key] = REDACTED;
				continue;
			}
			const kind = classifyContextKey(key) ?? inheritedKind;
			result[key] = kind === null ? anonymizeValue(value) : anonymizeKnownKind(kind, value);
		}
		return result;
	}

	const anonymizeNullableText = (text: string | null): string | null =>
		text === null ? null : anonymizeText(text);

	const anonymize = (entry: LogEntry): LogEntry => {
		// 構造化フィールドの識別子を先に登録し、同じログの自由記述に埋め込まれた値も置き換えられるようにする
		const accountId = entry.accountId === null ? null : aliasOf('account', entry.accountId);
		const resourceIds = entry.resourceIds.map((id) => aliasOf('resource', id));
		const context = anonymizeObject(entry.context, null);
		return {
			...entry,
			accountId,
			resourceIds,
			message: anonymizeText(entry.message),
			errorMessage: anonymizeNullableText(entry.errorMessage),
			stackTrace: anonymizeNullableText(entry.stackTrace),
			context,
		};
	};

	return { anonymize };
};
