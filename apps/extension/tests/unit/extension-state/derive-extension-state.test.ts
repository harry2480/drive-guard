import { describe, expect, it } from 'vitest';
import { deriveExtensionState } from '@/src/extension-state/derive-extension-state';
import { SETUP_STATUSES } from '@/src/schemas/local-settings';

const ready = { initialized: true, setupStatus: 'COMPLETED' as const, issues: [] };

describe('deriveExtensionState', () => {
	it('初期化が終わり、セットアップ完了で異常がなければ ACTIVE', () => {
		expect(deriveExtensionState(ready)).toBe('ACTIVE');
	});

	it('初期化が終わっていない間は INITIALIZING', () => {
		expect(deriveExtensionState({ ...ready, initialized: false })).toBe('INITIALIZING');
		expect(deriveExtensionState({ ...ready, setupStatus: null })).toBe('INITIALIZING');
	});

	it.each(SETUP_STATUSES.filter((status) => status !== 'COMPLETED'))(
		'セットアップ状態が %s なら ACTIVE にせず SETUP_REQUIRED（AC-082）',
		(setupStatus) => {
			expect(deriveExtensionState({ ...ready, setupStatus })).toBe('SETUP_REQUIRED');
		},
	);

	it('DEGRADED の異常があれば DEGRADED', () => {
		expect(deriveExtensionState({ ...ready, issues: [{ severity: 'DEGRADED' }] })).toBe('DEGRADED');
	});

	it('ERROR の異常は DEGRADED より優先する', () => {
		expect(
			deriveExtensionState({
				...ready,
				issues: [{ severity: 'DEGRADED' }, { severity: 'ERROR' }],
			}),
		).toBe('ERROR');
	});

	it('異常はセットアップ未完了・初期化中より優先して表示する', () => {
		expect(
			deriveExtensionState({
				initialized: true,
				setupStatus: 'NOT_STARTED',
				issues: [{ severity: 'DEGRADED' }],
			}),
		).toBe('DEGRADED');
		expect(
			deriveExtensionState({
				initialized: false,
				setupStatus: null,
				issues: [{ severity: 'ERROR' }],
			}),
		).toBe('ERROR');
	});
});
