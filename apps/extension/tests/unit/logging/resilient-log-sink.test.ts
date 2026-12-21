import { AppError } from '@/src/errors/app-error';
import { EmergencyLogBuffer } from '@/src/logging/emergency-log-buffer';
import { createLogger, type LogInput } from '@/src/logging/logger';
import { InMemoryLogSink, type LogSink } from '@/src/logging/log-sink';
import {
	type LogPersistenceEvent,
	type LogStorageCheckResult,
	ResilientLogSink,
	type ResilientLogSinkDependencies,
} from '@/src/logging/resilient-log-sink';
import { REDACTED } from '@/src/logging/sanitize';
import type { LogEntry } from '@/src/schemas/log-entry';
import { describe, expect, it, vi } from 'vitest';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const entry = (n: number, overrides: Partial<LogEntry> = {}): LogEntry => ({
	id: uuid(n),
	schemaVersion: 1,
	timestamp: `2026-01-01T00:00:0${n % 10}.000Z`,
	level: 'INFO',
	category: 'AUTH',
	event: 'auth.verified',
	message: `ログ${n}`,
	module: 'auth',
	traceId: null,
	spanId: null,
	parentSpanId: null,
	operationId: null,
	accountId: null,
	resourceIds: [],
	operation: null,
	result: 'SUCCESS',
	durationMs: null,
	errorCode: null,
	errorMessage: null,
	stackTrace: null,
	extensionVersion: '1.0.0',
	context: {},
	...overrides,
});

/** 保存の成否を制御できる LogSink（IndexedDB の障害を再現する） */
class ControllableSink implements LogSink {
	readonly stored = new InMemoryLogSink();
	/** 残りの失敗回数。Infinity なら常に失敗する */
	failuresLeft = 0;
	attempts = 0;

	write(value: LogEntry): Promise<void> {
		this.attempts += 1;
		if (this.failuresLeft > 0) {
			this.failuresLeft -= 1;
			return Promise.reject(new AppError('LOG_PERSIST_FAILED', 'Failed to persist log entry'));
		}
		return this.stored.write(value);
	}
}

const setup = (overrides: Partial<ResilientLogSinkDependencies> = {}) => {
	const primary = new ControllableSink();
	const events: LogPersistenceEvent[] = [];
	const sink = new ResilientLogSink({
		primary,
		onEvent: (event) => events.push(event),
		now: () => 1_000,
		...overrides,
	});
	return { primary, events, sink };
};

const storedIds = (primary: ControllableSink) => primary.stored.entries.map((e) => e.id);

