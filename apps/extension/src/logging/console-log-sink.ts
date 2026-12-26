import type { LogSink } from '@/src/logging/log-sink';
import type { LogEntry } from '@/src/schemas/log-entry';

/** console のうち出力に使う部分。単体テストではフェイクに差し替える */
export type ConsoleLike = Pick<Console, 'debug' | 'info' | 'warn' | 'error'>;

/**
 * 開発者コンソールに出力する LogSink。
 *
 * Content Script は Google Drive のオリジンで動作し、拡張機能の IndexedDB にログを保存できない（要件 11.3）。
 * そのため Content Script 内の Logger（メッセージ送信時の拒否記録など）はこの sink で開発者コンソールに出す。
 * 操作の検知・判定・拒否の記録は Service Worker がメッセージを受けて永続保存するため、
 * ここに出すのは Service Worker に届かなかった事象の補助的な記録に限られる。
 * 値は Logger が保存前にサニタイズ済みのものを出す。
 */
export class ConsoleLogSink implements LogSink {
	readonly #console: ConsoleLike;

	constructor(output: ConsoleLike) {
		this.#console = output;
	}

	write(entry: LogEntry): Promise<void> {
		const line = `[drive-guard] ${entry.level} ${entry.event}: ${entry.message}`;
		switch (entry.level) {
			case 'ERROR':
			case 'FATAL':
				this.#console.error(line, entry);
				break;
			case 'WARN':
				this.#console.warn(line, entry);
				break;
			case 'INFO':
				this.#console.info(line, entry);
				break;
			default:
				this.#console.debug(line, entry);
		}
		return Promise.resolve();
	}
}
