import { browser } from 'wxt/browser';
import { createLogDatabase } from '@/src/logging/log-database';
import { startLogRotation } from '@/src/logging/start-log-rotation';

export default defineBackground(() => {
	// ログローテーション（起動時・定期実行・容量上限接近時、要件 FR-036）。
	// イベントリスナーは Service Worker の起動直後に同期的に登録する
	startLogRotation({
		db: createLogDatabase(),
		alarms: browser.alarms,
		runtime: browser.runtime,
		extensionVersion: browser.runtime.getManifest().version,
		now: Date.now,
		generateId: () => crypto.randomUUID(),
		onError: (error) => {
			// 失敗は Logger にも記録を試みる。記録自体の失敗も含めてここで通知する
			console.error('[LOG_ROTATION_FAILED] ログローテーションに失敗しました', error);
		},
	});
	// 削除操作の判定・認証許可の管理は以降の Issue で実装する
});
