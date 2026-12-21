import { AuthCredentialSchema } from '@/src/schemas/auth-credential';
import { describe, expect, it } from 'vitest';
import { T0, UUID_1 } from './fixtures';

const webauthn = {
	id: UUID_1,
	type: 'webauthn',
	credentialId: 'credential-1',
	publicKey: new Uint8Array([1, 2, 3]).buffer,
	rpId: 'extension-id',
	passwordHash: null,
	hashParameters: null,
	createdAt: T0,
	lastUsedAt: null,
} as const;

const password = {
	id: UUID_1,
	type: 'password',
	credentialId: null,
	publicKey: null,
	rpId: null,
	passwordHash: 'dummy-hash',
	hashParameters: { algorithm: 'argon2id', memoryKiB: 65536, iterations: 3, parallelism: 1 },
	createdAt: T0,
	lastUsedAt: T0,
} as const;

describe('AuthCredentialSchema', () => {
	it('WebAuthn とパスワードの認証情報を受け付ける', () => {
		expect(AuthCredentialSchema.safeParse(webauthn).success).toBe(true);
		expect(AuthCredentialSchema.safeParse(password).success).toBe(true);
	});

	it('WebAuthn に公開鍵がない、またはパスワードハッシュを持つ場合は拒否する', () => {
		expect(AuthCredentialSchema.safeParse({ ...webauthn, publicKey: null }).success).toBe(false);
		expect(AuthCredentialSchema.safeParse({ ...webauthn, passwordHash: 'x' }).success).toBe(false);
	});

	it('公開鍵がバイナリでない場合は拒否する', () => {
		expect(AuthCredentialSchema.safeParse({ ...webauthn, publicKey: 'AQID' }).success).toBe(false);
	});

	it('パスワードにハッシュがない、または WebAuthn 用の値を持つ場合は拒否する', () => {
		expect(AuthCredentialSchema.safeParse({ ...password, passwordHash: null }).success).toBe(false);
		expect(AuthCredentialSchema.safeParse({ ...password, hashParameters: null }).success).toBe(
			false,
		);
		expect(AuthCredentialSchema.safeParse({ ...password, credentialId: 'c' }).success).toBe(false);
	});

	it('定義外の type を拒否する', () => {
		expect(AuthCredentialSchema.safeParse({ ...password, type: 'pin' }).success).toBe(false);
	});
});
