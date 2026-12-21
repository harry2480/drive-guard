import type { AccountObservation } from '@/src/accounts/account-observation';

/**
 * Drive Adapter が画面から抽出したアカウント識別情報のフィクスチャ。
 * 実在のアカウント情報は含めない（example.com のみ使う）。
 */

/** `/u/0/` で開いた個人アカウント */
export const personalAccountScreen: AccountObservation = {
	email: 'alice@example.com',
	displayName: 'Alice Example',
	accountIndex: 0,
};

/** 同じタブで切り替えた Workspace アカウント（`/u/1/`） */
export const workspaceAccountScreen: AccountObservation = {
	email: 'bob@corp.example.com',
	displayName: 'Bob Example',
	accountIndex: 1,
};

/** ログイン順が変わり、同じ個人アカウントが `/u/1/` で表示された画面 */
export const personalAccountReorderedScreen: AccountObservation = {
	email: '  Alice@Example.com ',
	displayName: null,
	accountIndex: 1,
};

/** メールアドレスを取得できず、表示上のアカウント番号だけが分かる画面 */
export const indexOnlyScreen: AccountObservation = {
	email: null,
	displayName: 'Alice Example',
	accountIndex: 0,
};

/** メールアドレス欄に別の文言が入った画面（抽出誤り） */
export const malformedEmailScreen: AccountObservation = {
	email: 'Google アカウント',
	displayName: null,
	accountIndex: 0,
};
