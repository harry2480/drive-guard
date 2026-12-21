import type { LogEntry } from '@/src/schemas/log-entry';

/**
 * ログの保存先。Logger に注入し、IndexedDB 実装（#26）やテスト用のインメモリ実装に差し替える。
 * 保存に失敗した場合は reject する（握りつぶさない）。失敗時の制御は呼び出し側で行う（#28）。
 */
export type LogSink = {
	write(entry: LogEntry): Promise<void>;
};

/** メモリ上に保存する LogSink。単体テストや永続保存の準備前に使う */
export class InMemoryLogSink implements LogSink {
	readonly #entries: LogEntry[] = [];

	write(entry: LogEntry): Promise<void> {
		this.#entries.push(entry);
		return Promise.resolve();
	}

	/** 保存した順に LogEntry を返す */
	get entries(): readonly LogEntry[] {
		return [...this.#entries];
	}
}
