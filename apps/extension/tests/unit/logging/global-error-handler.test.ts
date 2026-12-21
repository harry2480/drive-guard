import { AppError } from '@/src/errors/app-error';
import {
	createLoggerErrorReporter,
	createScriptOriginFilter,
	extractUnhandledError,
	type GlobalErrorEventTarget,
	installGlobalErrorHandlers,
	installLoggerErrorCapture,
	reportUnloggedError,
	UNHANDLED_ERROR_EVENTS,
	type UnhandledErrorReporter,
} from '@/src/logging/global-error-handler';
import { InMemoryLogSink, type LogSink } from '@/src/logging/log-sink';
import { createLogger } from '@/src/logging/logger';
import { afterEach, describe, expect, it, vi } from 'vitest';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const createTestLogger = (sink: LogSink = new InMemoryLogSink()) => {
	let idCount = 0;
	return createLogger({
		module: 'background',
		sink,
		extensionVersion: '0.0.0',
		now: () => Date.parse('2026-01-01T00:00:00.000Z'),
		generateId: () => uuid(++idCount),
	});
};

/** self・window を模した EventTarget */
const createTarget = () => {
	const target = new EventTarget();
	const port: GlobalErrorEventTarget = {
		addEventListener: (type, listener) => target.addEventListener(type, listener),
		removeEventListener: (type, listener) => target.removeEventListener(type, listener),
	};
	const fireError = (init: { error?: unknown; message?: string; filename?: string }) => {
		const event = Object.assign(new Event('error'), init);
		target.dispatchEvent(event);
	};
	const fireRejection = (reason: unknown) => {
		target.dispatchEvent(Object.assign(new Event('unhandledrejection'), { reason }));
	};
	return { port, fireError, fireRejection };
};

/** 報告の完了（マイクロタスク）を待つ */
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => {
	vi.restoreAllMocks();
});

describe('extractUnhandledError', () => {
	it('ErrorEvent からは error、PromiseRejectionEvent からは reason を取り出す', () => {
		const error = new Error('boom');
		expect(extractUnhandledError('EXCEPTION', { error, message: 'Uncaught Error: boom' })).toBe(
			error,
		);
		expect(extractUnhandledError('REJECTION', { reason: 'rejected' })).toBe('rejected');
		expect(extractUnhandledError('REJECTION', { reason: undefined })).toBeUndefined();
	});

	it('error を持たない ErrorEvent はメッセージを使う', () => {
		expect(extractUnhandledError('EXCEPTION', { error: null, message: 'Script error.' })).toBe(
			'Script error.',
		);
		expect(extractUnhandledError('EXCEPTION', {})).toBe('Unknown error event');
		expect(extractUnhandledError('EXCEPTION', null)).toBe('Unknown error event');
	});
});

describe('installGlobalErrorHandlers', () => {
	const setup = (options: { maxReports?: number; report?: UnhandledErrorReporter } = {}) => {
		const { port, fireError, fireRejection } = createTarget();
		const report = vi.fn<UnhandledErrorReporter>(options.report ?? (() => Promise.resolve()));
		const onReportFailure = vi.fn();
		const uninstall = installGlobalErrorHandlers({
			target: port,
			report,
			onReportFailure,
			...(options.maxReports === undefined ? {} : { maxReports: options.maxReports }),
		});
		return { report, onReportFailure, uninstall, fireError, fireRejection };
	};

	it('未処理例外と未処理 Promise Rejection を報告する', async () => {
		const { report, fireError, fireRejection } = setup();
		const error = new Error('boom');
		fireError({ error });
		fireRejection('rejected');
		await flush();

		expect(report.mock.calls).toEqual([
			['EXCEPTION', error],
			['REJECTION', 'rejected'],
		]);
	});

	it('報告に失敗した場合は onReportFailure に渡し、未処理 Rejection にしない', async () => {
		const failure = new AppError('LOG_PERSIST_FAILED', 'disk full');
		const { report, onReportFailure, fireError } = setup({
			report: () => Promise.reject(failure),
		});
		const error = new Error('boom');
		fireError({ error });
		await flush();

		expect(onReportFailure).toHaveBeenCalledWith(failure, error);
		// 報告の失敗が新たな未処理エラーとして再報告されない
		expect(report).toHaveBeenCalledTimes(1);
	});

	it('報告件数の上限を超えたエラーは報告しない', async () => {
		const { report, fireError, fireRejection } = setup({ maxReports: 2 });
		fireError({ error: new Error('1') });
		fireRejection('2');
		fireError({ error: new Error('3') });
		await flush();

		expect(report).toHaveBeenCalledTimes(2);
	});

	it('停止後は捕捉しない', async () => {
		const { report, uninstall, fireError, fireRejection } = setup();
		uninstall();
		fireError({ error: new Error('boom') });
		fireRejection('rejected');
		await flush();

		expect(report).not.toHaveBeenCalled();
	});

	it('shouldReport で報告対象を絞り込む', async () => {
		const { port, fireError, fireRejection } = createTarget();
		const report = vi.fn<UnhandledErrorReporter>(() => Promise.resolve());
		installGlobalErrorHandlers({
			target: port,
			report,
			onReportFailure: vi.fn(),
			shouldReport: createScriptOriginFilter('chrome-extension://extension-id/'),
		});

		fireError({
			error: new Error('page'),
			filename: 'https://drive.google.com/_/drive/app.js',
		});
		fireError({ message: 'Script error.' });
		const own = new Error('own');
		fireError({
			error: own,
			filename: 'chrome-extension://extension-id/content-scripts/content.js',
		});
		fireRejection('rejected');
		await flush();

		expect(report.mock.calls).toEqual([
			['EXCEPTION', own],
			['REJECTION', 'rejected'],
		]);
	});
});

