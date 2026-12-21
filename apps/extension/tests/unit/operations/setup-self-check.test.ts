import { describe, expect, it } from 'vitest';
import { checkProtectionFunction } from '@/src/operations/setup-self-check';
import { protectedResource } from '../helpers/storage-test-setup';

describe('checkProtectionFunction（初期セットアップの保護機能の動作確認）', () => {
	it('拡張機能が SETUP_REQUIRED で、登録した保護対象を直接保護と判定できれば成功する', () => {
		expect(
			checkProtectionFunction({
				extensionState: 'SETUP_REQUIRED',
				resources: [
					protectedResource(),
					protectedResource({
						id: '00000000-0000-4000-8000-000000002001',
						resourceId: 'file-1',
						resourceType: 'file',
						protectionMode: 'self',
					}),
				],
			}),
		).toEqual({ ok: true });
	});

	it.each(['INITIALIZING', 'DEGRADED', 'ERROR', 'ACTIVE'] as const)(
		'拡張機能の状態が %s の場合は失敗する',
		(extensionState) => {
			expect(
				checkProtectionFunction({ extensionState, resources: [protectedResource()] }),
			).toMatchObject({ ok: false, reason: 'EXTENSION_STATE_NOT_READY' });
		},
	);

	it('保護対象がない場合は失敗する', () => {
		expect(
			checkProtectionFunction({ extensionState: 'SETUP_REQUIRED', resources: [] }),
		).toMatchObject({ ok: false, reason: 'NO_PROTECTED_RESOURCE' });
	});

	it('保護対象として判定できない登録内容があれば失敗する', () => {
		// 同じリソース ID で種別が食い違う登録は判定不能（UNKNOWN）になる
		expect(
			checkProtectionFunction({
				extensionState: 'SETUP_REQUIRED',
				resources: [
					protectedResource(),
					protectedResource({
						id: '00000000-0000-4000-8000-000000002002',
						resourceType: 'file',
						protectionMode: 'self',
					}),
				],
			}),
		).toMatchObject({
			ok: false,
			reason: 'PROTECTION_NOT_APPLIED',
			errorCode: 'PROTECTION_UNKNOWN',
		});
	});
});
