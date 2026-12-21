import {
	DIAGNOSTIC_ITEM_IDS,
	type DiagnosticChecks,
	type DiagnosticFinding,
} from '@/src/diagnostics/diagnostic-result';
import { createDiagnosticsRunner, DIAGNOSTICS_EVENTS } from '@/src/diagnostics/diagnostics-runner';
import { AppError } from '@/src/errors/app-error';
import { InMemoryLogSink } from '@/src/logging/log-sink';
import { createLogger, type Logger } from '@/src/logging/logger';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const T0 = Date.parse('2026-01-01T00:00:00.000Z');

/** 呼び出すたびに 5ms 進む時計 */
const createClock = () => {
	let current = T0;
	return () => {
		const value = current;
		current += 5;
		return value;
	};
};

const createTestLogger = (now: () => number) => {
	let id = 0;
	const sink = new InMemoryLogSink();
	const logger = createLogger({
		module: 'diagnostics',
		sink,
		extensionVersion: '1.0.0',
		now,
		generateId: () => `00000000-0000-4000-8000-${String(++id).padStart(12, '0')}`,
	});
	return { sink, logger };
};

const allChecks = (finding: DiagnosticFinding): DiagnosticChecks =>
	Object.fromEntries(
		DIAGNOSTIC_ITEM_IDS.map((id) => [id, () => Promise.resolve(finding)]),
	) as unknown as DiagnosticChecks;

