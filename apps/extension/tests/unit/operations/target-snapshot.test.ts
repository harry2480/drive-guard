import { describe, expect, it } from 'vitest';
import type { ScreenContext } from '@/src/messaging/message-contract';
import {
	computeTargetSnapshotHash,
	serializeTargetSnapshot,
	type TargetSnapshotInput,
} from '@/src/operations/target-snapshot';

const screen: ScreenContext = {
	viewType: 'FOLDER',
	currentFolderId: 'folder-1',
	breadcrumbIds: ['root'],
	breadcrumbComplete: true,
};

const input = (overrides: Partial<TargetSnapshotInput> = {}): TargetSnapshotInput => ({
	operation: 'TRASH',
	accountId: 'account-1',
	targets: [
		{ resourceId: 'a', resourceType: 'file', name: 'A' },
		{ resourceId: 'b', resourceType: 'folder', name: 'B' },
	],
	screen,
	...overrides,
});

describe('target-snapshot', () => {
	it('選択の順序・重複・表示名に依存しない', async () => {
		const reordered = input({
			targets: [
				{ resourceId: 'b', resourceType: 'folder', name: '名前変更後' },
				{ resourceId: 'a', resourceType: 'file', name: 'A' },
				{ resourceId: 'a', resourceType: 'file', name: 'A' },
			],
		});
		expect(serializeTargetSnapshot(reordered)).toBe(serializeTargetSnapshot(input()));
		expect(await computeTargetSnapshotHash(reordered)).toBe(
			await computeTargetSnapshotHash(input()),
		);
	});

	it('対象・操作種別・アカウント・表示位置が変わると値が変わる', async () => {
		const base = await computeTargetSnapshotHash(input());
		expect(base).toMatch(/^[0-9a-f]{64}$/);
		const variants = [
			input({ targets: [{ resourceId: 'a', resourceType: 'file', name: 'A' }] }),
			input({ operation: 'PERMANENT_DELETE' }),
			input({ accountId: 'account-2' }),
			input({ screen: { ...screen, currentFolderId: 'folder-2' } }),
		];
		for (const variant of variants) {
			expect(await computeTargetSnapshotHash(variant)).not.toBe(base);
		}
	});
});
