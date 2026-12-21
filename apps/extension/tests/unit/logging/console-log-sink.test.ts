import { describe, expect, it, vi } from 'vitest';
import { ConsoleLogSink } from '@/src/logging/console-log-sink';
import { createLogger } from '@/src/logging/logger';
import { uuid } from '../messaging/fixtures';

const setup = () => {
	const output = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
	let id = 0;
	const logger = createLogger({
		module: 'drive-adapter',
		sink: new ConsoleLogSink(output),
		extensionVersion: '0.0.0',
		now: () => Date.parse('2026-12-01T00:00:00.000Z'),
		generateId: () => uuid(++id),
	});
	return { output, logger };
};

describe('ConsoleLogSink', () => {
	it.each([
		['DEBUG', 'debug'],
		['INFO', 'info'],
		['WARN', 'warn'],
		['ERROR', 'error'],
		['FATAL', 'error'],
	] as const)('%s のログを console.%s に出力する', async (level, method) => {
		const { output, logger } = setup();

		const entry = await logger.log({
			level,
			category: 'OPERATION',
			event: 'drive.test',
			message: 'テスト',
			result: 'BLOCKED',
		});

		expect(output[method]).toHaveBeenCalledWith(`[drive-guard] ${level} drive.test: テスト`, entry);
	});
});
