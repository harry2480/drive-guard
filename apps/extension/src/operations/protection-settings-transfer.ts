import { AppError } from '@/src/errors/app-error';
import type { ErrorCode } from '@/src/errors/error-codes';
import { normalizeError } from '@/src/errors/normalize-error';
import type { Logger } from '@/src/logging/logger';
import type { TraceContext } from '@/src/logging/trace-context';
import type {
	SettingsChangeAuthorization,
	SettingsChangeGate,
} from '@/src/operations/settings-change-gate';
import type {
	SettingsChange,
	SettingsChangeScope,
} from '@/src/protection/evaluate-settings-change';
import { planSettingsImport, type SettingsImportPlan } from '@/src/protection/plan-settings-import';
import type { ProtectedResource } from '@/src/schemas/protected-resource';
import {
	PROTECTION_SETTINGS_FILE_FORMAT,
	PROTECTION_SETTINGS_SCHEMA_VERSION,
	parseProtectionSettingsFile,
	type ProtectionSettingsFile,
	type ProtectionSettingsFileRejection,
} from '@/src/schemas/protection-settings-file';
import type { ProtectedResourceRepository } from '@/src/storage/protected-resource-repository';

/**
 * 保護設定のインポート・エクスポート（要件 FR-022、UI-014、AC-072〜AC-075）。
 *
 * - エクスポート: 保護対象から保護ルールの復元に必要な項目だけを取り出して JSON にする。
 *   認証用の秘密情報・認証許可は読み出し元に含めず、出力項目も明示的に選ぶ（AC-072）
 * - インポート: ファイル全体をスキーマとスキーマバージョンで検証し、1件でも不正なら何も変更しない（AC-074）。
 *   既存設定とマージし（AC-073）、保護を縮小する場合は設定変更の認証ゲート（#47）で追加認証を求める（AC-075）。
 *   インポートした保護対象はこの端末の画面で確認していないため、確認状態 unknown・祖先未記録で登録する
 *
 * 開始と結果は共通 Logger に記録する。表示名・ファイルの内容は記録しない。
 */

/** ログイベント名 */
export const PROTECTION_SETTINGS_TRANSFER_EVENTS = {
	export: 'settings.export',
	import: 'settings.import',
} as const;

/** 読み込むインポートファイルの上限（バイト） */
export const MAX_IMPORT_FILE_BYTES = 5 * 1024 * 1024;

/** エクスポートファイルの MIME タイプ */
const EXPORT_MIME_TYPE = 'application/json';

/** 保存済みの保護対象の読み出し元。本番は DataStore、テストではフェイクに差し替える */
export type ProtectedResourceSource = {
	listAll(trace?: TraceContext | null): Promise<readonly ProtectedResource[]>;
};

/** インポートするファイル。File・Blob をそのまま渡せる */
type ImportFileSource = {
	readonly size: number;
	text(): Promise<string>;
};

export type ProtectionSettingsExportFile = {
	readonly fileName: string;
	readonly blob: Blob;
	/** 出力した保護対象の件数 */
	readonly count: number;
};

/** インポートの拒否理由。ファイル内容の不正に加え、サイズ超過を含む */
export type ImportRejectionReason = ProtectionSettingsFileRejection | 'too_large';

export type ImportSummary = {
	readonly added: number;
	readonly updated: number;
	readonly unchanged: number;
	/** 適用中に他の変更と競合して反映しなかった件数（登録済み・削除済み） */
	readonly skipped: number;
};

export type ProtectionSettingsImportResult =
	/** マージを適用した */
	| { readonly status: 'applied'; readonly summary: ImportSummary }
	/** ファイルが不正なため何も変更していない */
	| {
			readonly status: 'invalid';
			readonly errorCode: 'IMPORT_VALIDATION_FAILED';
			readonly reason: ImportRejectionReason;
	  }
	/** 保護を縮小するため追加認証が必要。何も変更していない */
	| {
			readonly status: 'auth_required';
			readonly scope: SettingsChangeScope;
			/** 保護範囲が縮小される保護対象の件数 */
			readonly weakenedCount: number;
	  }
	/** 認証許可の不一致などで拒否した。何も変更していない */
	| { readonly status: 'rejected'; readonly errorCode: ErrorCode };

