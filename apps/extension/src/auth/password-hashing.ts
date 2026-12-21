import { argon2idAsync } from '@noble/hashes/argon2.js';
import { z } from 'zod';
import { AppError } from '@/src/errors/app-error';

/**
 * 削除専用パスワードの Argon2id ハッシュ化と定数時間比較（要件 FR-011、14.3）。
 *
 * Argon2id は `@noble/hashes` の純粋な JavaScript 実装を使う。WebAssembly を使わないため、
 * 拡張機能ページの CSP（`script-src 'self'`）に `wasm-unsafe-eval` を追加する必要がない（要件 14.5）。
 * ハッシュ計算は非同期版を使い、Service Worker のイベントループを長時間占有しない。
 */

/** Argon2 のバージョン 1.3（RFC 9106） */
export const ARGON2_VERSION = 0x13;

/** 要件 FR-011 の最低基準：メモリ 19MiB、反復 2 回、並列度 1 */
export const MIN_MEMORY_KIB = 19 * 1024;
export const MIN_ITERATIONS = 2;
export const MIN_PARALLELISM = 1;
/** ソルトとハッシュ長の下限（バイト） */
export const MIN_SALT_LENGTH = 16;
export const MIN_HASH_LENGTH = 32;

/**
 * 保存データの改ざん・破損で過大な計算資源を要求されないための上限。
 * 上限を超えるパラメータは検証に使わず、認証を失敗させる（Fail Closed）。
 */
const MAX_MEMORY_KIB = 1024 * 1024;
const MAX_ITERATIONS = 16;
const MAX_PARALLELISM = 16;
const MAX_SALT_LENGTH = 64;
const MAX_HASH_LENGTH = 64;

/** 新規登録時の既定パラメータ */
export const DEFAULT_ARGON2ID_COST = {
	memoryKiB: MIN_MEMORY_KIB,
	iterations: MIN_ITERATIONS,
	parallelism: MIN_PARALLELISM,
	saltLength: MIN_SALT_LENGTH,
	hashLength: MIN_HASH_LENGTH,
} as const;

export type Argon2idCost = {
	readonly memoryKiB: number;
	readonly iterations: number;
	readonly parallelism: number;
	readonly saltLength: number;
	readonly hashLength: number;
};

export const encodeBase64 = (bytes: Uint8Array): string => {
	let binary = '';
	for (const byte of bytes) {
		binary += String.fromCharCode(byte);
	}
	return btoa(binary);
};

const decodeBase64 = (value: string): Uint8Array => {
	const binary = atob(value);
	const bytes = new Uint8Array(binary.length);
	for (let index = 0; index < binary.length; index += 1) {
		bytes[index] = binary.charCodeAt(index);
	}
	return bytes;
};

const BASE64_PATTERN = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

/** 長さを指定した Base64 文字列。デコードできない値・長さが範囲外の値を拒否する */
const base64Bytes = (min: number, max: number) =>
	z.string().refine((value) => {
		// 形式が正しい場合だけデコードする（atob は不正な文字で例外を投げるため）
		if (!BASE64_PATTERN.test(value)) return false;
		const length = decodeBase64(value).length;
		return length >= min && length <= max;
	});

/**
 * AuthCredential.hashParameters に保存する Argon2id のパラメータ（要件 12.6）。
 * ソルトは秘密情報ではないため、検証に必要なパラメータとともに保存する。
 */
export const PasswordHashParametersSchema = z.strictObject({
	algorithm: z.literal('argon2id'),
	version: z.literal(ARGON2_VERSION),
	memoryKiB: z.number().int().min(MIN_MEMORY_KIB).max(MAX_MEMORY_KIB),
	iterations: z.number().int().min(MIN_ITERATIONS).max(MAX_ITERATIONS),
	parallelism: z.number().int().min(MIN_PARALLELISM).max(MAX_PARALLELISM),
	hashLength: z.number().int().min(MIN_HASH_LENGTH).max(MAX_HASH_LENGTH),
	salt: base64Bytes(MIN_SALT_LENGTH, MAX_SALT_LENGTH),
});
export type PasswordHashParameters = z.infer<typeof PasswordHashParametersSchema>;

