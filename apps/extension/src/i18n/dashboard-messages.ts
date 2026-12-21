import type { Locale } from '@/src/i18n/locale';
import { interpolate, type MessageParams } from '@/src/i18n/messages';

/**
 * ポップアップ（UI-002）とダッシュボード（UI-003）の表示文言。
 * 共有の messages.ts との変更の衝突を避けるため画面単位で分けている。
 * キーは日本語版を正とし、英語版は同じキーをすべて持つことを型で保証する。
 */
const ja = {
	'state.SETUP_REQUIRED': '初期設定が必要',
	'state.INITIALIZING': '初期化中',
	'state.ACTIVE': '保護中（ACTIVE）',
	'state.DEGRADED': '一部機能に異常あり',
	'state.ERROR': '重大な異常あり',
	'state.unknown': '状態を確認できません',
	'state.description.SETUP_REQUIRED':
		'初期セットアップが完了していないため、保護は有効になっていません。設定画面からセットアップを完了してください。',
	'state.description.INITIALIZING': '拡張機能を初期化しています。しばらくお待ちください。',
	'state.description.ACTIVE': '既知の対応経路で、保護対象に関わる削除操作の検知が利用できます。',
	'state.description.DEGRADED':
		'一部の機能に異常があります。ダッシュボードで未解消のエラーを確認してください。',
	'state.description.ERROR':
		'重大な異常があります。安全のため、判定できない削除操作は許可されません。ダッシュボードで未解消のエラーを確認してください。',
	'state.description.unknown':
		'保存された状態を読み込めませんでした。保護が有効であるとは限りません。ダッシュボードで詳細を確認してください。',
	'state.activeNote':
		'「保護中（ACTIVE）」は、Google Drive のすべての操作経路が保護されていることを意味しません。拡張機能が検知できない経路（他の端末、アプリ、API など）からの削除は防げません。',
	'state.heading': '現在の状態',
	'state.loading': '状態を読み込んでいます…',
	'popup.navigation': '主要画面',
	'popup.openDashboard': 'ダッシュボードを開く',
	'popup.openSettings': '設定・ログを開く',
	'popup.openSetup': '初期セットアップを開く',
	'popup.opensInNewTab': '（新しいタブで開きます）',
	'dashboard.description': '保護状態、最近の操作、異常を確認できます。',
	'dashboard.loading': 'ダッシュボードを読み込んでいます…',
	'dashboard.loadFailed':
		'ダッシュボードを読み込めませんでした。保護の動作には影響しません。もう一度お試しください。',
	'dashboard.reload': '再読み込み',
	'dashboard.unavailable': '取得できませんでした（{code}）',
	'dashboard.summary.title': '概要',
	'dashboard.protectedCount': '登録済み保護対象数',
	'dashboard.protectedCount.value': '{count} 件',
	'dashboard.recentBlocked': '最近の遮断件数（{days} 日間）',
	'dashboard.recentAuthFailures': '最近の認証失敗件数（{days} 日間）',
	'dashboard.count': '{count} 件',
	'dashboard.countCapped': '{count} 件以上',
	'dashboard.lastDiagnostic': '最終診断日時',
	'dashboard.lastDiagnostic.none': '未実施',
	'dashboard.version': '拡張機能バージョン',
	'dashboard.accounts.title': '識別済みアカウント',
	'dashboard.accounts.empty': '識別済みのアカウントはありません。',
	'dashboard.accounts.identified': '識別済み',
	'dashboard.accounts.unresolved': '識別できていません',
	'dashboard.operations.title': '最近の操作',
	'dashboard.operations.empty': '記録された操作はありません。',
	'dashboard.operations.caption': '最近の操作（新しい順）',
	'dashboard.operations.startedAt': '開始日時',
	'dashboard.operations.operation': '操作種別',
	'dashboard.operations.status': '状態',
	'dashboard.operations.result': '結果',
	'dashboard.operations.none': '—',
	'dashboard.issues.title': '未解消のエラー',
	'dashboard.issues.empty': '未解消のエラーはありません。',
	'dashboard.issues.source': '発生元: {source}',
	'dashboard.issues.unknownSource': '発生元を特定できません',
	'dashboard.issues.code': 'エラーコード: {code}',
	'dashboard.logs.title': 'ログ',
	'dashboard.logs.status': 'ログ保存状態',
	'dashboard.logs.status.OK': '正常',
	'dashboard.logs.status.NEAR_CAPACITY': '上限に近づいています（古いログから自動で削除されます）',
	'dashboard.logs.status.FAILING': 'ログを保存できていません',
	'dashboard.logs.status.UNKNOWN': '確認できません',
	'dashboard.logs.usage': 'ログ使用容量',
	'dashboard.logs.usage.value': '{size} / {maxSize}（{count} 件 / 上限 {maxCount} 件）',
} as const;

