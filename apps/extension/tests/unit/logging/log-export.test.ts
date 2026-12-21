import 'fake-indexeddb/auto';
import { AppError } from '@/src/errors/app-error';
import {
	createIndexedDbLogBatchReader,
	type LogBatchReader,
} from '@/src/logging/indexed-db-log-reader';
import { IndexedDbLogStore } from '@/src/logging/indexed-db-log-store';
import { createLogDatabase, type LogDatabase } from '@/src/logging/log-database';
import {
	createDiagnosticLogExportRequest,
	createLogExporter,
	type LogExporterDependencies,
} from '@/src/logging/log-export';
import { LOG_EXPORT_CSV_COLUMNS } from '@/src/logging/log-export-format';
import type { LogSink } from '@/src/logging/log-sink';
import { InMemoryLogSink } from '@/src/logging/log-sink';
import { createLogger } from '@/src/logging/logger';
import type { LogEntry } from '@/src/schemas/log-entry';
import { beforeEach, describe, expect, it } from 'vitest';
import { logEntry, parseCsv, uuid } from './log-export-fixtures';

const NOW = Date.UTC(2026, 11, 21, 3, 4, 5);

let idCounter = 0;
const generateId = () => uuid(900_000 + ++idCounter);

const createTestLogger = (sink: LogSink) =>
	createLogger({ module: 'logging', sink, extensionVersion: '1.0.0', now: () => NOW, generateId });

/** 配列からバッチを返すリーダー。読み出したバッチサイズを記録する */
const arrayReader = (entries: readonly LogEntry[], requested: number[] = []): LogBatchReader =>
	async function* (batchSize) {
		requested.push(batchSize);
		for (let i = 0; i < entries.length; i += batchSize) {
			yield entries.slice(i, i + batchSize);
		}
	};

const failingReader = (afterBatches: number): LogBatchReader =>
	async function* () {
		for (let i = 0; i < afterBatches; i++) {
			yield [logEntry(i + 1)];
		}
		throw new AppError('STORAGE_READ_FAILED', 'Failed to read log entries');
	};

const entries = [
	logEntry(1, { level: 'INFO' }),
	logEntry(2, { level: 'ERROR', message: '=1+1' }),
	logEntry(3, { level: 'WARN' }),
	logEntry(4, { level: 'ERROR' }),
];

const setup = (overrides: Partial<LogExporterDependencies> = {}) => {
	const sink = new InMemoryLogSink();
	const exporter = createLogExporter({
		readBatches: arrayReader(entries),
		logger: createTestLogger(sink),
		now: () => NOW,
		batchSize: 2,
		...overrides,
	});
	return { sink, exporter };
};

const collectText = async (
	exporter: ReturnType<typeof createLogExporter>,
	request: Parameters<ReturnType<typeof createLogExporter>['exportTo']>[0],
) => {
	const chunks: string[] = [];
	const result = await exporter.exportTo(request, (chunk) => {
		chunks.push(chunk);
	});
	return { result, text: chunks.join('') };
};

beforeEach(() => {
	idCounter = 0;
});

