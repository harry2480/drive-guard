import { InMemoryLogSink } from '@/src/logging/log-sink';
import { NearCapacityRotationSink } from '@/src/logging/near-capacity-rotation-sink';
import type { LogEntry } from '@/src/schemas/log-entry';
import { describe, expect, it, vi } from 'vitest';

const entry = { id: 'x' } as unknown as LogEntry;
const limits = { retentionMs: 1000, maxCount: 10, maxBytes: 1000 };

const setup = (
	usage: { count: number; bytes: number },
	rotate = vi.fn(() => Promise.resolve()),
) => {
	const inner = new InMemoryLogSink();
	const onError = vi.fn();
	const sink = new NearCapacityRotationSink({
		sink: inner,
		usage: {
			count: () => Promise.resolve(usage.count),
			getLogicalSize: () => Promise.resolve(usage.bytes),
		},
		rotate,
		onError,
		limits,
		checkIntervalWrites: 3,
	});
	return { inner, sink, rotate, onError };
};

describe('NearCapacityRotationSink', () => {
	it('書き込みを内側の sink に渡す', async () => {
		const { inner, sink } = setup({ count: 0, bytes: 0 });
		await sink.write(entry);
		expect(inner.entries).toEqual([entry]);
	});

	it('指定件数の書き込みごとに確認し、件数が上限に近ければローテーションする', async () => {
		const { sink, rotate } = setup({ count: 9, bytes: 0 });
		await sink.write(entry);
		await sink.write(entry);
		await sink.settled();
		expect(rotate).not.toHaveBeenCalled();

		await sink.write(entry);
		await sink.settled();
		expect(rotate).toHaveBeenCalledTimes(1);
	});

	it('容量が上限に近ければローテーションする', async () => {
		const { sink, rotate } = setup({ count: 0, bytes: 900 });
		for (let i = 0; i < 3; i++) {
			await sink.write(entry);
		}
		await sink.settled();
		expect(rotate).toHaveBeenCalledTimes(1);
	});

	it('上限に近くなければローテーションしない', async () => {
		const { sink, rotate } = setup({ count: 8, bytes: 899 });
		for (let i = 0; i < 6; i++) {
			await sink.write(entry);
		}
		await sink.settled();
		expect(rotate).not.toHaveBeenCalled();
	});

	it('ローテーションの完了を待たずに書き込みを完了し、確認中は重ねて実行しない', async () => {
		let finish: () => void = () => {};
		const rotate = vi.fn(
			() =>
				new Promise<void>((resolve) => {
					finish = resolve;
				}),
		);
		const { sink } = setup({ count: 10, bytes: 0 }, rotate);
		for (let i = 0; i < 6; i++) {
			await sink.write(entry);
		}
		await vi.waitFor(() => expect(rotate).toHaveBeenCalledTimes(1));
		finish();
		await sink.settled();
		expect(rotate).toHaveBeenCalledTimes(1);
	});

	it('ローテーションの失敗を onError に通知する', async () => {
		const failure = new Error('rotation failed');
		const { sink, onError } = setup(
			{ count: 10, bytes: 0 },
			vi.fn(() => Promise.reject(failure)),
		);
		for (let i = 0; i < 3; i++) {
			await sink.write(entry);
		}
		await sink.settled();
		expect(onError).toHaveBeenCalledWith(failure);
	});

	it('内側の sink の書き込み失敗は reject する', async () => {
		const failure = new Error('write failed');
		const sink = new NearCapacityRotationSink({
			sink: { write: () => Promise.reject(failure) },
			usage: { count: () => Promise.resolve(0), getLogicalSize: () => Promise.resolve(0) },
			rotate: () => Promise.resolve(),
			onError: vi.fn(),
		});
		await expect(sink.write(entry)).rejects.toBe(failure);
	});
});