export type DashboardMessageKey = keyof typeof ja;
type DashboardMessages = Record<DashboardMessageKey, string>;

const en: DashboardMessages = {
	'state.SETUP_REQUIRED': 'Setup required',
	'state.INITIALIZING': 'Initializing',
	'state.ACTIVE': 'Protecting (ACTIVE)',
	'state.DEGRADED': 'Some features have problems',
	'state.ERROR': 'Serious problem',
	'state.unknown': 'State unavailable',
	'state.description.SETUP_REQUIRED':
		'Initial setup is not complete, so protection is not enabled. Complete the setup from the settings page.',
	'state.description.INITIALIZING': 'The extension is initializing. Please wait.',
	'state.description.ACTIVE':
		'Detection of deletions affecting protected items is available on the known supported paths.',
	'state.description.DEGRADED':
		'Some features have problems. Check the unresolved errors on the dashboard.',
	'state.description.ERROR':
		'A serious problem occurred. For safety, deletions that cannot be evaluated are not allowed. Check the unresolved errors on the dashboard.',
	'state.description.unknown':
		'Could not read the saved state. Protection may not be enabled. Check the details on the dashboard.',
	'state.activeNote':
		'"Protecting (ACTIVE)" does not mean that every way of operating Google Drive is protected. Deletions through paths the extension cannot detect (other devices, apps, the API, and so on) are not prevented.',
	'state.heading': 'Current state',
	'state.loading': 'Loading state…',
	'popup.navigation': 'Main pages',
	'popup.openDashboard': 'Open dashboard',
	'popup.openSettings': 'Open settings and logs',
	'popup.openSetup': 'Open initial setup',
	'popup.opensInNewTab': '(opens in a new tab)',
	'dashboard.description': 'Check the protection state, recent operations, and problems.',
	'dashboard.loading': 'Loading the dashboard…',
	'dashboard.loadFailed':
		'Could not load the dashboard. Protection is not affected. Please try again.',
	'dashboard.reload': 'Reload',
	'dashboard.unavailable': 'Unavailable ({code})',
	'dashboard.summary.title': 'Overview',
	'dashboard.protectedCount': 'Registered protected items',
	'dashboard.protectedCount.value': '{count}',
	'dashboard.recentBlocked': 'Recent blocks (last {days} days)',
	'dashboard.recentAuthFailures': 'Recent authentication failures (last {days} days)',
	'dashboard.count': '{count}',
	'dashboard.countCapped': '{count} or more',
	'dashboard.lastDiagnostic': 'Last diagnostics',
	'dashboard.lastDiagnostic.none': 'Not run yet',
	'dashboard.version': 'Extension version',
	'dashboard.accounts.title': 'Identified accounts',
	'dashboard.accounts.empty': 'No accounts have been identified.',
	'dashboard.accounts.identified': 'Identified',
	'dashboard.accounts.unresolved': 'Not identified',
	'dashboard.operations.title': 'Recent operations',
	'dashboard.operations.empty': 'No operations have been recorded.',
	'dashboard.operations.caption': 'Recent operations (newest first)',
	'dashboard.operations.startedAt': 'Started at',
	'dashboard.operations.operation': 'Operation',
	'dashboard.operations.status': 'Status',
	'dashboard.operations.result': 'Result',
	'dashboard.operations.none': '—',
	'dashboard.issues.title': 'Unresolved errors',
	'dashboard.issues.empty': 'There are no unresolved errors.',
	'dashboard.issues.source': 'Source: {source}',
	'dashboard.issues.unknownSource': 'Source could not be determined',
	'dashboard.issues.code': 'Error code: {code}',
	'dashboard.logs.title': 'Logs',
	'dashboard.logs.status': 'Log storage status',
	'dashboard.logs.status.OK': 'Normal',
	'dashboard.logs.status.NEAR_CAPACITY':
		'Approaching the limit (oldest logs are deleted automatically)',
	'dashboard.logs.status.FAILING': 'Logs are not being saved',
	'dashboard.logs.status.UNKNOWN': 'Cannot be checked',
	'dashboard.logs.usage': 'Log storage usage',
	'dashboard.logs.usage.value': '{size} / {maxSize} ({count} of {maxCount} entries)',
};

export const DASHBOARD_MESSAGES: Record<Locale, DashboardMessages> = { ja, en };

/** 指定した言語のポップアップ・ダッシュボードの文言を返す */
export function translateDashboard(
	locale: Locale,
	key: DashboardMessageKey,
	params?: MessageParams,
): string {
	const template = DASHBOARD_MESSAGES[locale][key];
	return params ? interpolate(template, params) : template;
}
