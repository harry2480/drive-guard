import {
	allowedProtectionModes,
	detectProtectionIssues,
	EMPTY_PROTECTED_RESOURCE_FILTER,
	filterProtectedResources,
	resourceLabel,
} from '@/src/components/protected-resource-view-model';
import type { GoogleAccount } from '@/src/schemas/google-account';
import { describe, expect, it } from 'vitest';
import { protectedResource, uuid } from '../helpers/storage-test-setup';

const account = (id: string, email: string): GoogleAccount => ({
	id,
	email,
	displayName: null,
	firstSeenAt: '2026-01-01T00:00:00.000Z',
	lastVerifiedAt: null,
	identificationStatus: 'identified',
});

const accounts = [
	account('account-1', 'alice@example.com'),
	account('account-2', 'bob@example.com'),
];

const resources = [
	protectedResource({ id: uuid(1), displayName: '経理', resourceId: 'folder-a' }),
	protectedResource({
		id: uuid(2),
		displayName: '契約書.pdf',
		resourceId: 'file-b',
		resourceType: 'file',
		protectionMode: 'self',
		accountId: 'account-2',
	}),
	protectedResource({
		id: uuid(3),
		displayName: '',
		resourceId: 'drive-c',
		resourceType: 'drive',
		protectionMode: 'recursive',
	}),
];

const names = (filter = EMPTY_PROTECTED_RESOURCE_FILTER) =>
	filterProtectedResources(resources, accounts, filter).map(resourceLabel);

describe('filterProtectedResources', () => {
	it('条件がなければすべてを名前順に返す', () => {
		expect(names()).toEqual(['drive-c', '契約書.pdf', '経理']);
	});

	it('種別・アカウント・保護方式で絞り込む', () => {
		expect(names({ ...EMPTY_PROTECTED_RESOURCE_FILTER, resourceType: 'file' })).toEqual([
			'契約書.pdf',
		]);
		expect(names({ ...EMPTY_PROTECTED_RESOURCE_FILTER, accountId: 'account-1' })).toEqual([
			'drive-c',
			'経理',
		]);
		expect(names({ ...EMPTY_PROTECTED_RESOURCE_FILTER, protectionMode: 'self' })).toEqual([
			'契約書.pdf',
		]);
	});

	it('表示名・リソースID・メールアドレスを大文字小文字を区別せずに部分一致で検索する', () => {
		expect(names({ ...EMPTY_PROTECTED_RESOURCE_FILTER, keyword: '契約' })).toEqual(['契約書.pdf']);
		expect(names({ ...EMPTY_PROTECTED_RESOURCE_FILTER, keyword: 'FOLDER-A' })).toEqual(['経理']);
		expect(names({ ...EMPTY_PROTECTED_RESOURCE_FILTER, keyword: ' bob@ ' })).toEqual([
			'契約書.pdf',
		]);
	});
});

describe('allowedProtectionModes', () => {
	it('ファイルは単体、共有ドライブは階層だけ、フォルダは両方を指定できる', () => {
		expect(allowedProtectionModes('file')).toEqual(['self']);
		expect(allowedProtectionModes('drive')).toEqual(['recursive']);
		expect(allowedProtectionModes('folder')).toEqual(['recursive', 'self']);
	});
});

describe('detectProtectionIssues', () => {
	it('確認済みで祖先がすべて記録されていれば問題はない', () => {
		expect(
			detectProtectionIssues(
				protectedResource({
					ancestorsComplete: true,
					ancestorsRecordedAt: '2026-01-01T00:00:00.000Z',
				}),
			),
		).toEqual([]);
	});

	it('未確認で祖先未記録の対象を検出する', () => {
		expect(
			detectProtectionIssues(
				protectedResource({ verificationStatus: 'unknown', ancestorsRecordedAt: null }),
			),
		).toEqual(['UNVERIFIED', 'ANCESTORS_NOT_RECORDED']);
	});

	it('確認できない対象と祖先が不完全な対象を検出する', () => {
		expect(
			detectProtectionIssues(
				protectedResource({
					verificationStatus: 'unavailable',
					ancestorsComplete: false,
					ancestorsRecordedAt: '2026-01-01T00:00:00.000Z',
				}),
			),
		).toEqual(['UNAVAILABLE', 'ANCESTORS_INCOMPLETE']);
	});
});
