const LOCAL_DATETIME_PATTERN =
	/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/;

/**
 * `<input type="datetime-local">` の値（ローカル時刻）を UTC の ISO 8601 文字列に変換する。
 *
 * 範囲の終端（end）では、入力の精度に含まれる時刻をすべて含めるため、秒を省略した値は
 * その分の 59.999 秒まで、ミリ秒を省略した値はその秒の .999 までとする。
 * 形式が不正、または存在しない日時の場合は undefined を返す。
 */
export function localDateTimeToUtc(value: string, bound: 'start' | 'end'): string | undefined {
	const match = LOCAL_DATETIME_PATTERN.exec(value);
	if (!match) return undefined;
	const [, year, month, day, hour, minute, second, millis] = match;
	const parts = [year, month, day, hour, minute].map(Number) as [
		number,
		number,
		number,
		number,
		number,
	];
	const end = bound === 'end';
	const seconds = second === undefined ? (end ? 59 : 0) : Number(second);
	const ms = millis === undefined ? (end ? 999 : 0) : Number(millis.padEnd(3, '0'));
	const date = new Date(parts[0], parts[1] - 1, parts[2], parts[3], parts[4], seconds, ms);
	// 2月30日のように繰り上がる値は存在しない日時として扱う
	if (
		Number.isNaN(date.getTime()) ||
		date.getFullYear() !== parts[0] ||
		date.getMonth() !== parts[1] - 1 ||
		date.getDate() !== parts[2]
	) {
		return undefined;
	}
	return date.toISOString();
}
