import { AppError } from '@/src/errors/app-error';
import {
	DEFAULT_LOG_READ_BATCH_SIZE,
	type LogBatchReader,
} from '@/src/logging/indexed-db-log-reader';
import { createLogAnonymizer } from '@/src/logging/log-anonymizer';
import {
	buildLogExportFileName,
	getLogExportSerializer,
	LOG_EXPORT_MIME_TYPES,
	type LogExportFormat,
} from '@/src/logging/log-export-format';
import type { Logger } from '@/src/logging/logger';
import type { LogEntry } from '@/src/schemas/log-entry';

/**
 * ログエクスポート（要件 FR-040）。
 *
 * ログをバッチ単位で読み出し、絞り込み条件に一致したものだけを直列化して逐次書き出す。
 * 開始と結果は共通 Logger で記録し、失敗時は LOG_EXPORT_FAILED に正規化して reject する。
 */

/** 絞り込み条件。ログ一覧画面（#57）の現在の条件を述語として受け取る */
export type LogEntryPredicate = (entry: LogEntry) => boolean;

/** all は全件、filtered は現在の絞り込み条件に一致したログだけを出力する */
export type LogExportScope = 'all' | 'filtered';

export type LogExportRequest = {
	readonly format: LogExportFormat;
	/** 指定した場合は絞り込み条件での出力（filtered）、省略時は全件出力（all） */
	readonly filter?: LogEntryPredicate;
	/**
	 * true の場合は個人情報を匿名化して出力する（要件 FR-041）。省略時は匿名化しない（FR-040 の通常出力）。
	 * 診断ログ出力では createDiagnosticLogExportRequest で既定値 true を使う
	 */
	readonly anonymize?: boolean;
};

/**
 * 診断ログ出力（GitHub Issue 等への添付用）のリクエストを作る。
 * 初期状態で匿名化する（要件 FR-041、AC-065）。匿名化しない出力は anonymize: false の明示が必要
 */
export const createDiagnosticLogExportRequest = ({
	format,
	filter,
	anonymize = true,
}: LogExportRequest): LogExportRequest => ({ format, filter, anonymize });

export type LogExportResult = {
	readonly format: LogExportFormat;
	readonly scope: LogExportScope;
	/** 出力した件数 */
	readonly exportedCount: number;
	/** 読み出した件数（絞り込み前） */
	readonly scannedCount: number;
};

export type LogExportFile = LogExportResult & {
	readonly fileName: string;
	readonly blob: Blob;
};

/** 生成した文字列チャンクの書き出し先。失敗時は reject する */
export type LogExportWriter = (chunk: string) => void | Promise<void>;

export type LogExporterDependencies = {
	readonly readBatches: LogBatchReader;
	/** エクスポートの開始・結果を記録する Logger */
	readonly logger: Logger;
	/** ファイル名に使う現在時刻（エポックミリ秒）。本番では `Date.now` */
	readonly now: () => number;
	/** 1回に読み出す件数。既定は DEFAULT_LOG_READ_BATCH_SIZE */
	readonly batchSize?: number;
};

export type LogExporter = {
	/** 生成したチャンクを writer に逐次書き出す */
	exportTo(request: LogExportRequest, writer: LogExportWriter): Promise<LogExportResult>;
	/**
	 * ダウンロード用の Blob を生成する。
	 * チャンクは一定量ごとに Blob へ移し（ブラウザがディスクへ退避できる）、1つの文字列に連結しない
	 */
	exportToFile(request: LogExportRequest): Promise<LogExportFile>;
};

/** 文字列チャンクを Blob に移す目安（UTF-16 の文字数） */
const BLOB_FLUSH_THRESHOLD = 1024 * 1024;

export const createLogExporter = (deps: LogExporterDependencies): LogExporter => {
	const { readBatches, logger, now } = deps;
	const batchSize = deps.batchSize ?? DEFAULT_LOG_READ_BATCH_SIZE;

	const write = async (
		{ format, filter, anonymize = false }: LogExportRequest,
		writer: LogExportWriter,
	): Promise<Omit<LogExportResult, 'format' | 'scope'>> => {
		const serializer = getLogExportSerializer(format);
		// 匿名化器はエクスポートごとに作り、同一エクスポート内でだけ匿名識別子を対応させる
		const anonymizer = anonymize ? createLogAnonymizer() : null;
		let exportedCount = 0;
		let scannedCount = 0;
		await writer(serializer.header());
		for await (const batch of readBatches(batchSize)) {
			scannedCount += batch.length;
			for (const entry of batch) {
				if (filter !== undefined && !filter(entry)) {
					continue;
				}
				const output = anonymizer === null ? entry : anonymizer.anonymize(entry);
				await writer(serializer.record(output, exportedCount));
				exportedCount += 1;
			}
		}
		await writer(serializer.footer(exportedCount));
		return { exportedCount, scannedCount };
	};

	const exportTo = async (
		request: LogExportRequest,
		writer: LogExportWriter,
	): Promise<LogExportResult> => {
		const scope: LogExportScope = request.filter === undefined ? 'all' : 'filtered';
		const anonymized = request.anonymize ?? false;
		const span = await logger.startSpan({
			level: 'INFO',
			category: 'LOGGING',
			event: 'log.export',
			message: 'Log export started',
			context: { format: request.format, scope, anonymized },
		});
		let counts: Omit<LogExportResult, 'format' | 'scope'>;
		try {
			counts = await write(request, writer);
		} catch (error) {
			const exportError = new AppError('LOG_EXPORT_FAILED', 'Failed to export logs', {
				cause: error,
			});
			await span.end({
				result: 'FAILURE',
				level: 'ERROR',
				message: 'Log export failed',
				error: exportError,
				errorCode: 'LOG_EXPORT_FAILED',
			});
			throw exportError;
		}
		await span.end({
			result: 'SUCCESS',
			level: 'INFO',
			message: 'Log export completed',
			context: { format: request.format, scope, anonymized, ...counts },
		});
		return { format: request.format, scope, ...counts };
	};

	const exportToFile = async (request: LogExportRequest): Promise<LogExportFile> => {
		const blobParts: Blob[] = [];
		let pending: string[] = [];
		let pendingLength = 0;
		const flush = () => {
			if (pending.length > 0) {
				blobParts.push(new Blob(pending));
				pending = [];
				pendingLength = 0;
			}
		};
		const result = await exportTo(request, (chunk) => {
			pending.push(chunk);
			pendingLength += chunk.length;
			if (pendingLength >= BLOB_FLUSH_THRESHOLD) {
				flush();
			}
		});
		flush();
		return {
			...result,
			fileName: buildLogExportFileName(
				request.format,
				result.scope,
				now(),
				request.anonymize ?? false,
			),
			blob: new Blob(blobParts, { type: LOG_EXPORT_MIME_TYPES[request.format] }),
		};
	};

	return { exportTo, exportToFile };
};
