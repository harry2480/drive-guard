import type { DeletionTargetInput } from '@/src/protection/evaluate-deletion-impact';
import type { MoveLocation } from '@/src/protection/evaluate-move-protection';
import {
	decideByMatrix,
	evaluateOperationControl,
	MATRIX_ROWS,
	OPERATION_CONTROL_MATRIX,
	PROTECTION_CLASSES,
	type MatrixRow,
	type OperationControlDecision,
	type ProtectionClass,
} from '@/src/protection/evaluate-operation-control';
import type { AncestorChain, ProtectionTarget } from '@/src/protection/evaluate-protection';
import type { ProtectedResource } from '@/src/schemas/protected-resource';
import { describe, expect, it } from 'vitest';

const T0 = '2026-01-01T00:00:00.000Z';
const ACCOUNT = 'account-1';

let uuidCounter = 0;
function nextUuid(): string {
	uuidCounter += 1;
	return `00000000-0000-4000-8000-${uuidCounter.toString().padStart(12, '0')}`;
}

function rule(
	overrides: Partial<ProtectedResource> & Pick<ProtectedResource, 'resourceId'>,
): ProtectedResource {
	return {
		id: nextUuid(),
		accountId: ACCOUNT,
		resourceType: 'file',
		protectionMode: 'self',
		displayName: 'テスト用リソース',
		createdAt: T0,
		updatedAt: T0,
		lastVerifiedAt: null,
		verificationStatus: 'verified',
		ancestorIds: [],
		ancestorsComplete: true,
		ancestorsRecordedAt: T0,
		...overrides,
	};
}

function chain(ancestorIds: string[], overrides: Partial<AncestorChain> = {}): AncestorChain {
	return { ancestorIds, complete: true, source: 'screen', recordedAt: null, ...overrides };
}

/** 記録済みの祖先チェーン（ゴミ箱の画面ではパンくずが出ないため、記録を使う） */
function recorded(ancestorIds: string[]): AncestorChain {
	return chain(ancestorIds, { source: 'record', recordedAt: T0 });
}

function item(
	target: Partial<ProtectionTarget> & Pick<ProtectionTarget, 'resourceId'>,
	ancestors: AncestorChain | null = chain(['root']),
): DeletionTargetInput {
	return { target: { accountId: ACCOUNT, resourceType: 'file', ...target }, ancestors };
}

function myDrive(ancestorIds: string[] | null): MoveLocation {
	return {
		ancestors: ancestorIds === null ? null : chain(ancestorIds),
		drive: { kind: 'my_drive' },
	};
}

/**
 * マイドライブ:
 *   root > protected-folder（再帰保護） > inherited-file
 *   root > protected-file（個別保護）
 *   root > parent > child-protected（個別保護）
 *   root > plain-file / plain-folder（非保護）
 * 共有ドライブ:
 *   drive-1 > drive-protected-file（個別保護）
 *   drive-2（非保護、保護対象なし）
 */
const PROTECTED_FOLDER = rule({
	resourceId: 'protected-folder',
	resourceType: 'folder',
	protectionMode: 'recursive',
	ancestorIds: ['root'],
});
const PROTECTED_FILE = rule({ resourceId: 'protected-file', ancestorIds: ['root'] });
const CHILD_PROTECTED = rule({ resourceId: 'child-protected', ancestorIds: ['parent', 'root'] });
const DRIVE_PROTECTED_FILE = rule({ resourceId: 'drive-protected-file', ancestorIds: ['drive-1'] });
const RULES = [PROTECTED_FOLDER, PROTECTED_FILE, CHILD_PROTECTED, DRIVE_PROTECTED_FILE];

const UNPROTECTED_ITEM = item({ resourceId: 'plain-file' });
const PROTECTED_ITEM = item({ resourceId: 'protected-file' });
const UNKNOWN_ITEM = item({ resourceId: 'search-result-file' }, null);
/** 所属フォルダを読み取れない画面（検索結果等）からの操作対象（要件 10.4） */
function folderless(
	target: Partial<ProtectionTarget> & Pick<ProtectionTarget, 'resourceId'>,
): DeletionTargetInput {
	return { ...item(target, null), folderUnobservable: true };
}
const FOLDERLESS_ITEM = folderless({ resourceId: 'search-result-file' });

type Case = { row: MatrixRow; column: ProtectionClass; input: unknown };

