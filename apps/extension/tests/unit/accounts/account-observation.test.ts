import { describe, expect, it } from 'vitest';
import { resolveAccountObservation } from '@/src/accounts/account-observation';
import {
	indexOnlyScreen,
	malformedEmailScreen,
	personalAccountReorderedScreen,
	personalAccountScreen,
} from './fixtures';

describe('resolveAccountObservation', () => {
	it('画面のメールアドレスでアカウントを識別する', () => {
		expect(resolveAccountObservation(personalAccountScreen)).toEqual({
			status: 'identified',
			email: 'alice@example.com',
			displayName: 'Alice Example',
		});
	});

	it('メールアドレスの前後の空白を除き、小文字に正規化する', () => {
		expect(resolveAccountObservation(personalAccountReorderedScreen)).toEqual({
			status: 'identified',
			email: 'alice@example.com',
			displayName: null,
		});
	});

	it('空白だけの表示名は null にする', () => {
		expect(
			resolveAccountObservation({ ...personalAccountScreen, displayName: '   ' }),
		).toMatchObject({ status: 'identified', displayName: null });
	});

	it('表示上のアカウント番号だけではアカウントを特定しない', () => {
		expect(resolveAccountObservation(indexOnlyScreen)).toEqual({
			status: 'unresolved',
			reason: 'EMAIL_MISSING',
		});
		expect(resolveAccountObservation({ ...indexOnlyScreen, email: '  ' })).toEqual({
			status: 'unresolved',
			reason: 'EMAIL_MISSING',
		});
	});

	it('メールアドレスの形式が不正な場合は特定しない', () => {
		expect(resolveAccountObservation(malformedEmailScreen)).toEqual({
			status: 'unresolved',
			reason: 'EMAIL_INVALID',
		});
	});

	it.each([
		['null', null],
		['文字列', 'alice@example.com'],
		['未知のキーを含む', { ...personalAccountScreen, extra: true }],
		['必須キーの欠落', { email: 'alice@example.com' }],
		['負のアカウント番号', { ...personalAccountScreen, accountIndex: -1 }],
		[
			'長すぎるメールアドレス',
			{ ...personalAccountScreen, email: `${'a'.repeat(320)}@example.com` },
		],
	])('形式に合わない入力（%s）は特定しない', (_, input) => {
		expect(resolveAccountObservation(input)).toEqual({
			status: 'unresolved',
			reason: 'INVALID_OBSERVATION',
		});
	});
});
