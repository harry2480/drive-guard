import { AppError } from '@/src/errors/app-error';
import { createUnavailableAuthRequestGateway } from '@/src/operations/auth-request-gateway';
import { describe, expect, it } from 'vitest';

describe('createUnavailableAuthRequestGateway', () => {
	it('取得・認証・キャンセルのいずれも失敗させ、認証できないようにする（Fail Closed）', async () => {
		const gateway = createUnavailableAuthRequestGateway();
		await expect(gateway.load()).rejects.toBeInstanceOf(AppError);
		await expect(gateway.submitPassword('test-password-value')).rejects.toMatchObject({
			code: 'AUTH_VERIFICATION_FAILED',
		});
		await expect(gateway.cancel('USER_CANCELLED')).rejects.toBeInstanceOf(AppError);
	});
});
