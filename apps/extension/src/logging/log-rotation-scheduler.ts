/**
 * ログローテーションのスケジューリング（要件 FR-036「定期実行に加え、起動時」）。
 *
 * `browser.alarms`・`browser.runtime` は引数で受け取り、単体テストではフェイクに差し替える。
 * Service Worker では、イベントリスナーを起動直後に同期的に登録する必要があるため、
 * リスナーの登録はアラームの作成を待たずに行う。
 */
import type { LogRotationTrigger } from '@/src/logging/log-rotator';

export const LOG_ROTATION_ALARM_NAME = 'log-rotation';

/** 定期実行の間隔（分） */
export const LOG_ROTATION_PERIOD_MINUTES = 60;

type Listener<T extends unknown[]> = {
	addListener(callback: (...args: T) => void): void;
};

/** `browser.alarms` のうち使う部分 */
export type AlarmsPort = {
	create(name: string, info: { periodInMinutes: number; delayInMinutes: number }): Promise<void>;
	get(name: string): Promise<{ readonly name: string } | undefined>;
	readonly onAlarm: Listener<[alarm: { readonly name: string }]>;
};

/** `browser.runtime` のうち使う部分 */
export type RuntimeLifecyclePort = {
	readonly onStartup: Listener<[]>;
	readonly onInstalled: Listener<[details: unknown]>;
};

export type LogRotationScheduleDependencies = {
	readonly alarms: AlarmsPort;
	readonly runtime: RuntimeLifecyclePort;
	readonly rotate: (trigger: LogRotationTrigger) => Promise<unknown>;
	/** ローテーションやアラーム作成の失敗の通知先（握りつぶさない） */
	readonly onError: (error: unknown) => void;
};

/**
 * ブラウザ起動時・インストール/更新時と、定期アラームでローテーションを実行するよう登録する。
 * 戻り値はアラームの登録完了（失敗時も onError に通知して resolve する）。
 */
export const scheduleLogRotation = (deps: LogRotationScheduleDependencies): Promise<void> => {
	const { alarms, runtime, rotate, onError } = deps;
	const run = (trigger: LogRotationTrigger) => {
		rotate(trigger).catch(onError);
	};

	alarms.onAlarm.addListener((alarm) => {
		if (alarm.name === LOG_ROTATION_ALARM_NAME) {
			run('SCHEDULED');
		}
	});
	runtime.onStartup.addListener(() => run('STARTUP'));
	runtime.onInstalled.addListener(() => run('STARTUP'));

	return ensureAlarm(alarms).catch(onError);
};

/** アラームが未登録の場合だけ作成する（Service Worker の再起動ごとに周期をリセットしない） */
const ensureAlarm = async (alarms: AlarmsPort): Promise<void> => {
	const existing = await alarms.get(LOG_ROTATION_ALARM_NAME);
	if (existing === undefined) {
		await alarms.create(LOG_ROTATION_ALARM_NAME, {
			delayInMinutes: LOG_ROTATION_PERIOD_MINUTES,
			periodInMinutes: LOG_ROTATION_PERIOD_MINUTES,
		});
	}
};