/** マトリクスの全セルに対応する、実際の操作入力 */
const CASES: Case[] = [
	...(['VIEW', 'EDIT', 'CREATE_FILE', 'RENAME', 'RESTORE_FROM_TRASH'] as const).flatMap((row) =>
		PROTECTION_CLASSES.map((column) => ({ row, column, input: { operation: row } })),
	),
	...(['TRASH', 'PERMANENT_DELETE'] as const).flatMap((operation) => [
		{
			row: operation,
			column: 'UNPROTECTED' as const,
			input: { operation, targets: [UNPROTECTED_ITEM], rules: RULES },
		},
		{
			row: operation,
			column: 'PROTECTED' as const,
			input: { operation, targets: [PROTECTED_ITEM], rules: RULES },
		},
		{
			row: operation,
			column: 'FOLDER_UNOBSERVABLE' as const,
			input: { operation, targets: [FOLDERLESS_ITEM], rules: RULES },
		},
		{
			row: operation,
			column: 'UNKNOWN' as const,
			input: { operation, targets: [UNKNOWN_ITEM], rules: RULES },
		},
	]),
	{
		row: 'EMPTY_TRASH',
		column: 'UNPROTECTED',
		input: {
			operation: 'EMPTY_TRASH',
			accountId: ACCOUNT,
			trash: { items: [item({ resourceId: 'plain-file' }, recorded(['root']))], complete: true },
			rules: RULES,
		},
	},
	{
		row: 'EMPTY_TRASH',
		column: 'PROTECTED',
		input: {
			operation: 'EMPTY_TRASH',
			accountId: ACCOUNT,
			trash: { items: [item({ resourceId: 'protected-file' }, null)], complete: true },
			rules: RULES,
		},
	},
	{
		row: 'EMPTY_TRASH',
		column: 'UNKNOWN',
		input: { operation: 'EMPTY_TRASH', accountId: ACCOUNT, trash: null, rules: RULES },
	},
	{
		row: 'DELETE_PARENT_FOLDER',
		column: 'UNPROTECTED',
		input: {
			operation: 'TRASH',
			targets: [item({ resourceId: 'plain-folder', resourceType: 'folder' })],
			rules: RULES,
		},
	},
	{
		row: 'DELETE_PARENT_FOLDER',
		column: 'PROTECTED',
		input: {
			operation: 'TRASH',
			targets: [item({ resourceId: 'parent', resourceType: 'folder' })],
			rules: RULES,
		},
	},
	{
		row: 'DELETE_PARENT_FOLDER',
		column: 'FOLDER_UNOBSERVABLE',
		input: {
			operation: 'TRASH',
			targets: [folderless({ resourceId: 'plain-folder', resourceType: 'folder' })],
			rules: RULES,
		},
	},
	{
		row: 'DELETE_PARENT_FOLDER',
		column: 'UNKNOWN',
		input: {
			operation: 'TRASH',
			targets: [item({ resourceId: 'parent', resourceType: 'folder' }, null)],
			rules: RULES,
		},
	},
	{
		row: 'DELETE_SHARED_DRIVE',
		column: 'UNPROTECTED',
		input: {
			operation: 'DELETE_SHARED_DRIVE',
			targets: [item({ resourceId: 'drive-2', resourceType: 'drive' }, chain([]))],
			rules: RULES,
		},
	},
	{
		row: 'DELETE_SHARED_DRIVE',
		column: 'PROTECTED',
		input: {
			operation: 'DELETE_SHARED_DRIVE',
			targets: [item({ resourceId: 'drive-1', resourceType: 'drive' }, chain([]))],
			rules: RULES,
		},
	},
	{
		row: 'DELETE_SHARED_DRIVE',
		column: 'FOLDER_UNOBSERVABLE',
		input: {
			operation: 'DELETE_SHARED_DRIVE',
			targets: [folderless({ resourceId: 'drive-2', resourceType: 'drive' })],
			rules: RULES,
		},
	},
	{
		row: 'DELETE_SHARED_DRIVE',
		column: 'UNKNOWN',
		input: {
			operation: 'DELETE_SHARED_DRIVE',
			targets: [item({ resourceId: 'drive-2', resourceType: 'drive' }, null)],
			rules: RULES,
		},
	},
	{
		row: 'MOVE_PROTECTION_MAINTAINED',
		column: 'UNPROTECTED',
		input: {
			operation: 'MOVE',
			target: { accountId: ACCOUNT, resourceId: 'plain-file', resourceType: 'file' },
			source: myDrive(['root']),
			destination: myDrive(['plain-folder', 'root']),
			rules: RULES,
		},
	},
	{
		row: 'MOVE_PROTECTION_MAINTAINED',
		column: 'PROTECTED',
		input: {
			operation: 'MOVE',
			target: { accountId: ACCOUNT, resourceId: 'protected-file', resourceType: 'file' },
			source: myDrive(['root']),
			destination: myDrive(['plain-folder', 'root']),
			rules: RULES,
		},
	},
	{
		row: 'MOVE_PROTECTION_WEAKENED',
		column: 'PROTECTED',
		input: {
			operation: 'MOVE',
			target: { accountId: ACCOUNT, resourceId: 'inherited-file', resourceType: 'file' },
			source: myDrive(['protected-folder', 'root']),
			destination: myDrive(['plain-folder', 'root']),
			rules: RULES,
		},
	},
	{
		row: 'MOVE_PROTECTION_WEAKENED',
		column: 'UNKNOWN',
		input: {
			operation: 'MOVE',
			target: { accountId: ACCOUNT, resourceId: 'plain-file', resourceType: 'file' },
			source: myDrive(null),
			destination: myDrive(['plain-folder', 'root']),
			rules: RULES,
		},
	},
];

