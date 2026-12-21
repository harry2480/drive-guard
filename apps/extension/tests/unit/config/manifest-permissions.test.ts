import {
	CONTENT_SCRIPT_MATCHES,
	EXTENSION_PAGES_CSP,
	HOST_PERMISSIONS,
	PERMISSIONS,
} from '@/src/config/manifest-permissions';
import { describe, expect, it } from 'vitest';

describe('manifest の権限定義', () => {
	it('permissions は storage と alarms の範囲内で identity を含まない', () => {
		expect([...PERMISSIONS].sort()).toEqual(['alarms', 'storage']);
		expect(PERMISSIONS).not.toContain('identity');
	});

	it('host_permissions と content script の対象は Google Drive のみ', () => {
		expect(HOST_PERMISSIONS).toEqual(['https://drive.google.com/*']);
		expect(CONTENT_SCRIPT_MATCHES).toEqual(['https://drive.google.com/*']);
	});

	it('拡張機能ページのCSPは外部スクリプトと eval を許可しない', () => {
		expect(EXTENSION_PAGES_CSP).toBe("script-src 'self'; object-src 'self'");
		expect(EXTENSION_PAGES_CSP).not.toMatch(/unsafe-eval|https?:/);
	});
});
