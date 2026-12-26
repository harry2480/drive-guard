/**
 * 操作制御マトリクスによる判定（要件 7.1、7.2、FR-008、AC-007・AC-008・AC-016・AC-017）。
 *
 * 操作の種別と保護判定の結果から、許可（ALLOW）・認証要求（REQUIRE_AUTH）・拒否（DENY）を決める。
 * 結論は OPERATION_CONTROL_MATRIX の1か所だけで決め、操作ごとの保護判定は既存の判定に委ねる。
 *
 * - 削除系（ゴミ箱への移動・完全削除・ゴミ箱を空にする・共有ドライブ削除）は evaluateDeletionImpact（#34）、
 *   移動は evaluateMoveProtection（#35）で保護判定し、その結果をマトリクスの列
 *   （非保護・保護対象・所属フォルダ不明・判定不能）に当てはめる
 * - 所属フォルダ不明は、所属フォルダを画面から読み取れない画面からの削除で、継承保護の有無だけが確定できない場合。
 *   保護対象を含む可能性があるため、削除系は拒否ではなく認証要求とする（要件 7.2、10.4）
 * - 閲覧・編集・ファイル作成・名前変更・ゴミ箱からの復元は、マトリクス上どの列でも許可のため保護判定を行わない
 * - ゴミ箱を空にする操作の対象範囲は、ゴミ箱画面に表示された一覧（要件 10.2 の画面情報）で受け取る。
 *   一覧を最後まで確認できない・取得できない場合は対象範囲を確定できないため拒否する（FR-008）
 * - ゴミ箱に移動されたリソースも保護ルールはリソース ID で照合するため、保護ルールは維持される（FR-008）。
 *   ゴミ箱の画面ではパンくずが表示されないため、継承保護の判定には記録済みの祖先チェーンを呼び出し側が渡す。
 *   祖先チェーンがなく個別保護でもない場合は判定不能として拒否する（Fail Closed、要件 10.4）
 * - 副作用のない純粋関数。入力は Zod で検証し、不正な場合は例外を投げずに拒否する（Fail Closed）
 * - 処理時間の計測と保護判定ログ（FR-028）の記録は呼び出し側で行う
 */
import { z } from 'zod';
import type { ErrorCode } from '@/src/errors/error-codes';
import {
	DeletionTargetInputSchema,
	evaluateDeletionImpact,
	type DeletionDecision,
	type DeletionImpactEvaluation,
} from '@/src/protection/evaluate-deletion-impact';
import {
	evaluateMoveProtection,
	MoveLocationSchema,
	type MoveProtectionEvaluation,
} from '@/src/protection/evaluate-move-protection';
import { ProtectionTargetSchema } from '@/src/protection/evaluate-protection';
import type { OperationType } from '@/src/schemas/enums';
import { ProtectedResourceSchema } from '@/src/schemas/protected-resource';

/** 操作の扱い（要件 7.2）。ALLOW は許可、REQUIRE_AUTH は認証要求、DENY は拒否 */
export type OperationControlDecision = DeletionDecision;

/** マトリクスの列。保護判定の結果を4つに分類したもの（要件 7.2） */
export const PROTECTION_CLASSES = [
	'UNPROTECTED',
	'PROTECTED',
	'FOLDER_UNOBSERVABLE',
	'UNKNOWN',
] as const;
export type ProtectionClass = (typeof PROTECTION_CLASSES)[number];

/** マトリクスの行（要件 7.2 の操作） */
export const MATRIX_ROWS = [
	'VIEW',
	'EDIT',
	'CREATE_FILE',
	'RENAME',
	'TRASH',
	'PERMANENT_DELETE',
	'EMPTY_TRASH',
	'DELETE_PARENT_FOLDER',
	'DELETE_SHARED_DRIVE',
	'MOVE_PROTECTION_MAINTAINED',
	'MOVE_PROTECTION_WEAKENED',
	'RESTORE_FROM_TRASH',
] as const;
export type MatrixRow = (typeof MATRIX_ROWS)[number];

/**
 * 操作制御マトリクス（要件 7.2）。拡張機能が検知・制御できる操作経路に適用する。
 * ゴミ箱からの復元の「判定不能」は「原則許可」（AC-016）のため許可とする。
 * 所属フォルダ不明の列は画面上の削除（ゴミ箱への移動・完全削除・親フォルダ削除・共有ドライブ削除）だけに生じる。
 * ゴミ箱を空にする操作と移動はこの列に当てはまらないため、当てはまった場合は安全側に拒否とする。
 */
