/**
 * リカバリーコードの生成・正規化・ハッシュ化（要件 FR-017、15章）。
 *
 * - 1コードは Crockford Base32 の28文字（1文字5ビット、計140ビット）。128ビット以上のランダム性を満たす
 * - 表示時は4文字ずつハイフンで区切る（例: `ABCD-EFGH-...`）。入力時は区切り・空白・大小文字の違いを許容する
 * - 保存するのは SHA-256 のハッシュのみ。コード自体が140ビットのランダム値で総当たりが現実的でないため、
 *   パスワードのような低速ハッシュ（Argon2id）や salt は用いず、拡張機能ページの CSP を緩めずに使える
 *   WebCrypto（`crypto.subtle`）で計算する
 *
 * 乱数は引数で受け取り、テストで固定できるようにする。
 */

/** 発行するコードの個数（要件 FR-017） */
export const RECOVERY_CODE_COUNT = 10;

/** 1コードの文字数。Crockford Base32 の1文字は5ビット */
export const RECOVERY_CODE_LENGTH = 28;

/** 1コードのランダム性（ビット）。要件の128ビット以上を満たす */
export const RECOVERY_CODE_ENTROPY_BITS = RECOVERY_CODE_LENGTH * 5;

/** 表示時の区切り単位 */
const GROUP_SIZE = 4;

/** Crockford Base32 の文字集合（I・L・O・U を含まない） */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** 保存するハッシュの形式。将来ハッシュ方式を変えた場合に区別できるよう接頭辞を付ける */
const HASH_PREFIX = 'sha256:';

/** 同じ値でも他の用途のハッシュと一致しないようにするためのドメイン分離文字列 */
const HASH_DOMAIN = 'drive-guard/recovery-code/v1:';

/** 乱数生成関数。本番では `(array) => crypto.getRandomValues(array)` */
export type GetRandomValues = (array: Uint8Array<ArrayBuffer>) => Uint8Array<ArrayBuffer>;

/**
 * 表示用のリカバリーコードを1つ生成する。
 * 1バイトの下位5ビットを1文字に使う。256は32で割り切れるため偏りはない。
 */
export const generateRecoveryCode = (getRandomValues: GetRandomValues): string => {
	const bytes = getRandomValues(new Uint8Array(RECOVERY_CODE_LENGTH));
	let normalized = '';
	for (const byte of bytes) {
		normalized += ALPHABET.charAt(byte & 0x1f);
	}
	return formatRecoveryCode(normalized);
};

/** 正規化済みのコードを4文字ずつハイフンで区切る */
const formatRecoveryCode = (normalized: string): string =>
	(normalized.match(new RegExp(`.{1,${GROUP_SIZE}}`, 'g')) ?? []).join('-');

/**
 * 入力されたコードを正規化する。形式が不正な場合は null を返す。
 * ハイフン・空白を除き、大文字にし、Crockford Base32 の読み替え（I・L→1、O→0）を行う。
 */
export const normalizeRecoveryCode = (input: string): string | null => {
	const normalized = input
		.replace(/[\s-]/g, '')
		.toUpperCase()
		.replace(/[IL]/g, '1')
		.replace(/O/g, '0');
	if (normalized.length !== RECOVERY_CODE_LENGTH) {
		return null;
	}
	for (const char of normalized) {
		if (!ALPHABET.includes(char)) {
			return null;
		}
	}
	return normalized;
};

const toHex = (buffer: ArrayBuffer): string =>
	Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, '0')).join('');

/** 正規化済みのコードから保存用のハッシュを計算する */
export const hashRecoveryCode = async (normalizedCode: string): Promise<string> => {
	const data = new TextEncoder().encode(`${HASH_DOMAIN}${normalizedCode}`);
	const digest = await crypto.subtle.digest('SHA-256', data);
	return `${HASH_PREFIX}${toHex(digest)}`;
};

/**
 * ハッシュ文字列を比較する。一致位置による処理時間の差が出ないよう、全文字を比較してから判定する。
 */
export const hashesEqual = (left: string, right: string): boolean => {
	const length = Math.max(left.length, right.length);
	let difference = left.length ^ right.length;
	for (let index = 0; index < length; index += 1) {
		difference |= (left.charCodeAt(index) || 0) ^ (right.charCodeAt(index) || 0);
	}
	return difference === 0;
};