export type ProtectionSettingsTransfer = {
	/** 保護設定をエクスポートファイルにする。読み出しに失敗した場合は記録して reject する */
	exportToFile(): Promise<ProtectionSettingsExportFile>;
	/**
	 * ファイルを検証し、既存設定とマージする。保護を縮小する場合は authorization が必要。
	 * 保存に失敗した場合は記録して reject する
	 */
	importFromFile(
		file: ImportFileSource,
		authorization: SettingsChangeAuthorization | null,
	): Promise<ProtectionSettingsImportResult>;
};

export type ProtectionSettingsTransferDependencies = {
	readonly source: ProtectedResourceSource;
	readonly repository: Pick<ProtectedResourceRepository, 'register' | 'updateProtectionMode'>;
	readonly gate: SettingsChangeGate;
	readonly logger: Logger;
	/** 現在時刻（エポックミリ秒）。本番では `Date.now` */
	readonly now: () => number;
};

/** 保護対象からエクスポートする項目だけを取り出す。秘密情報や端末固有の情報は含めない */
function buildProtectionSettingsFile(
	resources: readonly ProtectedResource[],
	exportedAt: number,
): ProtectionSettingsFile {
	return {
		format: PROTECTION_SETTINGS_FILE_FORMAT,
		schemaVersion: PROTECTION_SETTINGS_SCHEMA_VERSION,
		exportedAt: new Date(exportedAt).toISOString(),
		protectedResources: resources.map((resource) => ({
			accountId: resource.accountId,
			resourceType: resource.resourceType,
			resourceId: resource.resourceId,
			protectionMode: resource.protectionMode,
			displayName: resource.displayName,
		})),
	};
}

/** ファイル名に使う日時（UTC、例: 20260301T000000Z） */
const fileTimestamp = (time: number): string =>
	new Date(time)
		.toISOString()
		.replace(/[-:]/g, '')
		.replace(/\.\d{3}/, '');

