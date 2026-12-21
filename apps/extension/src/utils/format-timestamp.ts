import type { Locale } from '@/src/i18n/locale';

/**
 * UTC で保存した ISO 8601 の日時を、利用者のタイムゾーンで表示用に整形する。
 * timeZone を省略すると実行環境（ブラウザ）のローカルタイムゾーンを使う。
 * 表示中のタイムゾーンが分かるよう、タイムゾーン名を付ける。
 */
export function formatTimestamp(iso: string, locale: Locale, timeZone?: string): string {
	return new Intl.DateTimeFormat(locale, {
		year: 'numeric',
		month: '2-digit',
		day: '2-digit',
		hour: '2-digit',
		minute: '2-digit',
		second: '2-digit',
		hourCycle: 'h23',
		timeZoneName: 'short',
		timeZone,
	}).format(new Date(iso));
}

/** 実行環境のローカルタイムゾーン名（例: Asia/Tokyo） */
export function getLocalTimeZone(): string {
	return Intl.DateTimeFormat().resolvedOptions().timeZone;
}