describe('ResilientLogSink', () => {
	describe('正常時', () => {
		it('永続化先にそのまま保存し、状態は HEALTHY のまま', async () => {
			const { primary, events, sink } = setup();
			await sink.write(entry(1));
			expect(storedIds(primary)).toEqual([uuid(1)]);
			expect(sink.getStatus()).toMatchObject({ health: 'HEALTHY', bufferedCount: 0 });
			expect(events).toEqual([]);
		});

		it('不正な LogEntry は保存も緊急バッファへの保持もせず reject する', async () => {
			const { primary, sink } = setup();
			const invalid = { ...entry(1), id: 'not-uuid' } as LogEntry;
			await expect(sink.write(invalid)).rejects.toMatchObject({ code: 'LOG_PERSIST_FAILED' });
			expect(primary.attempts).toBe(0);
			expect(sink.getStatus().bufferedCount).toBe(0);
		});
	});

	describe('保存失敗時の再保存（AC-044）', () => {
		it('一時的な失敗は再保存で復旧し、緊急バッファに残さない', async () => {
			const { primary, events, sink } = setup();
			primary.failuresLeft = 2;
			await sink.write(entry(1));
			expect(storedIds(primary)).toEqual([uuid(1)]);
			expect(primary.attempts).toBe(3);
			expect(sink.getStatus()).toMatchObject({ health: 'HEALTHY', bufferedCount: 0 });
			expect(events).toEqual([]);
		});

		it('再保存は最大3回で、復旧できなければ緊急バッファに保持して DEGRADED を通知し reject する', async () => {
			const { primary, events, sink } = setup();
			primary.failuresLeft = Infinity;
			const error = await sink.write(entry(1)).catch((e: unknown) => e);
			expect(error).toBeInstanceOf(AppError);
			expect(error).toMatchObject({ code: 'LOG_PERSIST_FAILED' });
			// 初回 + 再保存3回
			expect(primary.attempts).toBe(4);
			expect(sink.getEmergencyEntries().map((e) => e.id)).toEqual([uuid(1)]);
			expect(sink.getStatus()).toMatchObject({
				health: 'DEGRADED',
				bufferedCount: 1,
				lastFailureReason: 'RETRY_EXHAUSTED',
				lastFailureAt: 1_000,
			});
			expect(events).toHaveLength(1);
			expect(events[0]).toMatchObject({
				type: 'LOG_PERSISTENCE_FAILED',
				extensionState: 'DEGRADED',
				errorCode: 'LOG_PERSIST_FAILED',
				reason: 'RETRY_EXHAUSTED',
			});
		});

		it('緊急バッファにはサニタイズ済みのログを保持する', async () => {
			const { primary, sink } = setup();
			primary.failuresLeft = Infinity;
			const unsafe = entry(1, {
				message: 'sent bearer abc123.xyz to server',
				result: 'FAILURE',
				errorCode: 'AUTH_FAILED',
				errorMessage: 'Error: bearer abc123.xyz rejected',
			});
			await expect(sink.write(unsafe)).rejects.toThrow();
			const [buffered] = sink.getEmergencyEntries();
			expect(buffered?.message).toBe(`sent bearer ${REDACTED} to server`);
			expect(buffered?.errorMessage).not.toContain('abc123.xyz');
		});

		it('再保存の前に容量を確認し、必要ならローテーションを実行する', async () => {
			const order: string[] = [];
			const primary = new ControllableSink();
			primary.failuresLeft = 1;
			const sink = new ResilientLogSink({
				primary,
				onEvent: () => undefined,
				now: () => 0,
				checkStorage: () => {
					order.push('check');
					return Promise.resolve({ available: true, rotationRequired: true });
				},
				rotate: () => {
					order.push(`rotate(attempts=${primary.attempts})`);
					return Promise.resolve();
				},
			});
			await sink.write(entry(1));
			expect(order).toEqual(['check', 'rotate(attempts=1)']);
			expect(storedIds(primary)).toEqual([uuid(1)]);
		});

		it('ローテーション不要なら実行しない', async () => {
			const rotate = vi.fn(() => Promise.resolve());
			const { primary, sink } = setup({
				checkStorage: () => Promise.resolve({ available: true, rotationRequired: false }),
				rotate,
			});
			primary.failuresLeft = 1;
			await sink.write(entry(1));
			expect(rotate).not.toHaveBeenCalled();
		});

		it('ローテーションが失敗しても再保存を続け、失敗回数を状態に残す', async () => {
			const { primary, sink } = setup({
				checkStorage: () => Promise.resolve({ available: true, rotationRequired: true }),
				rotate: () => Promise.reject(new AppError('LOG_ROTATION_FAILED', 'rotation failed')),
			});
			primary.failuresLeft = 1;
			await sink.write(entry(1));
			expect(storedIds(primary)).toEqual([uuid(1)]);
			expect(sink.getStatus().rotationFailureCount).toBe(1);
		});
	});

	describe('復旧できない場合の状態（FR-044）', () => {
		it('ストレージを利用できなければ再保存せず ERROR を通知する', async () => {
			const { primary, events, sink } = setup({
				checkStorage: () => Promise.resolve({ available: false, rotationRequired: false }),
			});
			primary.failuresLeft = Infinity;
			await expect(sink.write(entry(1))).rejects.toMatchObject({ code: 'LOG_PERSIST_FAILED' });
			expect(primary.attempts).toBe(1);
			expect(events[0]).toMatchObject({ extensionState: 'ERROR', reason: 'STORAGE_UNAVAILABLE' });
			expect(sink.getStatus().bufferedCount).toBe(1);
		});

		it('容量確認自体が失敗した場合も利用不可として ERROR にする（Fail Closed）', async () => {
			const checkStorage = (): Promise<LogStorageCheckResult> =>
				Promise.reject(new Error('quota API unavailable'));
			const { primary, events, sink } = setup({ checkStorage });
			primary.failuresLeft = Infinity;
			const error = await sink.write(entry(1)).catch((e: unknown) => e);
			expect(error).toMatchObject({ code: 'LOG_PERSIST_FAILED' });
			expect((error as Error).cause).toBeInstanceOf(Error);
			expect(events[0]).toMatchObject({ extensionState: 'ERROR', reason: 'STORAGE_UNAVAILABLE' });
		});

		it('緊急バッファの上限を超えてログを破棄した場合は ERROR を通知する', async () => {
			const { primary, events, sink } = setup({
				buffer: new EmergencyLogBuffer({ maxEntries: 1, maxBytes: 1024 * 1024 }),
			});
			primary.failuresLeft = Infinity;
			await expect(sink.write(entry(1))).rejects.toThrow();
			await expect(sink.write(entry(2))).rejects.toThrow();
			expect(sink.getStatus()).toMatchObject({ health: 'ERROR', droppedCount: 1 });
			expect(events.map((e) => e.type === 'LOG_PERSISTENCE_FAILED' && e.extensionState)).toEqual([
				'DEGRADED',
				'ERROR',
			]);
		});

		it('同じ状態の失敗が続いても通知は1回に抑制する', async () => {
			const { primary, events, sink } = setup();
			primary.failuresLeft = Infinity;
			for (let n = 1; n <= 3; n += 1) {
				await expect(sink.write(entry(n))).rejects.toThrow();
			}
			expect(events).toHaveLength(1);
			expect(sink.getStatus().bufferedCount).toBe(3);
		});

		it('保存が再び成功したら緊急バッファの内容を古い順に永続化し、HEALTHY に戻して通知する', async () => {
			const { primary, events, sink } = setup();
			primary.failuresLeft = Infinity;
			await expect(sink.write(entry(1))).rejects.toThrow();
			await expect(sink.write(entry(2))).rejects.toThrow();
			primary.failuresLeft = 0;
			await sink.write(entry(3));
			expect(storedIds(primary)).toEqual([uuid(3), uuid(1), uuid(2)]);
			expect(sink.getStatus()).toMatchObject({ health: 'HEALTHY', bufferedCount: 0 });
			expect(events.map((e) => e.type)).toEqual([
				'LOG_PERSISTENCE_FAILED',
				'LOG_PERSISTENCE_RECOVERED',
			]);
		});
	});

	describe('Logger 自身のエラーで無限再帰しない（AC-068）', () => {
		const failureLog: LogInput = {
			level: 'FATAL',
			category: 'STORAGE',
			event: 'log.persist_failed',
			message: 'ログを永続化できない',
			result: 'FAILURE',
			errorCode: 'LOG_PERSIST_FAILED',
		};

		it('通知を受けた側が同じ Logger で記録して再び失敗しても、通知と保存試行は有限回で止まる', async () => {
			const primary = new ControllableSink();
			primary.failuresLeft = Infinity;
			const events: LogPersistenceEvent[] = [];
			const nested: Promise<unknown>[] = [];
			let idCounter = 0;
			const sink: ResilientLogSink = new ResilientLogSink({
				primary,
				now: () => 0,
				onEvent: (event) => {
					events.push(event);
					// 受信側が異常をログに記録しようとする（保存先は同じく失敗する）
					nested.push(logger.log(failureLog).catch((e: unknown) => e));
				},
			});
			const logger = createLogger({
				module: 'logging',
				sink,
				extensionVersion: '1.0.0',
				now: () => 0,
				generateId: () => uuid(++idCounter),
			});

			await expect(logger.log({ ...failureLog, level: 'INFO' })).rejects.toThrow();
			const nestedResults = await Promise.all(nested);

			expect(events).toHaveLength(1);
			expect(nestedResults).toHaveLength(1);
			expect(nestedResults[0]).toMatchObject({ code: 'LOG_PERSIST_FAILED' });
			// 元のログと通知側のログ、それぞれ初回 + 再保存3回
			expect(primary.attempts).toBe(8);
			expect(sink.getStatus().bufferedCount).toBe(2);
		});

		it('永続化先が同期的に例外を投げても reject として扱う', async () => {
			const throwing: LogSink = {
				write: () => {
					throw new Error('sync failure');
				},
			};
			const sink = new ResilientLogSink({
				primary: throwing,
				onEvent: () => undefined,
				now: () => 0,
			});
			await expect(sink.write(entry(1))).rejects.toMatchObject({ code: 'LOG_PERSIST_FAILED' });
			expect(sink.getStatus().health).toBe('DEGRADED');
		});

		it('通知の受信側が例外を投げても保存処理は続き、失敗回数を状態に残す', async () => {
			const { primary, sink } = setup({
				onEvent: () => {
					throw new Error('listener failure');
				},
			});
			primary.failuresLeft = Infinity;
			await expect(sink.write(entry(1))).rejects.toMatchObject({ code: 'LOG_PERSIST_FAILED' });
			expect(sink.getStatus()).toMatchObject({ health: 'DEGRADED', notificationFailureCount: 1 });
		});
	});
});
