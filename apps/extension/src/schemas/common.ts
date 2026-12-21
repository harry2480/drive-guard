import { z } from 'zod';

/** UUID（`crypto.randomUUID` で生成した値） */
export const UuidSchema = z.uuid();

/**
 * タイムスタンプ。UTC の ISO 8601 文字列（末尾 `Z`）で保存する（要件 FR-035）。
 * タイムゾーンオフセット付きの表記は受け付けない。
 */
export const TimestampSchema = z.iso.datetime();

/** 空文字を許さない識別子（アカウントID、リソースID 等） */
export const IdentifierSchema = z.string().min(1);
