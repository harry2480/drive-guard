import { describe, expect, it } from 'vitest';
import {
	generateRecoveryCode,
	hashesEqual,
	hashRecoveryCode,
	normalizeRecoveryCode,
	RECOVERY_CODE_ENTROPY_BITS,
	RECOVERY_CODE_LENGTH,
} from '@/src/auth/recovery-code-format';

/** 全バイトを同じ値で埋める固定の乱数 */
const fillWith = (value: number) => (array: Uint8Array<ArrayBuffer>) => array.fill(value);

describe('generateRecoveryCode', () => {
	it('128ビット以上のランダム性を持つ', () => {
		expect(RECOVERY_CODE_ENTROPY_BITS).toBeGreaterThanOrEqual(128);
	});

	it('乱数から Crockford Base32 の28文字を生成し、4文字ずつ区切って表示する', () => {
		const code = generateRecoveryCode(fillWith(0x1f));
		expect(code).toBe('ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ');
		expect(code.replaceAll('-', '')).toHaveLength(RECOVERY_CODE_LENGTH);
	});

	it('各バイトの下位5ビットだけを使う', () => {
		expect(generateRecoveryCode(fillWith(0x20))).toBe(generateRecoveryCode(fillWith(0x00)));
	});

	it('実際の乱数源で生成したコードは毎回異なり、正規化できる', () => {
		const random = (array: Uint8Array<ArrayBuffer>) => crypto.getRandomValues(array);
		const codes = Array.from({ length: 20 }, () => generateRecoveryCode(random));
		expect(new Set(codes).size).toBe(codes.length);
		for (const code of codes) expect(normalizeRecoveryCode(code)).not.toBeNull();
	});
});

describe('normalizeRecoveryCode', () => {
	const code = 'ABCD-EFGH-JKMN-PQRS-TVWX-YZ01-2345';

	it('区切り・空白・小文字を許容する', () => {
		expect(normalizeRecoveryCode(code)).toBe('ABCDEFGHJKMNPQRSTVWXYZ012345');
		expect(normalizeRecoveryCode(` ${code.toLowerCase().replaceAll('-', ' ')} `)).toBe(
			'ABCDEFGHJKMNPQRSTVWXYZ012345',
		);
	});

	it('紛らわしい文字を読み替える（I・L→1、O→0）', () => {
		expect(normalizeRecoveryCode('ILOO-0000-0000-0000-0000-0000-0000')).toBe(
			'1100000000000000000000000000',
		);
	});

	it.each([
		['短い', 'ABCD-EFGH'],
		['長い', `${code}-A`],
		['使えない文字を含む', 'ABCD-EFGH-JKMN-PQRS-TVWX-YZ01-234U'],
		['空文字', ''],
	])('%s入力は null を返す', (_label, input) => {
		expect(normalizeRecoveryCode(input)).toBeNull();
	});
});

describe('hashRecoveryCode', () => {
	it('同じコードからは同じハッシュを作り、コード自体を含まない', async () => {
		const normalized = 'ABCDEFGHJKMNPQRSTVWXYZ012345';
		const hash = await hashRecoveryCode(normalized);
		expect(hash).toMatch(/^sha256:[0-9a-f]{64}$/);
		expect(hash).not.toContain(normalized);
		expect(await hashRecoveryCode(normalized)).toBe(hash);
		expect(await hashRecoveryCode('ABCDEFGHJKMNPQRSTVWXYZ012346')).not.toBe(hash);
	});
});

describe('hashesEqual', () => {
	it('完全一致の場合だけ true を返す', () => {
		expect(hashesEqual('sha256:aa', 'sha256:aa')).toBe(true);
		expect(hashesEqual('sha256:aa', 'sha256:ab')).toBe(false);
		expect(hashesEqual('sha256:aa', 'sha256:aa0')).toBe(false);
		expect(hashesEqual('', 'a')).toBe(false);
	});
});