export const OPERATION_CONTROL_MATRIX = {
	VIEW: {
		UNPROTECTED: 'ALLOW',
		PROTECTED: 'ALLOW',
		FOLDER_UNOBSERVABLE: 'ALLOW',
		UNKNOWN: 'ALLOW',
	},
	EDIT: {
		UNPROTECTED: 'ALLOW',
		PROTECTED: 'ALLOW',
		FOLDER_UNOBSERVABLE: 'ALLOW',
		UNKNOWN: 'ALLOW',
	},
	CREATE_FILE: {
		UNPROTECTED: 'ALLOW',
		PROTECTED: 'ALLOW',
		FOLDER_UNOBSERVABLE: 'ALLOW',
		UNKNOWN: 'ALLOW',
	},
	RENAME: {
		UNPROTECTED: 'ALLOW',
		PROTECTED: 'ALLOW',
		FOLDER_UNOBSERVABLE: 'ALLOW',
		UNKNOWN: 'ALLOW',
	},
	TRASH: {
		UNPROTECTED: 'ALLOW',
		PROTECTED: 'REQUIRE_AUTH',
		FOLDER_UNOBSERVABLE: 'REQUIRE_AUTH',
		UNKNOWN: 'DENY',
	},
	PERMANENT_DELETE: {
		UNPROTECTED: 'ALLOW',
		PROTECTED: 'REQUIRE_AUTH',
		FOLDER_UNOBSERVABLE: 'REQUIRE_AUTH',
		UNKNOWN: 'DENY',
	},
	EMPTY_TRASH: {
		UNPROTECTED: 'ALLOW',
		PROTECTED: 'REQUIRE_AUTH',
		FOLDER_UNOBSERVABLE: 'DENY',
		UNKNOWN: 'DENY',
	},
	DELETE_PARENT_FOLDER: {
		UNPROTECTED: 'ALLOW',
		PROTECTED: 'REQUIRE_AUTH',
		FOLDER_UNOBSERVABLE: 'REQUIRE_AUTH',
		UNKNOWN: 'DENY',
	},
	DELETE_SHARED_DRIVE: {
		UNPROTECTED: 'ALLOW',
		PROTECTED: 'REQUIRE_AUTH',
		FOLDER_UNOBSERVABLE: 'REQUIRE_AUTH',
		UNKNOWN: 'DENY',
	},
	MOVE_PROTECTION_MAINTAINED: {
		UNPROTECTED: 'ALLOW',
		PROTECTED: 'ALLOW',
		FOLDER_UNOBSERVABLE: 'DENY',
		UNKNOWN: 'DENY',
	},
	MOVE_PROTECTION_WEAKENED: {
		UNPROTECTED: 'ALLOW',
		PROTECTED: 'REQUIRE_AUTH',
		FOLDER_UNOBSERVABLE: 'DENY',
		UNKNOWN: 'DENY',
	},
	RESTORE_FROM_TRASH: {
		UNPROTECTED: 'ALLOW',
		PROTECTED: 'ALLOW',
		FOLDER_UNOBSERVABLE: 'ALLOW',
		UNKNOWN: 'ALLOW',
	},
} as const satisfies Record<MatrixRow, Record<ProtectionClass, OperationControlDecision>>;

/**
 * 削除操作の影響判定の結果をマトリクスの列に当てはめる。
 * 拒否（判定不能・不正な入力）は判定不能、保護対象を1件でも含めば保護対象、
 * 保護対象の可能性がある対象だけを含めば所属フォルダ不明とする。
 */
export function classifyDeletionImpact(deletion: DeletionImpactEvaluation): ProtectionClass {
	if (deletion.decision === 'DENY') return 'UNKNOWN';
	if (deletion.protectedCount > 0) return 'PROTECTED';
	if (deletion.possiblyProtectedCount > 0) return 'FOLDER_UNOBSERVABLE';
	return 'UNPROTECTED';
}

/** マトリクスの1セルを引く */
export function decideByMatrix(
	row: MatrixRow,
	protectionClass: ProtectionClass,
): OperationControlDecision {
	return OPERATION_CONTROL_MATRIX[row][protectionClass];
}

