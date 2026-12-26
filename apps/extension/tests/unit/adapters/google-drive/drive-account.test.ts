// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import {
	parseAccountButtonLabel,
	readAccountObservation,
} from '@/src/adapters/google-drive/drive-account';
import {
	accountButton,
	FOLDER_URL,
	folderPage,
	itemGrid,
	render,
	USER_EMAIL,
} from './drive-dom-fixtures';

afterEach(() => {
	document.body.innerHTML = '';
});

describe('parseAccountButtonLabel', () => {
	it('表示名とメールアドレスの間の改行を扱う', () => {
		expect(parseAccountButtonLabel(`Google アカウント: テスト ユーザー\n(${USER_EMAIL})`)).toEqual({
			email: USER_EMAIL,
			displayName: 'テスト ユーザー',
		});
	});

	it('後ろに続くメンバーシップ等の表記を表示名に含めない', () => {
		expect(
			parseAccountButtonLabel(
				`Google アカウント: テスト ユーザー\n(${USER_EMAIL}), Google メンバーシップ`,
			),
		).toEqual({ email: USER_EMAIL, displayName: 'テスト ユーザー' });
	});

	it('表示名に括弧を含む場合もメールアドレスの括弧を選ぶ', () => {
		expect(parseAccountButtonLabel(`Google Account: Test (Work)\n(${USER_EMAIL})`)).toEqual({
			email: USER_EMAIL,
			displayName: 'Test (Work)',
		});
	});

	it('メールアドレスがない場合は email を null にする', () => {
		expect(parseAccountButtonLabel('Google アカウント: テスト ユーザー')).toEqual({
			email: null,
			displayName: 'テスト ユーザー',
		});
	});

	it('アカウントボタン以外の文言は null', () => {
		expect(parseAccountButtonLabel(`オーナー: ${USER_EMAIL}`)).toBeNull();
	});
});

describe('readAccountObservation', () => {
	it('アカウントボタンと URL の /u/N/ から読み取り、一覧のオーナー列のメールアドレスは使わない', () => {
		render(folderPage());

		expect(readAccountObservation(document, FOLDER_URL)).toEqual({
			email: USER_EMAIL,
			displayName: 'テスト ユーザー',
			accountIndex: 1,
		});
	});

	it('アカウントボタンがない場合は、オーナー列にメールアドレスがあっても特定しない', () => {
		render(itemGrid());

		expect(readAccountObservation(document, FOLDER_URL)).toEqual({
			email: null,
			displayName: null,
			accountIndex: 1,
		});
	});

	it('メールアドレスの異なるアカウントボタンが複数ある場合は特定しない（Fail Closed）', () => {
		render(accountButton() + accountButton('Google アカウント: 別のユーザー\n(other@example.com)'));

		expect(readAccountObservation(document, FOLDER_URL).email).toBeNull();
	});

	it('長すぎる値は検証で拒否し、特定しない', () => {
		render(accountButton(`Google アカウント: ${'あ'.repeat(600)}\n(${USER_EMAIL})`));

		expect(readAccountObservation(document, FOLDER_URL)).toEqual({
			email: null,
			displayName: null,
			accountIndex: null,
		});
	});
});
