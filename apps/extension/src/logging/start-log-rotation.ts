import { IndexedDbLogStore } from '@/src/logging/indexed-db-log-store';
import type { LogDatabase } from '@/src/logging/log-database';
import {
	type AlarmsPort,
	type RuntimeLifecyclePort,
	scheduleLogRotation,
} from '@/src/logging/log-rotation-scheduler';
import { LogRotator } from '@/src/logging/log-rotator';
import type { LogSink } from '@/src/logging/log-sink';
import { createLogger } from '@/src/logging/logger';
import type { GenerateId } from '@/src/logging/trace-context';
import { NearCapacityRotationSink } from '@/src/logging/near-capacity-rotation-sink';

export type StartLogRotationDependencies = {
	readonly db: LogDatabase;
	readonly alarms: AlarmsPort;
	readonly runtime: RuntimeLifecyclePort;
	readonly extensionVersion: string;
	readonly now: () => number;
	readonly generateId: GenerateId;
	readonly onError: (error: unknown) => void;
};

/**
 * Service Worker でログローテーションを開始する（起動時・定期実行・容量上限接近時）。
 *
 * 戻り値の sink は IndexedDB に保存し、書き込みに応じて容量上限接近時のローテーションを行う。
 * Service Worker の Logger はこの sink を使う。
 */
export const startLogRotation = (
	deps: StartLogRotationDependencies,
): { readonly sink: LogSink } => {
	const store = new IndexedDbLogStore(deps.db);
	const sink: LogSink = new NearCapacityRotationSink({
		sink: store,
		usage: store,
		rotate: () => rotator.rotate('NEAR_CAPACITY'),
		onError: deps.onError,
	});
	const rotator = new LogRotator({
		db: deps.db,
		store,
		logger: createLogger({
			module: 'logging',
			sink,
			extensionVersion: deps.extensionVersion,
			now: deps.now,
			generateId: deps.generateId,
		}),
		now: deps.now,
	});

	void scheduleLogRotation({
		alarms: deps.alarms,
		runtime: deps.runtime,
		rotate: (trigger) => rotator.rotate(trigger),
		onError: deps.onError,
	});
	return { sink };
};
