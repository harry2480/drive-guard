import { TimestampSchema, UuidSchema } from '@/src/schemas/common';
import { describe, expect, it } from 'vitest';
import { T0, UUID_1 } from './fixtures';

describe('共通スキーマ', () => {
	it('UUID を受け付け、UUID 以外を拒否する', () => {
		expect(UuidSchema.safeParse(UUID_1).success).toBe(true);
		expect(UuidSchema.safeParse('not-a-uuid').success).toBe(false);
	});

	it('UTC の ISO 8601 タイムスタンプを受け付ける', () => {
		expect(TimestampSchema.safeParse(T0).success).toBe(true);
	});

	it('オフセット付き・日付のみ・数値のタイムスタンプを拒否する', () => {
		expect(TimestampSchema.safeParse('2026-01-01T09:00:00+09:00').success).toBe(false);
		expect(TimestampSchema.safeParse('2026-01-01').success).toBe(false);
		expect(TimestampSchema.safeParse(1_767_225_600_000).success).toBe(false);
	});
});
