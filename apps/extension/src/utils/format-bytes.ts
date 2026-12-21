import type { Locale } from '@/src/i18n/locale';

const UNITS = ['byte', 'kilobyte', 'megabyte', 'gigabyte'] as const;

/** バイト数を 1024 単位で B・KB・MB・GB に換算し、表示言語に合わせて整形する */
export function formatBytes(bytes: number, locale: Locale): string {
	let value = Math.max(0, bytes);
	let unitIndex = 0;
	while (value >= 1024 && unitIndex < UNITS.length - 1) {
		value /= 1024;
		unitIndex += 1;
	}
	return new Intl.NumberFormat(locale, {
		style: 'unit',
		unit: UNITS[unitIndex],
		unitDisplay: 'short',
		maximumFractionDigits: unitIndex === 0 ? 0 : 1,
	}).format(value);
}
