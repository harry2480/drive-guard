/**
 * ブラウザの互換性診断に使う実行環境の情報（要件 FR-024）。
 *
 * 実行環境のグローバルオブジェクトを引数で受け取り、必要な API の有無と Chromium のメジャーバージョンだけを取り出す。
 * User-Agent の文字列そのものは保持しない（端末固有の情報をログ・画面に残さない、要件 FR-041）。
 */

/** 拡張機能の動作に必要な API */
type BrowserFeatures = {
	readonly indexedDB: boolean;
	readonly randomUUID: boolean;
	readonly getRandomValues: boolean;
	readonly subtleCrypto: boolean;
	readonly storageLocal: boolean;
};

export type BrowserEnvironment = {
	readonly features: BrowserFeatures;
	/** Chromium 系ブラウザ（Chrome、Brave、Edge）のメジャーバージョン。判別できない場合は null */
	readonly chromiumMajorVersion: number | null;
	/** WebAuthn（PublicKeyCredential）が使えるか */
	readonly webAuthnSupported: boolean;
};

/** 環境から読み取るグローバルの項目。テストでは任意の値を渡す */
export type BrowserGlobals = {
	readonly indexedDB?: unknown;
	readonly crypto?: {
		readonly randomUUID?: unknown;
		readonly getRandomValues?: unknown;
		readonly subtle?: unknown;
	};
	readonly navigator?: { readonly userAgent?: unknown };
	readonly PublicKeyCredential?: unknown;
};

const CHROMIUM_VERSION_PATTERN = /(?:Chrome|Chromium)\/(\d+)\./;

export const parseChromiumMajorVersion = (userAgent: unknown): number | null => {
	if (typeof userAgent !== 'string') {
		return null;
	}
	const match = CHROMIUM_VERSION_PATTERN.exec(userAgent);
	return match === null ? null : Number(match[1]);
};

export const collectBrowserEnvironment = (
	globals: BrowserGlobals,
	storageLocalAvailable: boolean,
): BrowserEnvironment => ({
	features: {
		indexedDB: globals.indexedDB !== undefined && globals.indexedDB !== null,
		randomUUID: typeof globals.crypto?.randomUUID === 'function',
		getRandomValues: typeof globals.crypto?.getRandomValues === 'function',
		subtleCrypto: globals.crypto?.subtle !== undefined && globals.crypto.subtle !== null,
		storageLocal: storageLocalAvailable,
	},
	chromiumMajorVersion: parseChromiumMajorVersion(globals.navigator?.userAgent),
	webAuthnSupported: typeof globals.PublicKeyCredential === 'function',
});
