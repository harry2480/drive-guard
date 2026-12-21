import { AUTH_MESSAGES_EN, AUTH_MESSAGES_JA } from '@/src/i18n/auth-messages';
import type { Locale } from '@/src/i18n/locale';

/**
 * 表示文言の定義。キーは日本語版を正とし、英語版は同じキーをすべて持つことを型で保証する。
 * `{name}` 形式のプレースホルダーは translate の params で置き換える。
 */
const ja = {
	'app.name': 'Google Drive Guard',
	'page.popup.title': 'ポップアップ',
	'page.auth.title': '追加認証',
	...AUTH_MESSAGES_JA,
	'page.options.title': '設定',
	'settings.general.title': '一般設定',
	'settings.general.description': '表示言語と画面のテーマを変更できます。',
	'settings.language.label': '表示言語',
	'settings.language.description':
		'Google Drive の表示言語とは別に、拡張機能の画面で使う言語を選びます。',
	'settings.language.system': 'ブラウザの設定に従う',
	'settings.language.ja': '日本語',
	'settings.language.en': 'English',
	'settings.theme.label': 'テーマ',
	'settings.theme.description': 'OS の設定に従うか、ライト・ダークのどちらかに固定します。',
	'settings.theme.system': 'OS の設定に従う',
	'settings.theme.light': 'ライト',
	'settings.theme.dark': 'ダーク',
	'settings.loading': '設定を読み込んでいます…',
	'settings.saving': '設定を保存しています…',
	'settings.saved': '設定を保存しました。',
	'settings.loadFailed': '一般設定を読み込めなかったため、既定の設定で表示しています。',
	'settings.saveFailed':
		'一般設定を保存できなかったため、変更は反映されていません。時間をおいてもう一度お試しください。',
	'logs.export.title': 'ログのエクスポート',
	'logs.export.description': 'ログを JSON・JSONL・CSV 形式で保存します。外部へ自動送信はしません。',
	'logs.export.formatLabel': '出力形式',
	'logs.export.format.json': 'JSON',
	'logs.export.format.jsonl': 'JSONL',
	'logs.export.format.csv': 'CSV',
	'logs.export.all': 'すべてのログを出力',
	'logs.export.filtered': '絞り込み条件で出力',
	'logs.export.running': 'ログを出力しています…',
	'logs.export.done': '{count} 件のログを {fileName} に出力しました。',
	'logs.export.failed': 'ログを出力できませんでした。時間をおいてもう一度お試しください。',
	'logs.title': 'ログ一覧',
	'logs.description':
		'記録されたログを新しい順に表示します。条件を指定して検索・絞り込みできます。',
	'logs.filter.title': '検索条件',
	'logs.filter.from': '開始日時',
	'logs.filter.to': '終了日時',
	'logs.filter.level': 'ログレベル',
	'logs.filter.category': 'ログ分類',
	'logs.filter.accountId': 'アカウント',
	'logs.filter.resourceId': 'リソースID',
	'logs.filter.traceId': 'Trace ID',
	'logs.filter.spanId': 'Span ID',
	'logs.filter.operation': '操作種別',
	'logs.filter.result': '実行結果',
	'logs.filter.errorCode': 'エラーコード',
	'logs.filter.module': '発生モジュール',
	'logs.filter.keyword': 'フリーワード',
	'logs.filter.keywordDescription':
		'メッセージ、イベント名、エラー情報、各種 ID の一部で検索します。',
	'logs.filter.dateDescription': '日時は表示中のタイムゾーン（{timeZone}）で指定します。',
	'logs.filter.any': 'すべて',
	'logs.filter.search': '検索',
	'logs.filter.clear': '条件をクリア',
	'logs.filter.invalidRange':
		'日時範囲が正しくありません。開始日時は終了日時より前にしてください。',
	'logs.filter.note': '表示の絞り込みはログの記録に影響しません。',
	'logs.column.timestamp': '発生日時',
	'logs.column.level': 'レベル',
	'logs.column.category': '分類',
	'logs.column.module': 'モジュール',
	'logs.column.event': 'イベント',
	'logs.column.operation': '対象操作',
	'logs.column.result': '実行結果',
	'logs.column.duration': '処理時間',
	'logs.column.message': 'メッセージ',
	'logs.table.caption': 'ログ一覧（{page} ページ目）',
	'logs.duration': '{ms} ms',
	'logs.none': '—',
	'logs.loading': 'ログを読み込んでいます…',
	'logs.empty': '条件に一致するログはありません。',
	'logs.shown': '{page} ページ目、{count} 件を表示しています。',
	'logs.loadFailed':
		'ログを読み込めなかったため、一覧を表示できません。ログの記録は続いています。もう一度お試しください。',
	'logs.retry': '再読み込み',
	'logs.pagination': 'ページ移動',
	'logs.previous': '前のページ',
	'logs.next': '次のページ',
	'error.title': 'エラーが発生しました',
	'error.codeLabel': 'エラーコード',
} as const;