beforeEach(() => {
	vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe('createDiagnosticsRunner', () => {
	it('すべての診断対象を定義順に診断し、PASS・WARN・FAIL・UNKNOWN で結果を返す（AC-050）', async () => {
		const now = createClock();
		const { logger } = createTestLogger(() => T0);
		const checks: DiagnosticChecks = {
			...allChecks({ status: 'PASS', reason: 'OK' }),
			BROWSER_COMPATIBILITY: () =>
				Promise.resolve({ status: 'WARN', reason: 'UNSUPPORTED_BROWSER' }),
			CONTENT_SCRIPT: () => Promise.resolve({ status: 'UNKNOWN', reason: 'NOT_CONNECTED' }),
			STORAGE: () =>
				Promise.resolve({
					status: 'FAIL',
					reason: 'READ_BACK_MISMATCH',
					errorCode: 'STORAGE_READ_FAILED',
				}),
		};

		const report = await createDiagnosticsRunner({ checks, logger, now }).run();

		expect(report.items.map((item) => item.id)).toEqual([...DIAGNOSTIC_ITEM_IDS]);
		expect(report.items.find((item) => item.id === 'EXTENSION_VERSION')?.status).toBe('PASS');
		expect(report.items.find((item) => item.id === 'BROWSER_COMPATIBILITY')?.status).toBe('WARN');
		expect(report.items.find((item) => item.id === 'CONTENT_SCRIPT')?.status).toBe('UNKNOWN');
		expect(report.items.find((item) => item.id === 'STORAGE')).toMatchObject({
			status: 'FAIL',
			errorCode: 'STORAGE_READ_FAILED',
		});
		expect(report.overall).toBe('FAIL');
		expect(report.startedAt).toBe('2026-01-01T00:00:00.000Z');
		// 各項目で開始・終了の2回、全体で開始・終了の2回時刻を読む
		expect(report.items.every((item) => item.durationMs === 5)).toBe(true);
		expect(report.durationMs).toBe(5 * (DIAGNOSTIC_ITEM_IDS.length * 2 + 1));
	});

	it('診断の開始、各項目の結果と処理時間、終了結果を記録する', async () => {
		const { sink, logger } = createTestLogger(() => T0);
		const checks: DiagnosticChecks = {
			...allChecks({ status: 'PASS', reason: 'OK', detail: '1.0.0' }),
			AUTHENTICATOR: () => Promise.resolve({ status: 'WARN', reason: 'NO_CREDENTIAL' }),
		};

		await createDiagnosticsRunner({ checks, logger, now: createClock() }).run();

		const entries = sink.entries;
		expect(entries).toHaveLength(DIAGNOSTIC_ITEM_IDS.length + 2);
		expect(entries.every((entry) => entry.category === 'DIAGNOSTICS')).toBe(true);
		// 同じ診断のログを1つの Trace で追えるようにする
		expect(new Set(entries.map((entry) => entry.traceId)).size).toBe(1);

		const [started, ...rest] = entries;
		const completed = rest.pop();
		expect(started).toMatchObject({
			event: DIAGNOSTICS_EVENTS.started,
			result: 'STARTED',
			context: { itemCount: DIAGNOSTIC_ITEM_IDS.length },
		});
		expect(rest.map((entry) => entry.context.item)).toEqual([...DIAGNOSTIC_ITEM_IDS]);
		expect(rest[0]).toMatchObject({
			event: DIAGNOSTICS_EVENTS.itemCompleted,
			level: 'INFO',
			result: 'SUCCESS',
			durationMs: 5,
			context: { item: 'EXTENSION_VERSION', status: 'PASS', reason: 'OK', detail: '1.0.0' },
		});
		expect(rest.find((entry) => entry.context.item === 'AUTHENTICATOR')).toMatchObject({
			level: 'WARN',
			context: { status: 'WARN', reason: 'NO_CREDENTIAL' },
		});
		expect(completed).toMatchObject({
			event: DIAGNOSTICS_EVENTS.completed,
			level: 'WARN',
			result: 'SUCCESS',
			durationMs: 5 * (DIAGNOSTIC_ITEM_IDS.length * 2 + 1),
			context: { overall: 'WARN', passCount: 9, warnCount: 1, failCount: 0, unknownCount: 0 },
		});
	});

	it('診断処理が例外を投げた項目は FAIL とし、エラーを記録して残りの診断を続ける', async () => {
		const { sink, logger } = createTestLogger(() => T0);
		const checks: DiagnosticChecks = {
			...allChecks({ status: 'PASS', reason: 'OK' }),
			PROTECTION_RULES: () => Promise.reject(new AppError('STORAGE_READ_FAILED', 'read failed')),
		};

		const report = await createDiagnosticsRunner({ checks, logger, now: createClock() }).run();

		expect(report.items.find((item) => item.id === 'PROTECTION_RULES')).toMatchObject({
			status: 'FAIL',
			reason: 'CHECK_FAILED',
			errorCode: 'STORAGE_READ_FAILED',
		});
		expect(report.items.find((item) => item.id === 'AUTHENTICATOR')?.status).toBe('PASS');
		const failed = sink.entries.find((entry) => entry.context.item === 'PROTECTION_RULES');
		expect(failed).toMatchObject({
			level: 'ERROR',
			result: 'FAILURE',
			errorCode: 'STORAGE_READ_FAILED',
		});
		expect(failed?.errorMessage).toContain('read failed');
		expect(sink.entries.at(-1)?.context).toMatchObject({
			overall: 'FAIL',
			failedItems: ['PROTECTION_RULES'],
		});
	});

	it('制限時間を超えた項目は判定できないため UNKNOWN にする', async () => {
		vi.useFakeTimers();
		const { logger } = createTestLogger(() => T0);
		const checks: DiagnosticChecks = {
			...allChecks({ status: 'PASS', reason: 'OK' }),
			LOG_STORAGE: () => new Promise<DiagnosticFinding>(() => {}),
		};

		const running = createDiagnosticsRunner({
			checks,
			logger,
			now: createClock(),
			timeoutMs: 100,
		}).run();
		await vi.advanceTimersByTimeAsync(100);
		const report = await running;

		expect(report.items.find((item) => item.id === 'LOG_STORAGE')).toMatchObject({
			status: 'UNKNOWN',
			reason: 'TIMEOUT',
		});
	});

	it('差し替えた診断処理が不正な結果を返した場合は FAIL にする', async () => {
		const { logger } = createTestLogger(() => T0);
		const checks: DiagnosticChecks = {
			...allChecks({ status: 'PASS', reason: 'OK' }),
			UI_ADAPTER: () => Promise.resolve({ status: 'OK' } as unknown as DiagnosticFinding),
		};

		const report = await createDiagnosticsRunner({ checks, logger, now: createClock() }).run();

		expect(report.items.find((item) => item.id === 'UI_ADAPTER')).toMatchObject({
			status: 'FAIL',
			reason: 'INVALID_RESULT',
		});
	});

	it('ログの記録に失敗しても診断を最後まで実行し、失敗をコンソールに残す', async () => {
		const logger: Pick<Logger, 'log' | 'startTrace'> = {
			log: vi.fn(() => Promise.reject(new AppError('LOG_PERSIST_FAILED', 'unavailable'))),
			startTrace: () => ({
				traceId: '00000000-0000-4000-8000-000000000001',
				spanId: '00000000-0000-4000-8000-000000000002',
				parentSpanId: null,
			}),
		};

		const report = await createDiagnosticsRunner({
			checks: allChecks({ status: 'PASS', reason: 'OK' }),
			logger,
			now: createClock(),
		}).run();

		expect(report.overall).toBe('PASS');
		expect(report.items).toHaveLength(DIAGNOSTIC_ITEM_IDS.length);
		expect(console.error).toHaveBeenCalledWith(
			expect.stringContaining('LOG_PERSIST_FAILED'),
			expect.anything(),
		);
	});
});