/** 判定する操作。操作種別（要件 7.1）に加えて、制限しない操作（閲覧・編集・作成・名前変更・復元）を含む */
export const CONTROLLED_OPERATIONS = [
	'VIEW',
	'EDIT',
	'CREATE_FILE',
	'RENAME',
	'RESTORE_FROM_TRASH',
	'TRASH',
	'PERMANENT_DELETE',
	'EMPTY_TRASH',
	'DELETE_SHARED_DRIVE',
	'MOVE',
] as const;
export type ControlledOperation = (typeof CONTROLLED_OPERATIONS)[number];

/** 制限しない操作（マトリクスのどの列でも許可）。保護判定を行わない */
const UNRESTRICTED_OPERATIONS = ['VIEW', 'EDIT', 'CREATE_FILE', 'RENAME'] as const;

/**
 * ゴミ箱画面に表示された一覧（要件 10.2 の画面情報）。
 * complete は一覧を最後まで読み込んで確認できたかを表す。
 * 各項目の ancestors はゴミ箱に移動する前の記録済み祖先チェーン（なければ null）。
 */
export const TrashListingSchema = z.object({
	items: z.array(DeletionTargetInputSchema),
	complete: z.boolean(),
});
export type TrashListing = z.infer<typeof TrashListingSchema>;

const RulesSchema = z.array(ProtectedResourceSchema);

/** 判定入力。操作ごとに必要な情報が異なる */
export const OperationControlInputSchema = z.discriminatedUnion('operation', [
	z.object({ operation: z.enum(UNRESTRICTED_OPERATIONS) }),
	z.object({ operation: z.literal('RESTORE_FROM_TRASH') }),
	z.object({
		operation: z.enum(['TRASH', 'PERMANENT_DELETE']),
		targets: z.array(DeletionTargetInputSchema).min(1),
		rules: RulesSchema,
	}),
	z.object({
		operation: z.literal('DELETE_SHARED_DRIVE'),
		targets: z
			.array(DeletionTargetInputSchema)
			.length(1)
			.refine((targets) => targets.every((item) => item.target.resourceType === 'drive'), {
				message: '共有ドライブ削除の対象は共有ドライブでなければならない',
			}),
		rules: RulesSchema,
	}),
	z.object({
		operation: z.literal('EMPTY_TRASH'),
		accountId: ProtectionTargetSchema.shape.accountId,
		/** ゴミ箱の一覧を画面から取得できない場合は null */
		trash: TrashListingSchema.nullable(),
		rules: RulesSchema,
	}),
	z.object({
		operation: z.literal('MOVE'),
		target: ProtectionTargetSchema,
		source: MoveLocationSchema,
		destination: MoveLocationSchema,
		rules: RulesSchema,
	}),
]);
export type OperationControlInput = z.infer<typeof OperationControlInputSchema>;

export const OPERATION_CONTROL_REASON_CODES = [
	/** 閲覧・編集・作成・名前変更は制限しない（AC-017） */
	'UNRESTRICTED_OPERATION',
	/** ゴミ箱からの復元は原則制限しない（AC-016） */
	'RESTORE_NOT_RESTRICTED',
	'NOT_PROTECTED',
	'PROTECTED_TARGET_INCLUDED',
	'PROTECTION_MAINTAINED',
	'PROTECTION_WEAKENED',
	/** 所属フォルダを画面から読み取れず、保護対象を含む可能性がある（要件 10.4） */
	'FOLDER_UNOBSERVABLE',
	'PROTECTION_UNDETERMINED',
	/** ゴミ箱の一覧を確認できず、ゴミ箱を空にする対象範囲を確定できない（FR-008） */
	'TRASH_SCOPE_UNDETERMINED',
	'INVALID_INPUT',
] as const;
export type OperationControlReasonCode = (typeof OPERATION_CONTROL_REASON_CODES)[number];