describe('OPERATION_CONTROL_MATRIX', () => {
	const expected: Record<MatrixRow, Record<ProtectionClass, OperationControlDecision>> = {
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
	};

	const cells = MATRIX_ROWS.flatMap((row) =>
		PROTECTION_CLASSES.map((column) => ({ row, column, decision: expected[row][column] })),
	);

	it.each(cells)('要件 7.2 の $row × $column は $decision', ({ row, column, decision }) => {
		expect(decideByMatrix(row, column)).toBe(decision);
	});

	it('マトリクスは要件 7.2 の 12 行 × 4 列だけを持つ', () => {
		expect(Object.keys(OPERATION_CONTROL_MATRIX)).toEqual([...MATRIX_ROWS]);
		expect(cells).toHaveLength(48);
	});
});

describe('evaluateOperationControl', () => {
	describe('マトリクス全セルを実際の操作入力で確認する', () => {
		it('全セルに対応するケースがある', () => {
			const covered = new Set(CASES.map(({ row, column }) => `${row}:${column}`));
			const missing = MATRIX_ROWS.flatMap((row) =>
				PROTECTION_CLASSES.map((column) => `${row}:${column}`),
			).filter((key) => !covered.has(key));
			// 次のセルは実入力では生じない（セルの値は decideByMatrix のテストで確認する）
			// - 判定不能な移動は維持か弱化かを確定できないため、弱化の行に当てはめる（どちらの行でも拒否）
			// - 非保護の移動は保護が弱まりようがないため、維持の行に当てはめる（どちらの行でも許可）
			// - 所属フォルダ不明は画面上の削除だけに生じ、ゴミ箱を空にする操作・移動には生じない（拒否）
			expect(missing).toEqual([
				'EMPTY_TRASH:FOLDER_UNOBSERVABLE',
				'MOVE_PROTECTION_MAINTAINED:FOLDER_UNOBSERVABLE',
				'MOVE_PROTECTION_MAINTAINED:UNKNOWN',
				'MOVE_PROTECTION_WEAKENED:UNPROTECTED',
				'MOVE_PROTECTION_WEAKENED:FOLDER_UNOBSERVABLE',
			]);
		});

		it.each(CASES)('$row × $column', ({ row, column, input }) => {
			const result = evaluateOperationControl(input);
			expect(result.matrixRow).toBe(row);
			expect(result.decision).toBe(OPERATION_CONTROL_MATRIX[row][column]);
			const evaluated = result.deletion !== null || result.move !== null;
			if (evaluated) expect(result.protectionClass).toBe(column);
			if (result.decision === 'DENY') expect(result.errorCode).not.toBeNull();
			else expect(result.errorCode).toBeNull();
		});
	});

	describe('制限しない操作（AC-016・AC-017）', () => {
		it.each(['VIEW', 'EDIT', 'CREATE_FILE', 'RENAME'] as const)(
			'%s は保護判定をせずに許可する',
			(operation) => {
				expect(evaluateOperationControl({ operation })).toEqual({
					decision: 'ALLOW',
					reasonCode: 'UNRESTRICTED_OPERATION',
					errorCode: null,
					operation,
					operationType: null,
					matrixRow: operation,
					protectionClass: null,
					deletion: null,
					move: null,
				});
			},
		);

		it('ゴミ箱からの復元は保護対象でも判定不能でも許可する', () => {
			const result = evaluateOperationControl({ operation: 'RESTORE_FROM_TRASH' });
			expect(result.decision).toBe('ALLOW');
			expect(result.reasonCode).toBe('RESTORE_NOT_RESTRICTED');
		});
	});

	describe('完全削除（AC-007）', () => {
		it('保護対象の完全削除は認証を要求する', () => {
			const result = evaluateOperationControl({
				operation: 'PERMANENT_DELETE',
				targets: [item({ resourceId: 'protected-file' }, null)],
				rules: RULES,
			});
			expect(result.decision).toBe('REQUIRE_AUTH');
			expect(result.reasonCode).toBe('PROTECTED_TARGET_INCLUDED');
			expect(result.operationType).toBe('PERMANENT_DELETE');
			expect(result.deletion?.protectedCount).toBe(1);
		});

		it('保護対象と判定不能が混在する場合は拒否する', () => {
			const result = evaluateOperationControl({
				operation: 'PERMANENT_DELETE',
				targets: [PROTECTED_ITEM, UNKNOWN_ITEM],
				rules: RULES,
			});
			expect(result.decision).toBe('DENY');
			expect(result.reasonCode).toBe('PROTECTION_UNDETERMINED');
			expect(result.errorCode).toBe('PROTECTION_UNKNOWN');
		});

		it('対象そのものが保護されていれば、子孫にも保護対象があっても完全削除の行に当てはめる', () => {
			const result = evaluateOperationControl({
				operation: 'PERMANENT_DELETE',
				targets: [item({ resourceId: 'protected-folder', resourceType: 'folder' })],
				rules: [...RULES, rule({ resourceId: 'deep', ancestorIds: ['protected-folder', 'root'] })],
			});
			expect(result.matrixRow).toBe('PERMANENT_DELETE');
			expect(result.decision).toBe('REQUIRE_AUTH');
		});
	});

	describe('ゴミ箱を空にする（AC-008、FR-008）', () => {
		function emptyTrash(trash: unknown, rules: ProtectedResource[] = RULES): unknown {
			return { operation: 'EMPTY_TRASH', accountId: ACCOUNT, trash, rules };
		}

		it('ゴミ箱に保護対象を含む場合は認証を要求する', () => {
			const result = evaluateOperationControl(
				emptyTrash({
					items: [item({ resourceId: 'plain-file' }, recorded(['root'])), PROTECTED_ITEM],
					complete: true,
				}),
			);
			expect(result.decision).toBe('REQUIRE_AUTH');
			expect(result.deletion?.totalCount).toBe(2);
			expect(result.deletion?.protectedCount).toBe(1);
		});

		it('ゴミ箱内のフォルダの子孫に保護対象がある場合も認証を要求する', () => {
			const result = evaluateOperationControl(
				emptyTrash({
					items: [item({ resourceId: 'parent', resourceType: 'folder' }, recorded(['root']))],
					complete: true,
				}),
			);
			expect(result.decision).toBe('REQUIRE_AUTH');
			expect(result.matrixRow).toBe('EMPTY_TRASH');
			expect(result.deletion?.affectedProtectedResources.map((r) => r.resourceId)).toEqual([
				'child-protected',
			]);
		});

		it('一覧を最後まで確認して空なら許可する', () => {
			const result = evaluateOperationControl(emptyTrash({ items: [], complete: true }));
			expect(result.decision).toBe('ALLOW');
			expect(result.protectionClass).toBe('UNPROTECTED');
		});

		it('ゴミ箱の一覧を取得できない場合は範囲を確定できないため拒否する', () => {
			const result = evaluateOperationControl(emptyTrash(null));
			expect(result).toMatchObject({
				decision: 'DENY',
				reasonCode: 'TRASH_SCOPE_UNDETERMINED',
				errorCode: 'RESOURCE_UNRESOLVED',
				protectionClass: 'UNKNOWN',
			});
		});

		it('一覧を最後まで読み込めていない場合は、見えている範囲が非保護でも拒否する', () => {
			const result = evaluateOperationControl(
				emptyTrash({
					items: [item({ resourceId: 'plain-file' }, recorded(['root']))],
					complete: false,
				}),
			);
			expect(result.decision).toBe('DENY');
			expect(result.reasonCode).toBe('TRASH_SCOPE_UNDETERMINED');
		});

		it('別アカウントの項目が混在する場合は範囲を確定できないため拒否する', () => {
			const result = evaluateOperationControl(
				emptyTrash({
					items: [item({ resourceId: 'plain-file', accountId: 'account-2' }, recorded(['root']))],
					complete: true,
				}),
			);
			expect(result.decision).toBe('DENY');
			expect(result.reasonCode).toBe('TRASH_SCOPE_UNDETERMINED');
		});

		it('祖先チェーンの記録がなく個別保護でもない項目があれば拒否する（Fail Closed）', () => {
			const result = evaluateOperationControl(
				emptyTrash({ items: [item({ resourceId: 'plain-file' }, null)], complete: true }),
			);
			expect(result.decision).toBe('DENY');
			expect(result.reasonCode).toBe('PROTECTION_UNDETERMINED');
		});
	});

	describe('ゴミ箱に移動された保護対象の保護ルールを維持する（FR-008）', () => {
		it('個別保護はゴミ箱内でもリソース ID で照合され、完全削除に認証を要求する', () => {
			const result = evaluateOperationControl({
				operation: 'PERMANENT_DELETE',
				targets: [item({ resourceId: 'protected-file' }, null)],
				rules: RULES,
			});
			expect(result.decision).toBe('REQUIRE_AUTH');
			expect(result.deletion?.items[0]?.protection.status).toBe('DIRECT');
		});

		it('保護階層から個別にゴミ箱へ移動されたファイルは、記録済みの祖先チェーンで継承保護を維持する', () => {
			const result = evaluateOperationControl({
				operation: 'PERMANENT_DELETE',
				targets: [item({ resourceId: 'inherited-file' }, recorded(['protected-folder', 'root']))],
				rules: RULES,
			});
			expect(result.decision).toBe('REQUIRE_AUTH');
			expect(result.deletion?.items[0]?.protection.status).toBe('INHERITED');
		});

		it('ゴミ箱に移動された保護フォルダ内の保護対象は、ゴミ箱を空にする操作でも認証を要求する', () => {
			const result = evaluateOperationControl({
				operation: 'EMPTY_TRASH',
				accountId: ACCOUNT,
				trash: {
					items: [item({ resourceId: 'protected-folder', resourceType: 'folder' }, null)],
					complete: true,
				},
				rules: RULES,
			});
			expect(result.decision).toBe('REQUIRE_AUTH');
		});

		it('ゴミ箱からの復元は保護対象でも制限しない', () => {
			expect(evaluateOperationControl({ operation: 'RESTORE_FROM_TRASH' }).decision).toBe('ALLOW');
		});
	});

	describe('親フォルダ削除・共有ドライブ削除', () => {
		it('保護対象を含む親フォルダのゴミ箱への移動は親フォルダ削除として認証を要求する', () => {
			const result = evaluateOperationControl({
				operation: 'TRASH',
				targets: [item({ resourceId: 'parent', resourceType: 'folder' })],
				rules: RULES,
			});
			expect(result.matrixRow).toBe('DELETE_PARENT_FOLDER');
			expect(result.operationType).toBe('TRASH');
			expect(result.decision).toBe('REQUIRE_AUTH');
		});

		it('共有ドライブ以外を共有ドライブ削除の対象にした入力は拒否する', () => {
			const result = evaluateOperationControl({
				operation: 'DELETE_SHARED_DRIVE',
				targets: [item({ resourceId: 'plain-folder', resourceType: 'folder' })],
				rules: RULES,
			});
			expect(result.decision).toBe('DENY');
			expect(result.reasonCode).toBe('INVALID_INPUT');
		});
	});

	describe('移動', () => {
		it('保護が弱まる移動は認証を要求する', () => {
			const result = evaluateOperationControl(
				CASES.find((c) => c.row === 'MOVE_PROTECTION_WEAKENED' && c.column === 'PROTECTED')?.input,
			);
			expect(result).toMatchObject({
				decision: 'REQUIRE_AUTH',
				reasonCode: 'PROTECTION_WEAKENED',
				operationType: 'MOVE',
			});
			expect(result.move?.reasonCode).toBe('PROTECTION_WEAKENED');
		});

		it('判定不能な移動は拒否する', () => {
			const result = evaluateOperationControl(
				CASES.find((c) => c.row === 'MOVE_PROTECTION_WEAKENED' && c.column === 'UNKNOWN')?.input,
			);
			expect(result.decision).toBe('DENY');
			expect(result.reasonCode).toBe('PROTECTION_UNDETERMINED');
			expect(result.errorCode).not.toBeNull();
		});

		it('移動判定で入力が不正な場合は拒否する', () => {
			const result = evaluateOperationControl({
				operation: 'MOVE',
				target: { accountId: ACCOUNT, resourceId: 'drive-1', resourceType: 'drive' },
				source: myDrive(['root']),
				destination: myDrive(['root']),
				rules: RULES,
			});
			expect(result.decision).toBe('DENY');
			expect(result.reasonCode).toBe('INVALID_INPUT');
		});
	});

	describe('所属フォルダを読み取れない画面からの削除（要件 10.4）', () => {
		it('継承しうる保護があれば、拒否ではなく認証を要求する', () => {
			const result = evaluateOperationControl({
				operation: 'TRASH',
				targets: [FOLDERLESS_ITEM],
				rules: RULES,
			});
			expect(result).toMatchObject({
				decision: 'REQUIRE_AUTH',
				reasonCode: 'FOLDER_UNOBSERVABLE',
				errorCode: null,
				protectionClass: 'FOLDER_UNOBSERVABLE',
			});
			expect(result.deletion).toMatchObject({
				protectedCount: 0,
				possiblyProtectedCount: 1,
				unknownCount: 0,
			});
		});

		it('継承しうる保護（再帰保護）がなければ通常どおり非保護として許可する', () => {
			const result = evaluateOperationControl({
				operation: 'TRASH',
				targets: [FOLDERLESS_ITEM],
				rules: [PROTECTED_FILE, CHILD_PROTECTED],
			});
			expect(result).toMatchObject({
				decision: 'ALLOW',
				reasonCode: 'NOT_PROTECTED',
				protectionClass: 'UNPROTECTED',
			});
		});

		it('対象そのものが保護対象なら保護対象として認証を要求する', () => {
			const result = evaluateOperationControl({
				operation: 'PERMANENT_DELETE',
				targets: [folderless({ resourceId: 'protected-file' })],
				rules: RULES,
			});
			expect(result).toMatchObject({
				decision: 'REQUIRE_AUTH',
				reasonCode: 'PROTECTED_TARGET_INCLUDED',
				protectionClass: 'PROTECTED',
			});
		});

		it('判定不能な対象と混在する場合は拒否する', () => {
			const result = evaluateOperationControl({
				operation: 'TRASH',
				targets: [FOLDERLESS_ITEM, item({ resourceId: 'other-unknown' }, null)],
				rules: RULES,
			});
			expect(result.decision).toBe('DENY');
			expect(result.reasonCode).toBe('PROTECTION_UNDETERMINED');
		});
	});

	describe('不正な入力（Fail Closed）', () => {
		it.each([
			['null', null],
			['操作種別がない', {}],
			['マトリクス外の操作種別', { operation: 'TRANSFER_OWNERSHIP' }],
			['削除対象が空', { operation: 'TRASH', targets: [], rules: [] }],
			['保護ルールが欠けている', { operation: 'TRASH', targets: [UNPROTECTED_ITEM] }],
			[
				'ゴミ箱を空にする操作のアカウントがない',
				{ operation: 'EMPTY_TRASH', trash: null, rules: [] },
			],
		])('%s の場合は拒否する', (_, input) => {
			const result = evaluateOperationControl(input);
			expect(result.decision).toBe('DENY');
			expect(result.reasonCode).toBe('INVALID_INPUT');
			expect(result.errorCode).toBe('PROTECTION_UNKNOWN');
		});

		it('重複した削除対象は対象集合を確定できないため拒否する', () => {
			const result = evaluateOperationControl({
				operation: 'TRASH',
				targets: [UNPROTECTED_ITEM, UNPROTECTED_ITEM],
				rules: RULES,
			});
			expect(result.decision).toBe('DENY');
			expect(result.reasonCode).toBe('INVALID_INPUT');
		});
	});
});
