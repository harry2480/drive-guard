import type { OperationTarget, ScreenContext } from '@/src/messaging/message-contract';
import type { OperationType } from '@/src/schemas/enums';

/**
 * 操作対象のスナップショットのハッシュ（要件 FR-013・FR-014 の targetSnapshotHash）。
 *
 * 認証許可の発行時と消費時に同じ値になることを確かめ、対象リソース・選択集合・表示中の位置が
 * 変わっていないことを検証する。選択の順序と重複には依存しない。
 * 表示名は利用者が変更できる表示用の値のため含めない。
 */
export type TargetSnapshotInput = {
	readonly operation: OperationType;
	readonly accountId: string;
	readonly targets: readonly OperationTarget[];
	readonly screen: ScreenContext;
};

/** ハッシュ対象の正規化した文字列。キーの順序を固定し、対象は resourceId 順に並べる */
export const serializeTargetSnapshot = (input: TargetSnapshotInput): string => {
	const targets = [
		...new Map(
			input.targets.map((target): [string, [string, string]] => [
				`${target.resourceType}:${target.resourceId}`,
				[target.resourceId, target.resourceType],
			]),
		).values(),
	].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
	return JSON.stringify([
		input.operation,
		input.accountId,
		targets,
		[
			input.screen.viewType,
			input.screen.currentFolderId,
			input.screen.breadcrumbIds,
			input.screen.breadcrumbComplete,
		],
	]);
};

/** SHA-256 の16進文字列を返す */
export const computeTargetSnapshotHash = async (input: TargetSnapshotInput): Promise<string> => {
	const digest = await crypto.subtle.digest(
		'SHA-256',
		new TextEncoder().encode(serializeTargetSnapshot(input)),
	);
	return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
};
