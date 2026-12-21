import { GoogleAccountSchema, type GoogleAccount } from '@/src/schemas/google-account';
import { describe, expect, it } from 'vitest';
import { T0 } from './fixtures';

const valid: GoogleAccount = {
	id: 'account-1',
	email: 'user@example.com',
	displayName: null,
	firstSeenAt: T0,
	lastVerifiedAt: null,
	identificationStatus: 'identified',
};

describe('GoogleAccountSchema', () => {
	it('正しいアカウントを受け付ける', () => {
		expect(GoogleAccountSchema.parse(valid)).toEqual(valid);
		expect(
			GoogleAccountSchema.safeParse({ ...valid, identificationStatus: 'unresolved' }).success,
		).toBe(true);
	});

	it('不正なメールアドレスと空の id を拒否する', () => {
		expect(GoogleAccountSchema.safeParse({ ...valid, email: 'not-email' }).success).toBe(false);
		expect(GoogleAccountSchema.safeParse({ ...valid, id: '' }).success).toBe(false);
	});

	it('定義外の identificationStatus を拒否する', () => {
		expect(
			GoogleAccountSchema.safeParse({ ...valid, identificationStatus: 'unknown' }).success,
		).toBe(false);
	});
});
