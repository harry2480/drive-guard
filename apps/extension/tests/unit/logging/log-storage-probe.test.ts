import { createLogStorageProbe } from '@/src/logging/log-storage-probe';
import { describe, expect, it } from 'vitest';

const limits = { maxEntries: 100, maxBytes: 1000 };

describe('createLogStorageProbe', () => {
	it('件数・容量が上限未満ならローテーション不要と判定する', async () => {
		const probe = createLogStorageProbe(
			{ count: () => Promise.resolve(99), getLogicalSize: () => Promise.resolve(999) },
			limits,
		);
		expect(await probe()).toEqual({ available: true, rotationRequired: false });
	});

	it('件数または容量が上限以上ならローテーションを要求する', async () => {
		const byCount = createLogStorageProbe(
			{ count: () => Promise.resolve(100), getLogicalSize: () => Promise.resolve(0) },
			limits,
		);
		const bySize = createLogStorageProbe(
			{ count: () => Promise.resolve(0), getLogicalSize: () => Promise.resolve(1000) },
			limits,
		);
		expect((await byCount()).rotationRequired).toBe(true);
		expect((await bySize()).rotationRequired).toBe(true);
	});

	it('読み取りに失敗した場合は reject する', async () => {
		const probe = createLogStorageProbe(
			{
				count: () => Promise.reject(new Error('closed')),
				getLogicalSize: () => Promise.resolve(0),
			},
			limits,
		);
		await expect(probe()).rejects.toThrow('closed');
	});
});
