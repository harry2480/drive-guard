import {
	collectBrowserEnvironment,
	parseChromiumMajorVersion,
} from '@/src/diagnostics/browser-environment';
import { describe, expect, it } from 'vitest';

const CHROME_UA =
	'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

describe('parseChromiumMajorVersion', () => {
	it('Chromium 系の User-Agent からメジャーバージョンを取り出す', () => {
		expect(parseChromiumMajorVersion(CHROME_UA)).toBe(131);
		expect(parseChromiumMajorVersion(`${CHROME_UA} Edg/131.0.0.0`)).toBe(131);
	});

	it('判別できない場合は null を返す', () => {
		expect(
			parseChromiumMajorVersion('Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Firefox/128.0'),
		).toBeNull();
		expect(parseChromiumMajorVersion(undefined)).toBeNull();
	});
});

describe('collectBrowserEnvironment', () => {
	it('必要な API の有無と WebAuthn の利用可否を集める', () => {
		const environment = collectBrowserEnvironment(
			{
				indexedDB: {},
				crypto: { randomUUID: () => '', getRandomValues: () => null, subtle: {} },
				navigator: { userAgent: CHROME_UA },
				PublicKeyCredential: class {},
			},
			true,
		);
		expect(environment).toEqual({
			features: {
				indexedDB: true,
				randomUUID: true,
				getRandomValues: true,
				subtleCrypto: true,
				storageLocal: true,
			},
			chromiumMajorVersion: 131,
			webAuthnSupported: true,
		});
	});

	it('API が欠けている環境では false にする', () => {
		const environment = collectBrowserEnvironment({}, false);
		expect(Object.values(environment.features).every((available) => !available)).toBe(true);
		expect(environment.chromiumMajorVersion).toBeNull();
		expect(environment.webAuthnSupported).toBe(false);
	});
});