export type OperationControlEvaluation = {
	decision: OperationControlDecision;
	reasonCode: OperationControlReasonCode;
	/** 拒否する場合の標準エラーコード */
	errorCode: ErrorCode | null;
	/** 判定した操作。入力が不正で特定できない場合は null */
	operation: ControlledOperation | null;
	/** 操作種別（要件 7.1）。認証許可・ログに使う。制限しない操作は対応する種別がないため null */
	operationType: OperationType | null;
	/** 当てはめたマトリクスの行と列。保護判定を行わなかった場合、列は null */
	matrixRow: MatrixRow | null;
	protectionClass: ProtectionClass | null;
	/** 削除系の操作の判定詳細（認証画面の表示項目を含む） */
	deletion: DeletionImpactEvaluation | null;
	/** 移動の判定詳細 */
	move: MoveProtectionEvaluation | null;
};

/**
 * 操作を許可・認証要求・拒否のいずれにするかを判定する。
 * 入力は Zod で検証し、不正な場合は例外を投げずに拒否する（Fail Closed）。
 */
export function evaluateOperationControl(input: unknown): OperationControlEvaluation {
	const parsed = OperationControlInputSchema.safeParse(input);
	if (!parsed.success) {
		return {
			decision: 'DENY',
			reasonCode: 'INVALID_INPUT',
			errorCode: 'PROTECTION_UNKNOWN',
			operation: null,
			operationType: null,
			matrixRow: null,
			protectionClass: null,
			deletion: null,
			move: null,
		};
	}

	const data = parsed.data;
	switch (data.operation) {
		case 'VIEW':
		case 'EDIT':
		case 'CREATE_FILE':
		case 'RENAME':
			return unrestricted(data.operation, data.operation, 'UNRESTRICTED_OPERATION');
		case 'RESTORE_FROM_TRASH':
			return unrestricted(data.operation, 'RESTORE_FROM_TRASH', 'RESTORE_NOT_RESTRICTED');
		case 'TRASH':
		case 'PERMANENT_DELETE':
		case 'DELETE_SHARED_DRIVE':
			return fromDeletion(
				data.operation,
				evaluateDeletionImpact({ targets: data.targets, rules: data.rules }),
			);
		case 'EMPTY_TRASH':
			return evaluateEmptyTrash(data);
		case 'MOVE':
			return fromMove(evaluateMoveProtection(data));
	}
}

function unrestricted(
	operation: ControlledOperation,
	row: MatrixRow,
	reasonCode: OperationControlReasonCode,
): OperationControlEvaluation {
	// マトリクス上どの列でも許可のため、保護判定の結果に依存しない
	return {
		decision: decideByMatrix(row, 'UNKNOWN'),
		reasonCode,
		errorCode: null,
		operation,
		operationType: null,
		matrixRow: row,
		protectionClass: null,
		deletion: null,
		move: null,
	};
}

function evaluateEmptyTrash(
	data: Extract<OperationControlInput, { operation: 'EMPTY_TRASH' }>,
): OperationControlEvaluation {
	const { trash, accountId, rules } = data;
	const outsideAccount = trash?.items.some((item) => item.target.accountId !== accountId) ?? false;
	if (trash === null || !trash.complete || outsideAccount) {
		// 対象範囲を確定できない場合は拒否する（FR-008）
		return {
			decision: decideByMatrix('EMPTY_TRASH', 'UNKNOWN'),
			reasonCode: 'TRASH_SCOPE_UNDETERMINED',
			errorCode: 'RESOURCE_UNRESOLVED',
			operation: 'EMPTY_TRASH',
			operationType: 'EMPTY_TRASH',
			matrixRow: 'EMPTY_TRASH',
			protectionClass: 'UNKNOWN',
			deletion: null,
			move: null,
		};
	}
	if (trash.items.length === 0) {
		// 一覧を最後まで確認して空なら、削除される保護対象はない
		return {
			decision: decideByMatrix('EMPTY_TRASH', 'UNPROTECTED'),
			reasonCode: 'NOT_PROTECTED',
			errorCode: null,
			operation: 'EMPTY_TRASH',
			operationType: 'EMPTY_TRASH',
			matrixRow: 'EMPTY_TRASH',
			protectionClass: 'UNPROTECTED',
			deletion: null,
			move: null,
		};
	}
	return fromDeletion('EMPTY_TRASH', evaluateDeletionImpact({ targets: trash.items, rules }));
}

