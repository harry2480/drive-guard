import {
	buildLogContext,
	MAX_CONTEXT_ARRAY_LENGTH,
	MAX_CONTEXT_STRING_LENGTH,
} from '@/src/logging/log-context';
import { REDACTED } from '@/src/logging/sanitize';
import { describe, expect, it } from 'vitest';

describe('buildLogContext', () => {
	it('許可リストにあるキーだけを取り出す', () => {
		const context = buildLogContext(
			{ operation: 'DELETE', resourceCount: 2, userInput: '自由入力', extra: true },
			['operation', 'resourceCount'],
		);
		expect(context).toEqual({ operation: 'DELETE', resourceCount: 2 });
	});

	it('許可リストに機密キーが含まれていても除外する', () => {
		const context = buildLogContext(
			{ password: 'hunter2', accessToken: 'dummy', recoveryCode: 'ABCD', authMethod: 'PASSWORD' },
			['password', 'accessToken', 'recoveryCode', 'authMethod'],
		);
		expect(context).toEqual({ authMethod: 'PASSWORD' });
	});

	it('許可されたキーの文字列値も値パターンでサニタイズし、上限で切り詰める', () => {
		const context = buildLogContext(
			{ requestUrl: 'https://example.test/?access_token=dummy', note: 'n'.repeat(1000) },
			['requestUrl', 'note'],
		);
		expect(context.requestUrl).toBe(`https://example.test/?access_token=${REDACTED}`);
		expect(typeof context.note === 'string' && context.note.length).toBeLessThanOrEqual(
			MAX_CONTEXT_STRING_LENGTH + '…[TRUNCATED]'.length,
		);
	});

	it('null・真偽値・有限数は記録し、非有限数・undefined・入れ子・関数は記録しない', () => {
		const context = buildLogContext(
			{
				isNull: null,
				flag: false,
				count: 0,
				nan: Number.NaN,
				inf: Number.POSITIVE_INFINITY,
				missing: undefined,
				nested: { password: 'hunter2' },
				fn: () => 'x',
			},
			['isNull', 'flag', 'count', 'nan', 'inf', 'missing', 'nested', 'fn'],
		);
		expect(context).toEqual({ isNull: null, flag: false, count: 0 });
	});

	it('配列はプリミティブ要素だけを上限件数まで記録する', () => {
		const ids = Array.from({ length: MAX_CONTEXT_ARRAY_LENGTH + 5 }, (_, i) => `id-${i}`);
		const context = buildLogContext({ ids, mixed: ['a', 1, { secret: 'x' }, null, 'Bearer abc'] }, [
			'ids',
			'mixed',
		]);
		expect(context.ids).toHaveLength(MAX_CONTEXT_ARRAY_LENGTH);
		expect(context.mixed).toEqual(['a', 1, null, `Bearer ${REDACTED}`]);
	});

	it('source の自身のプロパティではないキー（プロトタイプ由来）は記録しない', () => {
		const source = Object.create({ inherited: 'value' }) as Record<string, unknown>;
		expect(buildLogContext(source, ['inherited', 'toString'])).toEqual({});
	});

	it('__proto__ キーでも結果のプロトタイプを書き換えない', () => {
		const source = JSON.parse('{"__proto__": "polluted"}') as Record<string, unknown>;
		const context = buildLogContext(source, ['__proto__']);
		expect(Object.getPrototypeOf(context)).toBe(Object.prototype);
		expect(Object.hasOwn(context, '__proto__')).toBe(true);
	});
});
