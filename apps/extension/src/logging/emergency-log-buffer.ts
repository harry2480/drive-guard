import { measureLogEntrySize } from '@/src/logging/indexed-db-log-store';
import type { LogEntry } from '@/src/schemas/log-entry';

/** 緊急ログバッファの最大件数（要件 FR-044） */
export const EMERGENCY_LOG_BUFFER_MAX_ENTRIES = 1000;

/** 緊急ログバッファの最大容量（バイト、要件 FR-044）。LogEntry をシリアライズした UTF-8 バイト数で数える */
export const EMERGENCY_LOG_BUFFER_MAX_BYTES = 1024 * 1024;

export type EmergencyLogBufferLimits = {
	readonly maxEntries: number;
	readonly maxBytes: number;
};

type BufferedEntry = {
	readonly entry: LogEntry;
	readonly sizeBytes: number;
};

/**
 * 永続化できなかったログをメモリ上に保持するバッファ（要件 FR-044）。
 *
 * 件数・容量のいずれかの上限を超える場合は古いものから破棄し、破棄件数を数える。
 * 1件で容量上限を超えるログは保持せず、破棄件数に含める。
 * Service Worker の停止で内容は失われる（永続化の代わりではない）。
 */
export class EmergencyLogBuffer {
	readonly #limits: EmergencyLogBufferLimits;
	readonly #entries: BufferedEntry[] = [];
	#totalBytes = 0;
	#droppedCount = 0;

	constructor(
		limits: EmergencyLogBufferLimits = {
			maxEntries: EMERGENCY_LOG_BUFFER_MAX_ENTRIES,
			maxBytes: EMERGENCY_LOG_BUFFER_MAX_BYTES,
		},
	) {
		this.#limits = limits;
	}

	/** ログを末尾に追加する。同じ id のログが既にあれば追加しない */
	push(entry: LogEntry): void {
		if (this.has(entry.id)) {
			return;
		}
		const sizeBytes = measureLogEntrySize(entry);
		if (sizeBytes > this.#limits.maxBytes) {
			this.#droppedCount += 1;
			return;
		}
		this.#entries.push({ entry, sizeBytes });
		this.#totalBytes += sizeBytes;
		while (
			this.#entries.length > this.#limits.maxEntries ||
			this.#totalBytes > this.#limits.maxBytes
		) {
			const oldest = this.#entries.shift();
			if (oldest === undefined) {
				break;
			}
			this.#totalBytes -= oldest.sizeBytes;
			this.#droppedCount += 1;
		}
	}

	has(id: string): boolean {
		return this.#entries.some((buffered) => buffered.entry.id === id);
	}

	/** id のログを取り除く。存在しなければ何もしない */
	remove(id: string): void {
		const index = this.#entries.findIndex((buffered) => buffered.entry.id === id);
		if (index === -1) {
			return;
		}
		const [removed] = this.#entries.splice(index, 1);
		if (removed !== undefined) {
			this.#totalBytes -= removed.sizeBytes;
		}
	}

	/** 保持しているログ（古い順） */
	get entries(): readonly LogEntry[] {
		return this.#entries.map((buffered) => buffered.entry);
	}

	get size(): number {
		return this.#entries.length;
	}

	get totalBytes(): number {
		return this.#totalBytes;
	}

	/** 上限超過で破棄したログの累計件数 */
	get droppedCount(): number {
		return this.#droppedCount;
	}
}
