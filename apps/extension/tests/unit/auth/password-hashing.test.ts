import { describe, expect, it } from 'vitest';
import {
	constantTimeEqual,
	DEFAULT_ARGON2ID_COST,
	encodeBase64,
	hashPassword,
	PasswordHashParametersSchema,
	verifyPasswordHash,
} from '@/src/auth/password-hashing';

/** テスト用のダミー値。実在のパスワードではない */
const DUMMY_PASSWORD = 'dummy-test-passphrase';

/** 呼び出しごとに異なる決定的なソルトを返す */
const sequentialBytes = () => {
	let seed = 0;
	return (length: number) => {
		seed += 1;
		return Uint8Array.from({ length }, (_, index) => (seed * 31 + index) & 0xff);
	};
};

describe('hashPassword', () => {
	it('Argon2id（19MiB・反復2回・並列度1）でハッシュ化し、パラメータとソルトを返す', async () => {
		const record = await hashPassword(DUMMY_PASSWORD, sequentialBytes());
		expect(record.hashParameters).toMatchObject({
			algorithm: 'argon2id',
			version: 0x13,
			memoryKiB: 19 * 1024,
			iterations: 2,
			parallelism: 1,
			hashLength: 32,
		});
		expect(atob(record.hashParameters.salt)).toHaveLength(16);
		expect(atob(record.passwordHash)).toHaveLength(32);
		expect(record.passwordHash).not.toContain(DUMMY_PASSWORD);
		expect(JSON.stringify(record)).not.toContain(DUMMY_PASSWORD);
	});

	it('同じパスワードでもソルトごとに異なるハッシュになる', async () => {
		const random = sequentialBytes();
		const first = await hashPassword(DUMMY_PASSWORD, random);
		const second = await hashPassword(DUMMY_PASSWORD, random);
		expect(first.hashParameters.salt).not.toBe(second.hashParameters.salt);
		expect(first.passwordHash).not.toBe(second.passwordHash);
	});

	it('要件の基準を下回るパラメータではハッシュ化しない', async () => {
		for (const weaker of [
			{ memoryKiB: 19 * 1024 - 1 },
			{ iterations: 1 },
			{ parallelism: 0 },
			{ saltLength: 8 },
		]) {
			await expect(
				hashPassword(DUMMY_PASSWORD, sequentialBytes(), { ...DEFAULT_ARGON2ID_COST, ...weaker }),
			).rejects.toMatchObject({ code: 'UNKNOWN_ERROR' });
		}
	});

	it('乱数関数が指定長のソルトを返さない場合は失敗する', async () => {
		await expect(hashPassword(DUMMY_PASSWORD, () => new Uint8Array(4))).rejects.toMatchObject({
			code: 'UNKNOWN_ERROR',
		});
	});
});

describe('verifyPasswordHash', () => {
	it('同じパスワードなら true、異なるパスワードなら false を返す', async () => {
		const record = await hashPassword(DUMMY_PASSWORD, sequentialBytes());
		await expect(verifyPasswordHash(DUMMY_PASSWORD, record)).resolves.toBe(true);
		await expect(verifyPasswordHash(`${DUMMY_PASSWORD}x`, record)).resolves.toBe(false);
	});

	it('保存されたパラメータが不正・基準未満の場合は AUTH_VERIFICATION_FAILED で reject する', async () => {
		const record = await hashPassword(DUMMY_PASSWORD, sequentialBytes());
		for (const hashParameters of [
			null,
			{ ...record.hashParameters, algorithm: 'argon2i' },
			{ ...record.hashParameters, memoryKiB: 1024 },
			{ ...record.hashParameters, iterations: 1 },
			{ ...record.hashParameters, salt: 'not base64!' },
			{ ...record.hashParameters, salt: encodeBase64(new Uint8Array(8)) },
			{ ...record.hashParameters, extra: true },
		]) {
			await expect(
				verifyPasswordHash(DUMMY_PASSWORD, { passwordHash: record.passwordHash, hashParameters }),
			).rejects.toMatchObject({ code: 'AUTH_VERIFICATION_FAILED' });
		}
	});

	it('保存されたハッシュが不正な場合は AUTH_VERIFICATION_FAILED で reject する', async () => {
		const record = await hashPassword(DUMMY_PASSWORD, sequentialBytes());
		for (const passwordHash of ['', '%%%', encodeBase64(new Uint8Array(16))]) {
			await expect(
				verifyPasswordHash(DUMMY_PASSWORD, { ...record, passwordHash }),
			).rejects.toMatchObject({ code: 'AUTH_VERIFICATION_FAILED' });
		}
		const longer = encodeBase64(new Uint8Array(48));
		await expect(
			verifyPasswordHash(DUMMY_PASSWORD, { ...record, passwordHash: longer }),
		).rejects.toMatchObject({ code: 'AUTH_VERIFICATION_FAILED' });
	});
});

describe('PasswordHashParametersSchema', () => {
	it('既定のパラメータを受け付ける', () => {
		expect(
			PasswordHashParametersSchema.safeParse({
				algorithm: 'argon2id',
				version: 0x13,
				memoryKiB: 19 * 1024,
				iterations: 2,
				parallelism: 1,
				hashLength: 32,
				salt: encodeBase64(new Uint8Array(16)),
			}).success,
		).toBe(true);
	});
});

describe('constantTimeEqual', () => {
	it('内容と長さがすべて一致する場合だけ true を返す', () => {
		expect(constantTimeEqual(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 3]))).toBe(true);
		expect(constantTimeEqual(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 4]))).toBe(false);
		expect(constantTimeEqual(new Uint8Array([9, 2, 3]), new Uint8Array([1, 2, 3]))).toBe(false);
		expect(constantTimeEqual(new Uint8Array([1, 2]), new Uint8Array([1, 2, 0]))).toBe(false);
		expect(constantTimeEqual(new Uint8Array([]), new Uint8Array([]))).toBe(true);
	});

	it('最初の不一致で打ち切らず、全バイトを読む', () => {
		const reads: number[] = [];
		const tracked = (values: number[]) =>
			new Proxy(new Uint8Array(values), {
				get(target, property) {
					if (typeof property === 'string' && /^\d+$/.test(property)) {
						reads.push(Number(property));
					}
					return Reflect.get(target, property) as unknown;
				},
			});
		expect(constantTimeEqual(tracked([0, 1, 2, 3]), tracked([9, 1, 2, 3]))).toBe(false);
		expect(new Set(reads)).toEqual(new Set([0, 1, 2, 3]));
		expect(reads).toHaveLength(8);
	});
});
