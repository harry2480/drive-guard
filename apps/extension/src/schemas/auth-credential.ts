import { z } from 'zod';
import { IdentifierSchema, TimestampSchema, UuidSchema } from '@/src/schemas/common';

const BaseFields = {
	id: UuidSchema,
	createdAt: TimestampSchema,
	lastUsedAt: TimestampSchema.nullable(),
};

/**
 * WebAuthn の認証用公開情報。秘密鍵は取得・保存しない（要件 12.6）。
 * パスワード用のフィールドは null でなければならない。
 */
const WebAuthnCredentialSchema = z.object({
	...BaseFields,
	type: z.literal('webauthn'),
	credentialId: IdentifierSchema,
	publicKey: z.instanceof(ArrayBuffer),
	rpId: IdentifierSchema,
	passwordHash: z.null(),
	hashParameters: z.null(),
});

/** 削除専用パスワードの検証用ハッシュ。WebAuthn 用のフィールドは null でなければならない */
const PasswordCredentialSchema = z.object({
	...BaseFields,
	type: z.literal('password'),
	credentialId: z.null(),
	publicKey: z.null(),
	rpId: z.null(),
	passwordHash: IdentifierSchema,
	hashParameters: z.record(z.string(), z.unknown()),
});

/** 認証情報（要件 12.6） */
export const AuthCredentialSchema = z.discriminatedUnion('type', [
	WebAuthnCredentialSchema,
	PasswordCredentialSchema,
]);
export type AuthCredential = z.infer<typeof AuthCredentialSchema>;