function fromDeletion(
	operation: 'TRASH' | 'PERMANENT_DELETE' | 'EMPTY_TRASH' | 'DELETE_SHARED_DRIVE',
	deletion: DeletionImpactEvaluation,
): OperationControlEvaluation {
	const protectionClass = classifyDeletionImpact(deletion);
	const matrixRow = toDeletionRow(operation, deletion);
	const decision = decideByMatrix(matrixRow, protectionClass);
	return {
		decision,
		reasonCode: toDeletionReasonCode(protectionClass, deletion),
		errorCode: decision === 'DENY' ? (deletion.errorCode ?? 'PROTECTION_UNKNOWN') : null,
		operation,
		operationType: operation,
		matrixRow,
		protectionClass,
		deletion,
		move: null,
	};
}

function toDeletionReasonCode(
	protectionClass: ProtectionClass,
	deletion: DeletionImpactEvaluation,
): OperationControlReasonCode {
	switch (protectionClass) {
		case 'UNKNOWN':
			return deletion.reasonCode === 'INVALID_INPUT' ? 'INVALID_INPUT' : 'PROTECTION_UNDETERMINED';
		case 'PROTECTED':
			return 'PROTECTED_TARGET_INCLUDED';
		case 'FOLDER_UNOBSERVABLE':
			return 'FOLDER_UNOBSERVABLE';
		case 'UNPROTECTED':
			return 'NOT_PROTECTED';
	}
}

/**
 * ゴミ箱への移動・完全削除で、対象がすべてフォルダで、いずれも対象そのものは保護されていない場合は
 * 「親フォルダ削除」（子孫の保護対象を間接的に削除しうる操作）の行に当てはめる。
 * 共有ドライブ削除・ゴミ箱を空にする操作は専用の行を使う。行の違いは結論に影響しない（同じ値の行）。
 */
function toDeletionRow(
	operation: 'TRASH' | 'PERMANENT_DELETE' | 'EMPTY_TRASH' | 'DELETE_SHARED_DRIVE',
	deletion: DeletionImpactEvaluation,
): MatrixRow {
	if (operation !== 'TRASH' && operation !== 'PERMANENT_DELETE') return operation;
	const parentFolderOnly =
		deletion.items.length > 0 &&
		deletion.items.every(
			(item) =>
				item.target.resourceType === 'folder' &&
				item.protection.status !== 'DIRECT' &&
				item.protection.status !== 'INHERITED',
		);
	return parentFolderOnly ? 'DELETE_PARENT_FOLDER' : operation;
}

function fromMove(move: MoveProtectionEvaluation): OperationControlEvaluation {
	const { row, protectionClass } = classifyMove(move);
	const decision = decideByMatrix(row, protectionClass);
	return {
		decision,
		reasonCode: toMoveReasonCode(move),
		errorCode: decision === 'DENY' ? (move.errorCode ?? 'PROTECTION_UNKNOWN') : null,
		operation: 'MOVE',
		operationType: 'MOVE',
		matrixRow: row,
		protectionClass,
		deletion: null,
		move,
	};
}

/**
 * 移動の判定結果をマトリクスの行と列に当てはめる。
 * 非保護の移動は、保護が弱まることはないため「保護が維持される移動」の行とする。
 * 判定不能の場合、維持か弱化かは確定できないが、どちらの行でも拒否になる。
 */
function classifyMove(move: MoveProtectionEvaluation): {
	row: MatrixRow;
	protectionClass: ProtectionClass;
} {
	switch (move.reasonCode) {
		case 'NOT_PROTECTED':
			return { row: 'MOVE_PROTECTION_MAINTAINED', protectionClass: 'UNPROTECTED' };
		case 'PROTECTION_MAINTAINED':
			return { row: 'MOVE_PROTECTION_MAINTAINED', protectionClass: 'PROTECTED' };
		case 'PROTECTION_WEAKENED':
			return { row: 'MOVE_PROTECTION_WEAKENED', protectionClass: 'PROTECTED' };
		default:
			return { row: 'MOVE_PROTECTION_WEAKENED', protectionClass: 'UNKNOWN' };
	}
}

function toMoveReasonCode(move: MoveProtectionEvaluation): OperationControlReasonCode {
	switch (move.reasonCode) {
		case 'NOT_PROTECTED':
		case 'PROTECTION_MAINTAINED':
		case 'PROTECTION_WEAKENED':
		case 'INVALID_INPUT':
			return move.reasonCode;
		default:
			return 'PROTECTION_UNDETERMINED';
	}
}
