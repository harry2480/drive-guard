import { AppError } from '@/src/errors/app-error';
import { createLogger, type LogInput } from '@/src/logging/logger';
import type { LogSink } from '@/src/logging/log-sink';
import { recordRequiredLog } from '@/src/logging/required-log';
import { ResilientLogSink } from '@/src/logging/resilient-log-sink';
import { evaluateDeletionUnderLogFailure } from '@/src/logging/log-failure-policy';
import { describe, expect, it } from 'vitest';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const grantIssued: LogInput = {
	level: 'INFO',
	category: 'AUTHORIZATION',
	event: 'grant.issued',
	message: '認証許可を発行した',
	operation: 'TRASH',
	result: 'SUCCESS',
};

const setup = (primary: LogSink) => {
	let idCounter = 0;
	const sink = new ResilientLogSink({ primary, onEvent: () => undefined, now: () => 0 });
	const logger = createLogger({
		module: 'authorization',
		sink,
		extensionVersion: '1.0.0',
		now: () => 0,
		generateId: () => uuid(++idCounter),
	});
	return { sink, logger };
};

describe('recordRequiredLog', () => {
	it('永続化できた場合は persisted: true と保存した LogEntry を返す', async () => {
		const { logger } = setup({ write: () => Promise.resolve() });
		const outcome = await recordRequiredLog(logger, grantIssued);
		expect(outcome.persisted).toBe(true);
		expect(outcome.persisted && outcome.entry.event).toBe('grant.issued');
	});

	it('再保存しても永続化できない場合は persisted: false を返し、保護対象の削除は拒否される（AC-045）', async () => {
		const { logger, sink } = setup({
			write: () => Promise.reject(new AppError('LOG_PERSIST_FAILED', 'IndexedDB unavailable')),
		});
		const outcome = await recordRequiredLog(logger, grantIssued);
		expect(outcome).toMatchObject({ persisted: false, errorCode: 'LOG_PERSIST_FAILED' });
		// 永続化できなかった必須ログは緊急バッファに残る
		expect(sink.getStatus().bufferedCount).toBe(1);
		expect(evaluateDeletionUnderLogFailure(sink.getStatus().health, 'DIRECT')).toBe('DENY');
	});

	it('Logger の検証で失敗した場合も persisted: false を返す（Fail Closed）', async () => {
		const { logger } = setup({ write: () => Promise.resolve() });
		const outcome = await recordRequiredLog(logger, { ...grantIssued, errorCode: 'AUTH_FAILED' });
		expect(outcome).toMatchObject({ persisted: false, errorCode: 'LOG_PERSIST_FAILED' });
	});
});