/** AuthCredential.passwordHash の形式（Base64 のハッシュ値） */
const PasswordHashSchema = base64Bytes(MIN_HASH_LENGTH, MAX_HASH_LENGTH);

export type PasswordHashRecord = {
	readonly passwordHash: string;
	readonly hashParameters: PasswordHashParameters;
};

const deriveHash = (normalizedPassword: string, parameters: PasswordHashParameters) =>
	argon2idAsync(normalizedPassword, decodeBase64(parameters.salt), {
		t: parameters.iterations,
		m: parameters.memoryKiB,
		p: parameters.parallelism,
		version: parameters.version,
		dkLen: parameters.hashLength,
		// 許可する最大メモリ（KiB → バイト）。保存値の上限検証と二重に制限する
		maxmem: MAX_MEMORY_KIB * 1024,
	});

/**
 * 正規化済みのパスワードを、新しいソルトで Argon2id ハッシュ化する。
 * ソルトは呼び出し側から渡す暗号学的に安全な乱数関数（`crypto.getRandomValues`）で生成する。
 */
export const hashPassword = async (
	normalizedPassword: string,
	randomBytes: (length: number) => Uint8Array,
	cost: Argon2idCost = DEFAULT_ARGON2ID_COST,
): Promise<PasswordHashRecord> => {
	const salt = randomBytes(cost.saltLength);
	if (salt.length !== cost.saltLength) {
		throw new AppError('UNKNOWN_ERROR', 'Random salt has an unexpected length');
	}
	// 基準を下回るパラメータでは保存しない
	const parsed = PasswordHashParametersSchema.safeParse({
		algorithm: 'argon2id',
		version: ARGON2_VERSION,
		memoryKiB: cost.memoryKiB,
		iterations: cost.iterations,
		parallelism: cost.parallelism,
		hashLength: cost.hashLength,
		salt: encodeBase64(salt),
	});
	if (!parsed.success) {
		const paths = parsed.error.issues.map((issue) => issue.path.join('.') || '(root)');
		throw new AppError('UNKNOWN_ERROR', `Invalid Argon2id parameters: ${paths.join(', ')}`);
	}
	const hash = await deriveHash(normalizedPassword, parsed.data);
	return { passwordHash: encodeBase64(hash), hashParameters: parsed.data };
};

/**
 * 2つのバイト列を、内容に依存しない時間で比較する。
 * 最初の不一致で打ち切らず、長い方の長さだけ全バイトを走査する。
 */
export const constantTimeEqual = (a: Uint8Array, b: Uint8Array): boolean => {
	const length = Math.max(a.length, b.length);
	let difference = a.length ^ b.length;
	for (let index = 0; index < length; index += 1) {
		difference |= (a[index] ?? 0) ^ (b[index] ?? 0);
	}
	return difference === 0;
};

/**
 * 保存済みのハッシュとパラメータで、正規化済みのパスワードを検証する。
 * 保存データが不正な場合は AUTH_VERIFICATION_FAILED で reject する（成功扱いにしない）。
 */
export const verifyPasswordHash = async (
	normalizedPassword: string,
	stored: { readonly passwordHash: string; readonly hashParameters: unknown },
): Promise<boolean> => {
	const parameters = PasswordHashParametersSchema.safeParse(stored.hashParameters);
	const expected = PasswordHashSchema.safeParse(stored.passwordHash);
	if (!parameters.success || !expected.success) {
		throw new AppError('AUTH_VERIFICATION_FAILED', 'Stored password hash is invalid');
	}
	const expectedBytes = decodeBase64(expected.data);
	if (expectedBytes.length !== parameters.data.hashLength) {
		throw new AppError('AUTH_VERIFICATION_FAILED', 'Stored password hash length mismatch');
	}
	const actual = await deriveHash(normalizedPassword, parameters.data);
	return constantTimeEqual(actual, expectedBytes);
};
