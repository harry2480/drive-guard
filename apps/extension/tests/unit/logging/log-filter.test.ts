import { LogSearchFilterSchema, matchesLogFilter } from '@/src/logging/log-filter';
import { describe, expect, it } from 'vitest';
import { logEntry, uuid } from '../helpers/log-entry-fixture';

describe('LogSearchFilterSchema', () => {
	it('文字列条件の前後の空白を除き、空文字は未指定として扱う', () => {
		const filter = LogSearchFilterSchema.parse({ module: '  protection ', keyword: '   ' });
		expect(filter.module).toBe('protection');
		expect(filter.keyword).toBeUndefined();
	});

	it('開始日時が終了日時より後の条件を拒否する', () => {
		const result = LogSearchFilterSchema.safeParse({
			from: '2026-01-02T00:00:00.000Z',
			to: '2026-01-01T00:00:00.000Z',
		});
		expect(result.success).toBe(false);
	});

	it('UTC 以外の日時や未定義の列挙値を拒否する', () => {
		expect(LogSearchFilterSchema.safeParse({ from: '2026-01-01T09:00:00+09:00' }).success).toBe(
			false,
		);
		expect(LogSearchFilterSchema.safeParse({ level: 'TRACE' }).success).toBe(false);
		expect(LogSearchFilterSchema.safeParse({ operation: 'COPY' }).success).toBe(false);
	});
});

describe('matchesLogFilter（FR-038）', () => {
	const entry = logEntry(5, {
		level: 'ERROR',
		category: 'AUTH',
		accountId: 'account-9',
		resourceIds: ['resource-a', 'resource-b'],
		operation: 'PERMANENT_DELETE',
		result: 'FAILURE',
		errorCode: 'AUTH_FAILED',
		errorMessage: 'Verification failed',
		module: 'auth',
		event: 'auth.verify',
		message: '追加認証に失敗しました',
	});

	it('条件を指定しなければ一致する', () => {
		expect(matchesLogFilter(entry, {})).toBe(true);
	});

	it.each([
		[
			'日時範囲',
			{ from: '2026-01-01T00:00:05.000Z', to: '2026-01-01T00:00:05.000Z' },
			{ from: '2026-01-01T00:00:06.000Z' },
		],
		['ログレベル', { level: 'ERROR' }, { level: 'WARN' }],
		['ログ分類', { category: 'AUTH' }, { category: 'SECURITY' }],
		['アカウント', { accountId: 'account-9' }, { accountId: 'account-1' }],
		['リソースID', { resourceId: 'resource-b' }, { resourceId: 'resource-c' }],
		['Trace ID', { traceId: uuid(1005) }, { traceId: uuid(1006) }],
		['Span ID', { spanId: uuid(2005) }, { spanId: uuid(2006) }],
		['操作種別', { operation: 'PERMANENT_DELETE' }, { operation: 'TRASH' }],
		['実行結果', { result: 'FAILURE' }, { result: 'SUCCESS' }],
		['エラーコード', { errorCode: 'AUTH_FAILED' }, { errorCode: 'AUTH_TIMEOUT' }],
		['発生モジュール', { module: 'auth' }, { module: 'protection' }],
		['フリーワード', { keyword: '追加認証' }, { keyword: '保護対象' }],
	] as const)('%s で一致・不一致を判定する', (_label, hit, miss) => {
		expect(matchesLogFilter(entry, LogSearchFilterSchema.parse(hit))).toBe(true);
		expect(matchesLogFilter(entry, LogSearchFilterSchema.parse(miss))).toBe(false);
	});

	it('フリーワードは大文字・小文字を区別せず、エラー情報や ID も対象にする', () => {
		expect(matchesLogFilter(entry, { keyword: 'VERIFICATION' })).toBe(true);
		expect(matchesLogFilter(entry, { keyword: 'resource-a' })).toBe(true);
		expect(matchesLogFilter(entry, { keyword: 'auth.verify' })).toBe(true);
	});

	it('複数の条件はすべて満たす場合だけ一致する（AND）', () => {
		expect(matchesLogFilter(entry, { level: 'ERROR', module: 'auth' })).toBe(true);
		expect(matchesLogFilter(entry, { level: 'ERROR', module: 'protection' })).toBe(false);
	});

	it('値が null の項目は指定条件に一致しない', () => {
		const noAccount = logEntry(1, { accountId: null, traceId: null, operation: null });
		expect(matchesLogFilter(noAccount, { accountId: 'account-1' })).toBe(false);
		expect(matchesLogFilter(noAccount, { traceId: uuid(1001) })).toBe(false);
		expect(matchesLogFilter(noAccount, { operation: 'TRASH' })).toBe(false);
	});
});
