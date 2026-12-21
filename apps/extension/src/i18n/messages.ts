import type { Locale } from '@/src/i18n/locale';

/**
 * 表示文言の定義。キーは日本語版を正とし、英語版は同じキーをすべて持つことを型で保証する。
 * `{name}` 形式のプレースホルダーは translate の params で置き換える。
 */
const ja = {
	'app.name': 'Google Drive Guard',
	'page.popup.title': 'ポップアップ',
	'page.auth.title': '追加認証',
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
	'error.title': 'エラーが発生しました',
	'error.codeLabel': 'エラーコード',
} as const;

export type MessageKey = keyof typeof ja;
export type Messages = Record<MessageKey, string>;

const en: Messages = {
	'app.name': 'Google Drive Guard',
	'page.popup.title': 'Popup',
	'page.auth.title': 'Additional authentication',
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
