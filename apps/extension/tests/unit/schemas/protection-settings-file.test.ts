import { describe, expect, it } from 'vitest';
import {
	MAX_PROTECTION_SETTINGS_ENTRIES,
	PROTECTION_SETTINGS_FILE_FORMAT,
	PROTECTION_SETTINGS_SCHEMA_VERSION,
	parseProtectionSettingsFile,
} from '@/src/schemas/protection-settings-file';

const entry = (overrides: Record<string, unknown> = {}) => ({
	accountId: 'account-1',
	resourceType: 'folder',
	resourceId: 'folder-1',
	protectionMode: 'recursive',
	displayName: 'テストフォルダ',
	...overrides,
});

const fileJson = (overrides: Record<string, unknown> = {}) =>
	JSON.stringify({
		format: PROTECTION_SETTINGS_FILE_FORMAT,
		schemaVersion: PROTECTION_SETTINGS_SCHEMA_VERSION,
		exportedAt: '2026-03-01T00:00:00.000Z',
		protectedResources: [entry()],
		...overrides,
	});

describe('parseProtectionSettingsFile', () => {
	it('正しいファイルを受け付ける', () => {
		const result = parseProtectionSettingsFile(fileJson());
		expect(result).toEqual({
			ok: true,
			file: expect.objectContaining({ protectedResources: [entry()] }),
		});
	});

	it('JSON として読めない場合は invalid_json で拒否する', () => {
		expect(parseProtectionSettingsFile('{not json')).toEqual({
			ok: false,
			reason: 'invalid_json',
			issuePaths: [],
		});
	});

	it.each([
		['形式の識別子が違う', JSON.stringify({ format: 'other', schemaVersion: 1 })],
		['配列', '[]'],
		['null', 'null'],
	])('保護設定のファイルでない場合は invalid_format で拒否する（%s）', (_, text) => {
		expect(parseProtectionSettingsFile(text)).toMatchObject({
			ok: false,
			reason: 'invalid_format',
		});
	});

	it.each([2, 0])('対応していないスキーマバージョン %s を拒否する', (schemaVersion) => {
		expect(parseProtectionSettingsFile(fileJson({ schemaVersion }))).toMatchObject({
			ok: false,
			reason: 'unsupported_version',
		});
	});

	it.each([
		['未定義の項目（秘密情報など）を含む', { passwordHash: 'x' }],
		['不正な日時', { exportedAt: '2026-03-01' }],
		['保護対象が配列でない', { protectedResources: {} }],
	])('ファイル全体の構造が不正なら拒否する（%s）', (_, overrides) => {
		expect(parseProtectionSettingsFile(fileJson(overrides))).toMatchObject({
			ok: false,
			reason: 'invalid_schema',
		});
	});

	it.each([
		['未定義の項目を含む', entry({ recoveryCodes: ['x'] })],
		['空のリソースID', entry({ resourceId: '' })],
		['不明な種別', entry({ resourceType: 'shortcut' })],
		['ファイルに recursive', entry({ resourceType: 'file', protectionMode: 'recursive' })],
		['共有ドライブに self', entry({ resourceType: 'drive', protectionMode: 'self' })],
	])('保護対象が1件でも不正ならファイル全体を拒否する（%s）', (_, invalid) => {
		const result = parseProtectionSettingsFile(
			fileJson({ protectedResources: [entry({ resourceId: 'folder-0' }), invalid] }),
		);
		expect(result).toMatchObject({ ok: false, reason: 'invalid_schema' });
		if (!result.ok) {
			expect(result.issuePaths.every((path) => path.startsWith('protectedResources.1'))).toBe(true);
		}
	});

	it('同じ保護対象が重複している場合は拒否する', () => {
		expect(
			parseProtectionSettingsFile(fileJson({ protectedResources: [entry(), entry()] })),
		).toMatchObject({ ok: false, reason: 'invalid_schema' });
	});

	it('不正な項目と重複が同時にあっても例外を投げずに拒否する', () => {
		expect(
			parseProtectionSettingsFile(
				fileJson({ protectedResources: [entry(), entry(), entry({ accountId: '' })] }),
			),
		).toMatchObject({ ok: false, reason: 'invalid_schema' });
	});

	it('上限を超える件数を拒否する', () => {
		const protectedResources = Array.from({ length: MAX_PROTECTION_SETTINGS_ENTRIES + 1 }, (_, i) =>
			entry({ resourceId: `folder-${i}` }),
		);
		expect(parseProtectionSettingsFile(fileJson({ protectedResources }))).toMatchObject({
			ok: false,
			reason: 'invalid_schema',
		});
	});
});