export type MessageKey = keyof typeof ja;
export type Messages = Record<MessageKey, string>;

const en: Messages = {
	'app.name': 'Google Drive Guard',
	'page.popup.title': 'Popup',
	'page.auth.title': 'Additional authentication',
	...AUTH_MESSAGES_EN,
	'page.options.title': 'Settings',
	'settings.general.title': 'General settings',
	'settings.general.description': 'Change the display language and the theme.',
	'settings.language.label': 'Display language',
	'settings.language.description':
		'Choose the language for the extension pages, independently of the Google Drive language.',
	'settings.language.system': 'Use browser setting',
	'settings.language.ja': '日本語',
	'settings.language.en': 'English',
	'settings.theme.label': 'Theme',
	'settings.theme.description': 'Follow the OS setting, or always use light or dark.',
	'settings.theme.system': 'Use OS setting',
	'settings.theme.light': 'Light',
	'settings.theme.dark': 'Dark',
	'settings.loading': 'Loading settings…',
	'settings.saving': 'Saving settings…',
	'settings.saved': 'Settings saved.',
	'settings.loadFailed': 'Could not load general settings, so the default settings are shown.',
	'settings.saveFailed':
		'Could not save general settings, so your change was not applied. Please try again later.',
	'logs.export.title': 'Export logs',
	'logs.export.description':
		'Save logs as JSON, JSONL, or CSV. Nothing is sent anywhere automatically.',
	'logs.export.formatLabel': 'Format',
	'logs.export.format.json': 'JSON',
	'logs.export.format.jsonl': 'JSONL',
	'logs.export.format.csv': 'CSV',
	'logs.export.all': 'Export all logs',
	'logs.export.filtered': 'Export filtered logs',
	'logs.export.running': 'Exporting logs…',
	'logs.export.done': 'Exported {count} log entries to {fileName}.',
	'logs.export.failed': 'Could not export logs. Please try again later.',
	'logs.title': 'Logs',
	'logs.description': 'Shows recorded logs, newest first. Search and filter them by conditions.',
	'logs.filter.title': 'Search conditions',
	'logs.filter.from': 'From',
	'logs.filter.to': 'To',
	'logs.filter.level': 'Log level',
	'logs.filter.category': 'Log category',
	'logs.filter.accountId': 'Account',
	'logs.filter.resourceId': 'Resource ID',
	'logs.filter.traceId': 'Trace ID',
	'logs.filter.spanId': 'Span ID',
	'logs.filter.operation': 'Operation type',
	'logs.filter.result': 'Result',
	'logs.filter.errorCode': 'Error code',
	'logs.filter.module': 'Module',
	'logs.filter.keyword': 'Keyword',
	'logs.filter.keywordDescription':
		'Searches messages, event names, error details, and IDs by partial match.',
	'logs.filter.dateDescription': 'Enter dates and times in the displayed time zone ({timeZone}).',
	'logs.filter.any': 'All',
	'logs.filter.search': 'Search',
	'logs.filter.clear': 'Clear conditions',
	'logs.filter.invalidRange': 'The date range is invalid. The start must be before the end.',
	'logs.filter.note': 'Filtering the display does not affect log recording.',
	'logs.column.timestamp': 'Date and time',
	'logs.column.level': 'Level',
	'logs.column.category': 'Category',
	'logs.column.module': 'Module',
	'logs.column.event': 'Event',
	'logs.column.operation': 'Operation',
	'logs.column.result': 'Result',
	'logs.column.duration': 'Duration',
	'logs.column.message': 'Message',
	'logs.table.caption': 'Logs (page {page})',
	'logs.duration': '{ms} ms',
	'logs.none': '—',
	'logs.loading': 'Loading logs…',
	'logs.empty': 'No logs match the conditions.',
	'logs.shown': 'Page {page}: showing {count} logs.',
	'logs.loadFailed':
		'Could not load logs, so the list cannot be shown. Logs are still being recorded. Please try again.',
	'logs.retry': 'Reload',
	'logs.pagination': 'Pagination',
	'logs.previous': 'Previous page',
	'logs.next': 'Next page',
	'error.title': 'An error occurred',
	'error.codeLabel': 'Error code',
};

export const MESSAGES: Record<Locale, Messages> = { ja, en };

export type MessageParams = Record<string, string | number>;

/** `{name}` 形式のプレースホルダーを params の値で置き換える。params に無いものはそのまま残す */
export function interpolate(template: string, params: MessageParams): string {
	return template.replace(/\{(\w+)\}/g, (placeholder, name: string) =>
		Object.hasOwn(params, name) ? String(params[name]) : placeholder,
	);
}

/** 指定した言語の文言を返す */
export function translate(locale: Locale, key: MessageKey, params?: MessageParams): string {
	const template = MESSAGES[locale][key];
	return params ? interpolate(template, params) : template;
}