describe('createLogExporter', () => {
	describe('出力範囲（FR-040）', () => {
		it('filter を指定しない場合は全件を出力する', async () => {
			const { exporter } = setup();
			const { result, text } = await collectText(exporter, { format: 'json' });
			expect(JSON.parse(text)).toEqual(entries);
			expect(result).toEqual({ format: 'json', scope: 'all', exportedCount: 4, scannedCount: 4 });
		});

		it('現在の絞り込み条件に一致したログだけを出力する', async () => {
			const { exporter } = setup();
			const { result, text } = await collectText(exporter, {
				format: 'jsonl',
				filter: (entry) => entry.level === 'ERROR',
			});
			const lines = text.split('\n').filter((line) => line !== '');
			expect(lines.map((line) => JSON.parse(line))).toEqual([entries[1], entries[3]]);
			expect(result).toEqual({
				format: 'jsonl',
				scope: 'filtered',
				exportedCount: 2,
				scannedCount: 4,
			});
		});

		it('絞り込み結果が0件でも正しい JSON を出力する', async () => {
			const { exporter } = setup();
			const { text } = await collectText(exporter, { format: 'json', filter: () => false });
			expect(JSON.parse(text)).toEqual([]);
		});

		it('CSV では数式になりうる値をエスケープして出力する（AC-070）', async () => {
			const { exporter } = setup();
			const { text } = await collectText(exporter, { format: 'csv' });
			const rows = parseCsv(text.slice(1));
			expect(rows[0]).toEqual(LOG_EXPORT_CSV_COLUMNS);
			expect((rows[2] as string[])[LOG_EXPORT_CSV_COLUMNS.indexOf('message')]).toBe("'=1+1");
		});
	});

	describe('大量ログ', () => {
		it('指定したバッチサイズで読み出し、レコードごとに逐次書き出す', async () => {
			const requested: number[] = [];
			const many = Array.from({ length: 25 }, (_, i) => logEntry(i + 1));
			const { exporter } = setup({ readBatches: arrayReader(many, requested), batchSize: 10 });
			const chunks: string[] = [];
			await exporter.exportTo({ format: 'jsonl' }, (chunk) => {
				chunks.push(chunk);
			});
			expect(requested).toEqual([10]);
			// ヘッダー + 25件 + フッターを個別のチャンクとして書き出す
			expect(chunks).toHaveLength(27);
		});

		it('IndexedDB の全ログをバッチ読み出しで出力できる', async () => {
			const db: LogDatabase = createLogDatabase('test-log-export-indexed-db');
			try {
				const store = new IndexedDbLogStore(db);
				const many = Array.from({ length: 30 }, (_, i) => logEntry(i + 1));
				for (const entry of many) {
					await store.write(entry);
				}
				const { exporter } = setup({
					readBatches: createIndexedDbLogBatchReader(db),
					batchSize: 7,
				});
				const { text } = await collectText(exporter, { format: 'json' });
				expect(JSON.parse(text)).toEqual(many);
			} finally {
				db.close();
				await db.delete({ disableAutoOpen: false });
			}
		});
	});

	describe('結果の記録（FR-025）', () => {
		it('開始と成功を Logger で記録する', async () => {
			const { sink, exporter } = setup();
			await collectText(exporter, { format: 'csv', filter: () => true });
			const [started, ended] = sink.entries;
			expect(sink.entries).toHaveLength(2);
			expect(started).toMatchObject({
				category: 'LOGGING',
				event: 'log.export',
				result: 'STARTED',
				context: { format: 'csv', scope: 'filtered' },
			});
			expect(ended).toMatchObject({
				event: 'log.export',
				result: 'SUCCESS',
				errorCode: null,
				traceId: started?.traceId,
				spanId: started?.spanId,
				context: { format: 'csv', scope: 'filtered', exportedCount: 4, scannedCount: 4 },
			});
		});

		it('読み出しに失敗した場合は LOG_EXPORT_FAILED として記録し reject する', async () => {
			const { sink, exporter } = setup({ readBatches: failingReader(1) });
			const error = await exporter
				.exportTo({ format: 'json' }, () => {})
				.catch((caught: unknown) => caught);
			expect(error).toBeInstanceOf(AppError);
			expect((error as AppError).code).toBe('LOG_EXPORT_FAILED');
			expect((error as AppError).cause).toMatchObject({ code: 'STORAGE_READ_FAILED' });
			expect(sink.entries.at(-1)).toMatchObject({
				event: 'log.export',
				level: 'ERROR',
				result: 'FAILURE',
				errorCode: 'LOG_EXPORT_FAILED',
			});
		});

		it('書き出しに失敗した場合も LOG_EXPORT_FAILED として記録し reject する', async () => {
			const { sink, exporter } = setup();
			await expect(
				exporter.exportTo({ format: 'jsonl' }, () => {
					throw new Error('disk full');
				}),
			).rejects.toMatchObject({ code: 'LOG_EXPORT_FAILED' });
			expect(sink.entries.at(-1)).toMatchObject({
				result: 'FAILURE',
				errorCode: 'LOG_EXPORT_FAILED',
			});
		});

		it('絞り込み条件が例外を投げた場合も LOG_EXPORT_FAILED になる', async () => {
			const { exporter } = setup();
			await expect(
				exporter.exportTo(
					{
						format: 'json',
						filter: () => {
							throw new Error('broken filter');
						},
					},
					() => {},
				),
			).rejects.toMatchObject({ code: 'LOG_EXPORT_FAILED' });
		});
	});

	describe('exportToFile', () => {
		it('形式に応じた MIME タイプとファイル名の Blob を返す', async () => {
			const { exporter } = setup();
			const file = await exporter.exportToFile({ format: 'csv' });
			expect(file.fileName).toBe('drive-guard-logs-20261221T030405Z.csv');
			expect(file.blob.type).toBe('text/csv;charset=utf-8');
			expect(file.exportedCount).toBe(4);
			const rows = parseCsv((await file.blob.text()).replace(/^\uFEFF/, ''));
			expect(rows).toHaveLength(5);
		});

		it('絞り込み出力の JSON を Blob から復元できる', async () => {
			const { exporter } = setup();
			const file = await exporter.exportToFile({
				format: 'json',
				filter: (entry) => entry.level === 'WARN',
			});
			expect(file.fileName).toBe('drive-guard-logs-filtered-20261221T030405Z.json');
			expect(file.blob.type).toBe('application/json');
			expect(JSON.parse(await file.blob.text())).toEqual([entries[2]]);
		});

		it('失敗時は Blob を返さず LOG_EXPORT_FAILED で reject する', async () => {
			const { exporter } = setup({ readBatches: failingReader(0) });
			await expect(exporter.exportToFile({ format: 'jsonl' })).rejects.toMatchObject({
				code: 'LOG_EXPORT_FAILED',
			});
		});
	});

	describe('診断ログの匿名化出力（FR-041）', () => {
		const personalEntries = [
			logEntry(1, {
				accountId: 'taro@example.com',
				resourceIds: ['folder-abc'],
				message: 'Blocked folder-abc',
				context: { folderName: '経理', ownerEmail: 'taro@example.com' },
			}),
			logEntry(2, { level: 'ERROR', accountId: 'hanako@example.com', resourceIds: ['file-xyz'] }),
			logEntry(3, { accountId: 'taro@example.com', resourceIds: ['folder-abc', 'file-xyz'] }),
		];
		const personalSetup = () => setup({ readBatches: arrayReader(personalEntries) });

		it('診断ログ出力のリクエストは初期状態で匿名化する（AC-065）', () => {
			expect(createDiagnosticLogExportRequest({ format: 'json' })).toEqual({
				format: 'json',
				filter: undefined,
				anonymize: true,
			});
			expect(createDiagnosticLogExportRequest({ format: 'csv', anonymize: false }).anonymize).toBe(
				false,
			);
		});

		it('匿名化した出力に元の識別子を含まず、同一エクスポート内で同一の匿名識別子を使う', async () => {
			const { exporter } = personalSetup();
			const { text } = await collectText(
				exporter,
				createDiagnosticLogExportRequest({ format: 'json' }),
			);
			for (const raw of [
				'taro@example.com',
				'hanako@example.com',
				'folder-abc',
				'file-xyz',
				'経理',
			]) {
				expect(text).not.toContain(raw);
			}
			const exported = JSON.parse(text) as LogEntry[];
			expect(exported.map((entry) => entry.accountId)).toEqual([
				'[account-1]',
				'[account-2]',
				'[account-1]',
			]);
			expect(exported.map((entry) => entry.resourceIds)).toEqual([
				['[resource-1]'],
				['[resource-2]'],
				['[resource-1]', '[resource-2]'],
			]);
			expect(exported[0]?.message).toBe('Blocked [resource-1]');
		});

		it('エクスポートごとに匿名識別子の対応表を作り直す', async () => {
			const { exporter } = personalSetup();
			const errorsOnly = createDiagnosticLogExportRequest({
				format: 'jsonl',
				filter: (entry) => entry.level === 'ERROR',
			});
			const first = await collectText(exporter, errorsOnly);
			const second = await collectText(exporter, errorsOnly);
			expect(JSON.parse(first.text).accountId).toBe('[account-1]');
			expect(JSON.parse(second.text).accountId).toBe('[account-1]');
		});

		it('匿名化の有無を Logger に記録し、ファイル名で区別する', async () => {
			const { sink, exporter } = personalSetup();
			const file = await exporter.exportToFile(createDiagnosticLogExportRequest({ format: 'csv' }));
			expect(file.fileName).toBe('drive-guard-logs-anonymized-20261221T030405Z.csv');
			expect(await file.blob.text()).not.toContain('taro@example.com');
			expect(sink.entries[0]?.context).toMatchObject({ anonymized: true });
			expect(sink.entries[1]?.context).toMatchObject({ anonymized: true, exportedCount: 3 });
		});

		it('anonymize を指定しない通常のエクスポートは匿名化しない', async () => {
			const { sink, exporter } = personalSetup();
			const { text } = await collectText(exporter, { format: 'json' });
			expect(JSON.parse(text)).toEqual(personalEntries);
			expect(sink.entries[0]?.context).toMatchObject({ anonymized: false });
		});
	});
});