describe('createLoggerErrorReporter', () => {
	it('未処理例外をサニタイズしたうえで UNHANDLED_EXCEPTION として記録する', async () => {
		const sink = new InMemoryLogSink();
		const report = createLoggerErrorReporter(createTestLogger(sink), 'service-worker');
		await report('EXCEPTION', new Error('failed with token=secret-value'));

		expect(sink.entries).toHaveLength(1);
		const [entry] = sink.entries;
		expect(entry).toMatchObject({
			level: 'ERROR',
			category: 'ERROR',
			event: UNHANDLED_ERROR_EVENTS.EXCEPTION,
			result: 'FAILURE',
			errorCode: 'UNHANDLED_EXCEPTION',
			module: 'background',
			context: { executionContext: 'service-worker', kind: 'EXCEPTION' },
		});
		expect(entry?.errorMessage).not.toContain('secret-value');
		expect(entry?.stackTrace).not.toBeNull();
	});

	it('エラーコードを持つ例外はそのコードで記録する', async () => {
		const sink = new InMemoryLogSink();
		const report = createLoggerErrorReporter(createTestLogger(sink), 'extension-page');
		await report('REJECTION', new AppError('STORAGE_READ_FAILED', 'read failed'));

		expect(sink.entries[0]).toMatchObject({
			event: UNHANDLED_ERROR_EVENTS.REJECTION,
			errorCode: 'STORAGE_READ_FAILED',
			context: { executionContext: 'extension-page', kind: 'REJECTION' },
		});
	});

	it('ログの保存に失敗した場合は reject する', async () => {
		const failure = new AppError('LOG_PERSIST_FAILED', 'disk full');
		const report = createLoggerErrorReporter(
			createTestLogger({ write: () => Promise.reject(failure) }),
			'service-worker',
		);
		await expect(report('EXCEPTION', new Error('boom'))).rejects.toBe(failure);
	});
});

describe('installLoggerErrorCapture', () => {
	it('捕捉したエラーを Logger に記録し、記録できない場合は開発者コンソールに出力する', async () => {
		const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
		const sink = new InMemoryLogSink();
		const { port, fireRejection } = createTarget();
		installLoggerErrorCapture({
			target: port,
			logger: createTestLogger(sink),
			executionContext: 'extension-page',
		});
		fireRejection(new Error('boom'));
		await flush();
		expect(sink.entries).toHaveLength(1);
		expect(consoleError).not.toHaveBeenCalled();

		const failing = createTarget();
		installLoggerErrorCapture({
			target: failing.port,
			logger: createTestLogger({ write: () => Promise.reject(new Error('disk full')) }),
			executionContext: 'extension-page',
		});
		failing.fireRejection('rejected');
		await flush();
		expect(consoleError).toHaveBeenCalledTimes(1);
	});

	it('reportUnloggedError はエラーコードを付けて開発者コンソールに出力する', () => {
		const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
		const error = new Error('disk full');
		reportUnloggedError(error, 'original');
		expect(consoleError).toHaveBeenCalledWith(
			expect.stringContaining('LOG_PERSIST_FAILED'),
			error,
			'original',
		);
	});
});
