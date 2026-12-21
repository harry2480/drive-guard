import {
	type AlarmsPort,
	LOG_ROTATION_ALARM_NAME,
	LOG_ROTATION_PERIOD_MINUTES,
	type RuntimeLifecyclePort,
	scheduleLogRotation,
} from '@/src/logging/log-rotation-scheduler';
import { describe, expect, it, vi } from 'vitest';

type Callback = (...args: never[]) => void;

const createEvent = () => {
	const listeners: Callback[] = [];
	return {
		addListener: (callback: Callback) => {
			listeners.push(callback);
		},
		fire: (...args: unknown[]) => {
			for (const listener of listeners) {
				(listener as (...a: unknown[]) => void)(...args);
			}
		},
	};
};

const setup = (options: { existingAlarm?: boolean; createError?: Error } = {}) => {
	const onAlarm = createEvent();
	const onStartup = createEvent();
	const onInstalled = createEvent();
	const alarms = {
		create: vi.fn(() =>
			options.createError ? Promise.reject(options.createError) : Promise.resolve(),
		),
		get: vi.fn((name: string) =>
			Promise.resolve(options.existingAlarm === true ? { name } : undefined),
		),
		onAlarm,
	} satisfies AlarmsPort;
	const runtime = { onStartup, onInstalled } satisfies RuntimeLifecyclePort;
	const rotate = vi.fn(() => Promise.resolve());
	const onError = vi.fn();
	const ready = scheduleLogRotation({ alarms, runtime, rotate, onError });
	return { alarms, onAlarm, onStartup, onInstalled, rotate, onError, ready };
};

describe('scheduleLogRotation', () => {
	it('定期実行のアラームを作成する', async () => {
		const { alarms, ready } = setup();
		await ready;
		expect(alarms.create).toHaveBeenCalledWith(LOG_ROTATION_ALARM_NAME, {
			delayInMinutes: LOG_ROTATION_PERIOD_MINUTES,
			periodInMinutes: LOG_ROTATION_PERIOD_MINUTES,
		});
	});

	it('アラームが登録済みなら作り直さない（周期をリセットしない）', async () => {
		const { alarms, ready } = setup({ existingAlarm: true });
		await ready;
		expect(alarms.create).not.toHaveBeenCalled();
	});

	it('アラームで定期実行する。他のアラームでは実行しない', () => {
		const { onAlarm, rotate } = setup();
		onAlarm.fire({ name: 'other' });
		expect(rotate).not.toHaveBeenCalled();
		onAlarm.fire({ name: LOG_ROTATION_ALARM_NAME });
		expect(rotate).toHaveBeenCalledWith('SCHEDULED');
	});

	it('ブラウザ起動時とインストール・更新時に実行する', () => {
		const { onStartup, onInstalled, rotate } = setup();
		onStartup.fire();
		onInstalled.fire({ reason: 'update' });
		expect(rotate.mock.calls).toEqual([['STARTUP'], ['STARTUP']]);
	});

	it('ローテーションの失敗を onError に通知する', async () => {
		const { onStartup, rotate, onError } = setup();
		const failure = new Error('rotation failed');
		rotate.mockReturnValueOnce(Promise.reject(failure));
		onStartup.fire();
		await vi.waitFor(() => expect(onError).toHaveBeenCalledWith(failure));
	});

	it('アラームの作成失敗を onError に通知する', async () => {
		const failure = new Error('create failed');
		const { ready, onError } = setup({ createError: failure });
		await ready;
		expect(onError).toHaveBeenCalledWith(failure);
	});
});
