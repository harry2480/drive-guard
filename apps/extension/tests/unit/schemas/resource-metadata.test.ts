import { ResourceMetadataSchema, type ResourceMetadata } from '@/src/schemas/resource-metadata';
import { describe, expect, it } from 'vitest';
import { T0 } from './fixtures';

const valid: ResourceMetadata = {
	accountId: 'account-1',
	resourceId: 'file-1',
	name: '報告書.pdf',
	mimeType: 'application/pdf',
	parentIds: ['folder-1'],
	driveId: null,
	trashed: false,
	observedAt: T0,
};

describe('ResourceMetadataSchema', () => {
	it('正しいメタデータを受け付ける', () => {
		expect(ResourceMetadataSchema.parse(valid)).toEqual(valid);
		expect(ResourceMetadataSchema.safeParse({ ...valid, driveId: 'drive-1' }).success).toBe(true);
	});

	it('trashed が真偽値でない、parentIds が配列でない場合は拒否する', () => {
		expect(ResourceMetadataSchema.safeParse({ ...valid, trashed: 'false' }).success).toBe(false);
		expect(ResourceMetadataSchema.safeParse({ ...valid, parentIds: 'folder-1' }).success).toBe(
			false,
		);
	});
});