export const createProtectionSettingsTransfer = (
	deps: ProtectionSettingsTransferDependencies,
): ProtectionSettingsTransfer => {
	const { source, repository, gate, logger, now } = deps;

	const exportToFile = async (): Promise<ProtectionSettingsExportFile> => {
		const span = await logger.startSpan({
			level: 'INFO',
			category: 'CONFIG',
			event: PROTECTION_SETTINGS_TRANSFER_EVENTS.export,
			message: '保護設定のエクスポートを開始しました',
		});
		let resources: readonly ProtectedResource[];
		try {
			resources = await source.listAll(span.context);
		} catch (error) {
			const normalized = normalizeError(error, { fallbackCode: 'STORAGE_READ_FAILED' });
			await span.end({
				level: 'ERROR',
				result: 'FAILURE',
				message: '保護設定を読み込めないためエクスポートを中止しました',
				error,
				errorCode: normalized.code,
			});
			throw new AppError(normalized.code, 'Failed to export protection settings', {
				cause: error,
			});
		}
		const time = now();
		const file = buildProtectionSettingsFile(resources, time);
		await span.end({
			level: 'INFO',
			result: 'SUCCESS',
			message: '保護設定をエクスポートしました',
			context: { count: file.protectedResources.length },
		});
		return {
			fileName: `drive-guard-protection-settings-${fileTimestamp(time)}.json`,
			blob: new Blob([JSON.stringify(file, null, 2)], { type: EXPORT_MIME_TYPE }),
			count: file.protectedResources.length,
		};
	};

	/** 計画を適用する。検証済みの計画だけを渡す */
	const applyPlan = async (
		plan: SettingsImportPlan,
		trace: TraceContext,
	): Promise<ImportSummary> => {
		let added = 0;
		let updated = 0;
		let skipped = 0;
		for (const entry of plan.additions) {
			const result = await repository.register(
				{
					accountId: entry.accountId,
					resourceType: entry.resourceType,
					resourceId: entry.resourceId,
					protectionMode: entry.protectionMode,
					displayName: entry.displayName,
					verificationStatus: 'unknown',
				},
				trace,
			);
			if (result.status === 'registered') {
				added += 1;
			} else {
				skipped += 1;
			}
		}
		for (const update of plan.modeUpdates) {
			const result = await repository.updateProtectionMode(update.id, update.to, trace);
			if (result.status === 'updated') {
				updated += 1;
			} else {
				skipped += 1;
			}
		}
		return { added, updated, unchanged: plan.unchangedCount, skipped };
	};

	const importFromFile = async (
		file: ImportFileSource,
		authorization: SettingsChangeAuthorization | null,
	): Promise<ProtectionSettingsImportResult> => {
		const span = await logger.startSpan({
			level: 'INFO',
			category: 'CONFIG',
			event: PROTECTION_SETTINGS_TRANSFER_EVENTS.import,
			message: '保護設定のインポートを開始しました',
			context: { fileSize: file.size, withAuthorization: authorization !== null },
		});

		const invalid = async (
			reason: ImportRejectionReason,
			issuePaths: readonly string[] = [],
		): Promise<ProtectionSettingsImportResult> => {
			await span.end({
				level: 'WARN',
				result: 'BLOCKED',
				message: '不正なインポートファイルのため、インポート全体を中止しました',
				errorCode: 'IMPORT_VALIDATION_FAILED',
				context: { reason, issuePaths: [...issuePaths] },
			});
			return { status: 'invalid', errorCode: 'IMPORT_VALIDATION_FAILED', reason };
		};

		const fail = async (error: unknown, fallbackCode: ErrorCode, message: string) => {
			await span.end({
				level: 'ERROR',
				result: 'FAILURE',
				message,
				error,
				errorCode: normalizeError(error, { fallbackCode }).code,
			});
		};

		if (file.size > MAX_IMPORT_FILE_BYTES) {
			return invalid('too_large');
		}
		let text: string;
		try {
			text = await file.text();
		} catch (error) {
			await fail(error, 'IMPORT_VALIDATION_FAILED', 'インポートファイルを読み込めませんでした');
			throw error;
		}
		const parsed = parseProtectionSettingsFile(text);
		if (!parsed.ok) {
			return invalid(parsed.reason, parsed.issuePaths);
		}

		let current: readonly ProtectedResource[];
		try {
			current = await source.listAll(span.context);
		} catch (error) {
			await fail(
				error,
				'STORAGE_READ_FAILED',
				'既存の保護設定を読み込めないためインポートを中止しました',
			);
			throw error;
		}

		const plan = planSettingsImport(current, parsed.file.protectedResources);
		const change: SettingsChange = {
			kind: 'IMPORT_SETTINGS',
			currentRules: [...plan.currentRules],
			resultingRules: [...plan.resultingRules],
		};
		const planContext = {
			additions: plan.additions.length,
			modeUpdates: plan.modeUpdates.length,
			unchanged: plan.unchangedCount,
		};

		let gated;
		try {
			gated = await gate.apply(
				change,
				authorization,
				(trace) => applyPlan(plan, trace),
				span.context,
			);
		} catch (error) {
			// ゲートが適用失敗を記録済み。インポート全体の結果も失敗として記録する
			await fail(error, 'STORAGE_WRITE_FAILED', '保護設定のインポートに失敗しました');
			throw error;
		}

		switch (gated.status) {
			case 'applied':
				await span.end({
					level: 'INFO',
					result: 'SUCCESS',
					message: '保護設定をインポートしました',
					context: { ...planContext, ...gated.value },
				});
				return { status: 'applied', summary: gated.value };
			case 'auth_required':
				await span.end({
					level: 'INFO',
					result: 'BLOCKED',
					message: '保護を縮小するインポートのため追加認証が必要です',
					context: { ...planContext, weakened: gated.evaluation.scope.resourceIds.length },
				});
				return {
					status: 'auth_required',
					scope: gated.evaluation.scope,
					weakenedCount: gated.evaluation.scope.resourceIds.length,
				};
			case 'rejected':
				await span.end({
					level: 'WARN',
					result: 'BLOCKED',
					message: '保護設定のインポートを拒否しました',
					errorCode: gated.errorCode,
					context: planContext,
				});
				return { status: 'rejected', errorCode: gated.errorCode };
		}
	};

	return { exportToFile, importFromFile };
};
