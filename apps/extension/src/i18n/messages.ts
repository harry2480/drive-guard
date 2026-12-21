import { AUTH_MESSAGES_EN, AUTH_MESSAGES_JA } from '@/src/i18n/auth-messages';
import { DIAGNOSTICS_MESSAGES_EN, DIAGNOSTICS_MESSAGES_JA } from '@/src/i18n/diagnostics-messages';
import type { Locale } from '@/src/i18n/locale';
import {
	PROTECTED_RESOURCE_MESSAGES_EN,
	PROTECTED_RESOURCE_MESSAGES_JA,
} from '@/src/i18n/protected-resource-messages';
import { SETUP_MESSAGES_EN, SETUP_MESSAGES_JA } from '@/src/i18n/setup-messages';

/**
 * 表示文言の定義。キーは日本語版を正とし、英語版は同じキーをすべて持つことを型で保証する。
 * `{name}` 形式のプレースホルダーは translate の params で置き換える。
 */
const ja = {
	...DIAGNOSTICS_MESSAGES_JA,
	'app.name': 'Google Drive Guard',
	'page.popup.title': 'ポップアップ',
	'page.dashboard.title': 'ダッシュボード',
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
	'authSettings.title': '認証設定',
	'authSettings.description':
		'保護対象の削除や保護設定の変更を許可するときに使う認証方式を管理します。',
	'authSettings.loading': '認証設定を読み込んでいます…',
	'authSettings.loadFailed':
		'認証設定を読み込めなかったため、変更の操作を表示していません。もう一度読み込んでください。',
	'authSettings.retry': '再読み込み',
	'authSettings.processing': '処理しています…',
	'authSettings.unexpected':
		'処理を完了できなかったため、認証設定は変更されていません。時間をおいてもう一度お試しください。',
	'authSettings.password.label': '削除専用パスワード',
	'authSettings.registered': '登録済み',
	'authSettings.notRegisteredBadge': '未登録',
	'authSettings.passkey.label': 'パスキー（WebAuthn）',
	'authSettings.passkey.unavailable': '準備中',
	'authSettings.passkey.register': 'パスキーを登録',
	'authSettings.passkey.description':
		'パスキーによる認証は現在準備中です。削除専用パスワードを主な認証方式として使います。',
	'authSettings.register.title': '削除専用パスワードの登録',
	'authSettings.register.description':
		'Google アカウントや Apple ID とは別の、削除の許可にだけ使うパスワードを登録します。登録後にリカバリーコードを発行します。',
	'authSettings.register.submit': 'パスワードを登録',
	'authSettings.register.done':
		'削除専用パスワードを登録しました。表示されたリカバリーコードを控えてください。',
	'authSettings.change.title': '削除専用パスワードの変更',
	'authSettings.change.description':
		'認証方式の変更は保護を弱めうるため、現在のパスワードで本人確認してから変更します。',
	'authSettings.change.submit': '認証してパスワードを変更',
	'authSettings.change.done': '削除専用パスワードを変更しました。',
	'authSettings.currentPassword': '現在のパスワード',
	'authSettings.currentPasswordDescription': '本人確認（追加認証）に使います。',
	'authSettings.newPassword': '新しいパスワード',
	'authSettings.newPasswordDescription': '12 文字以上 128 文字以内で入力してください。',
	'authSettings.confirmPassword': '新しいパスワード（確認）',
	'authSettings.password.confirmMismatch':
		'確認用のパスワードが一致しません。同じパスワードをもう一度入力してください。',
	'authSettings.password.tooShort': 'パスワードが短すぎます。{min} 文字以上で入力してください。',
	'authSettings.password.tooLong': 'パスワードが長すぎます。{max} 文字以内で入力してください。',
	'authSettings.password.invalid': 'パスワードを入力してください。',
	'authSettings.alreadyRegistered':
		'削除専用パスワードは登録済みです。変更する場合は画面を再読み込みしてください。',
	'authSettings.notRegistered':
		'削除専用パスワードが登録されていないため、本人確認できません。先にパスワードを登録してください。',
	'authSettings.currentPasswordMismatch':
		'現在のパスワードが一致しないため、変更していません。入力し直してください。',
	'authSettings.rateLimited':
		'認証の失敗が続いたため、{seconds} 秒間は認証できません。待ってからもう一度お試しください。',
	'authSettings.rejected':
		'認証許可を確認できなかったため、変更していません。もう一度お試しください。',
	'recovery.title': 'リカバリー',
	'recovery.description':
		'リカバリーコードは、削除専用パスワードを忘れたときの再登録にだけ使えます。削除の許可には使えません。',
	'recovery.remaining': '未使用のリカバリーコード: {count} 個',
	'recovery.codes.title': 'リカバリーコードを控えてください',
	'recovery.codes.description':
		'このコードは今だけ表示されます。閉じると再表示できません。各コードは 1 回だけ使えます。安全な場所に保管してください。',
	'recovery.codes.listLabel': 'リカバリーコード（{count} 個）',
	'recovery.codes.done': '控えたので閉じる',
	'recovery.reissue.title': 'リカバリーコードの再発行',
	'recovery.reissue.description':
		'新しいコードを 10 個発行し、未使用の古いコードはすべて使えなくなります。現在のパスワードで本人確認してから再発行します。',
	'recovery.reissue.submit': '認証して再発行',
	'recovery.reissue.done':
		'リカバリーコードを再発行しました。未使用だった古いコード {count} 個は使えなくなりました。',
	'recovery.reenroll.title': 'リカバリーコードでパスワードを再登録',
	'recovery.reenroll.description':
		'削除専用パスワードを忘れた場合に、リカバリーコードを 1 つ使って新しいパスワードを登録します。',
	'recovery.reenroll.code': 'リカバリーコード',
	'recovery.reenroll.codeDescription': 'ハイフンの有無や大文字・小文字は区別しません。',
	'recovery.reenroll.submit': 'パスワードを再登録',
	'recovery.reenroll.done':
		'削除専用パスワードを再登録しました。未使用のリカバリーコードは残り {count} 個です。',
	'recovery.reenroll.codeInvalid':
		'リカバリーコードが一致しないため、再登録していません。コードを確認して入力し直してください。',
	'recovery.reenroll.codeConsumed':
		'このリカバリーコードは使用済みのため使えません。別の未使用のコードを入力してください。',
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
	'logs.delete.title': 'ログの削除',
	'logs.delete.description':
		'指定した期間のログを削除します。削除には追加認証が必要で、削除した期間・件数・日時・結果は新しいログとして記録します。',
	'logs.delete.dateDescription':
		'日時は表示中のタイムゾーン（{timeZone}）で指定します。空欄の場合はその側を制限しません。',
	'logs.delete.from': '削除する期間の開始日時',
	'logs.delete.to': '削除する期間の終了日時',
	'logs.delete.submit': 'ログを削除',
	'logs.delete.confirm': '指定した期間のログを削除します。削除したログは元に戻せません。',
	'logs.delete.confirmAll': 'すべてのログを削除します。削除したログは元に戻せません。',
	'logs.delete.execute': '削除を実行',
	'logs.delete.cancel': 'キャンセル',
	'logs.delete.invalidRange':
		'日時範囲が正しくありません。開始日時は終了日時より前にしてください。',
	'logs.delete.running': 'ログを削除しています…',
	'logs.delete.done': '{count} 件のログを削除しました。',
	'logs.delete.authRequired': 'ログの削除には追加認証が必要です。ログは削除していません。',
	'logs.delete.rejected': 'ログの削除を拒否しました。ログは削除していません。',
	'logs.delete.failed': 'ログを削除できませんでした。時間をおいてもう一度お試しください。',
	'transfer.title': '保護設定のインポート・エクスポート',
	'transfer.export.title': '保護設定のエクスポート',
	'transfer.export.description':
		'保護対象の一覧を JSON 形式で保存します。パスワードハッシュ、リカバリーコード、認証器の秘密情報、認証許可は含めません。',
	'transfer.export.run': '保護設定をエクスポート',
	'transfer.export.running': '保護設定を出力しています…',
	'transfer.export.done': '{count} 件の保護対象を {fileName} に出力しました。',
	'transfer.export.failed': '保護設定を出力できませんでした。時間をおいてもう一度お試しください。',
	'transfer.import.title': '保護設定のインポート',
	'transfer.import.description':
		'エクスポートした JSON ファイルを既存の設定に統合します。既存の保護対象は削除しません。保護範囲を縮小する内容を含む場合は追加認証が必要です。',
	'transfer.import.fileLabel': 'インポートするファイル',
	'transfer.import.run': 'インポート',
	'transfer.import.running': '保護設定をインポートしています…',
	'transfer.import.done':
		'インポートしました（追加 {added} 件、保護範囲の変更 {updated} 件、変更なし {unchanged} 件、競合のため未反映 {skipped} 件）。',
	'transfer.import.failed':
		'保護設定をインポートできませんでした。設定の一部だけが反映されている可能性があります。保護対象の一覧を確認してください。',
	'transfer.import.notApplied': 'インポートを適用しませんでした。保護設定は変更していません。',
	'transfer.import.authRequired.title': '追加認証が必要です',
	'transfer.import.authRequired.detail':
		'このファイルは {count} 件の保護対象の保護範囲を縮小するため、インポートを適用していません。追加認証のうえで再度インポートするか、ファイルの内容を確認してください。',
	'transfer.import.invalid.invalid_json':
		'JSON として読み込めませんでした。インポートは適用していません。',
	'transfer.import.invalid.invalid_format':
		'保護設定のエクスポートファイルではありません。インポートは適用していません。',
	'transfer.import.invalid.unsupported_version':
		'対応していないスキーマバージョンのファイルです。インポートは適用していません。',
	'transfer.import.invalid.invalid_schema':
		'ファイルに不正な項目が含まれています。インポートは適用していません。',
	'transfer.import.invalid.too_large':
		'ファイルが大きすぎます（上限 5 MB）。インポートは適用していません。',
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
	'logs.column.detail': '詳細',
	'logs.detail.open': '詳細',
	'logs.detail.openLabel': '{time} のログの詳細を表示',
	'logs.detail.title': 'ログ詳細',
	'logs.detail.back': 'ログ一覧に戻る',
	'logs.detail.copy': 'ログ詳細をコピー',
	'logs.detail.copied': 'ログ詳細を JSON 形式でクリップボードにコピーしました。',
	'logs.detail.copyFailed':
		'ログ詳細をコピーできませんでした。構造化データの欄を選択してコピーしてください。',
	'logs.detail.structured': '構造化データ',
	'logs.detail.error': 'エラー詳細',
	'logs.detail.errorMessage': 'エラーメッセージ',
	'logs.detail.noError': 'このログにエラー情報はありません。',
	'logs.detail.stackTrace': 'スタックトレース',
	'logs.detail.noStackTrace': 'スタックトレースは記録されていません。',
	'logs.detail.related': '関連する操作',
	'logs.detail.operationId': '操作ID',
	'logs.trace.title': '操作トレース',
	'logs.trace.description':
		'同じ Trace ID（{traceId}）のログを古い順に表示します。字下げは Span の親子関係を表します。',
	'logs.trace.noTrace': 'このログには Trace ID がないため、操作トレースを表示できません。',
	'logs.trace.loading': '操作トレースを読み込んでいます…',
	'logs.trace.loadFailed':
		'操作トレースを読み込めませんでした。ログの記録は続いています。もう一度お試しください。',
	'logs.trace.truncated': 'ログが多いため、新しい順に {count} 件までを表示しています。',
	'logs.trace.caption': '操作トレース（{count} 件）',
	'logs.trace.column.offset': '経過時間',
	'logs.trace.column.event': '処理',
	'logs.trace.offset': '+{ms} ms',
	'logs.trace.depth': '階層 {depth}',
	'logs.trace.current': '表示中のログ',
	'error.title': 'エラーが発生しました',
	'error.codeLabel': 'エラーコード',
	'notifications.title': 'エラー・警告',
	'notifications.loading': 'エラー・警告を読み込んでいます…',
	'notifications.loadFailed': 'エラー・警告の一覧を表示できません。画面を開き直してください。',
	'notifications.empty': '未解消のエラー・警告はありません。',
	'notifications.level.fatal': '重大な警告',
	'notifications.level.error': 'エラー',
	'notifications.level.warn': '警告',
	'notifications.persistent': '保護機能に影響する異常です。原因が解消するまで表示します。',
	'notifications.occurrences': '同じ原因で {count} 回発生（うち {suppressed} 回は通知を抑制）',
	'notifications.lastOccurredAt': '最終発生日時',
	...PROTECTED_RESOURCE_MESSAGES_JA,
	...SETUP_MESSAGES_JA,
} as const;

export type MessageKey = keyof typeof ja;
export type Messages = Record<MessageKey, string>;

const en: Messages = {
	...DIAGNOSTICS_MESSAGES_EN,
	'app.name': 'Google Drive Guard',
	'page.popup.title': 'Popup',
	'page.dashboard.title': 'Dashboard',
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
	'authSettings.title': 'Authentication settings',
	'authSettings.description':
		'Manage the authentication methods used to allow deleting protected items and changing protection settings.',
	'authSettings.loading': 'Loading authentication settings…',
	'authSettings.loadFailed':
		'Could not load authentication settings, so changes are not available. Please reload.',
	'authSettings.retry': 'Reload',
	'authSettings.processing': 'Processing…',
	'authSettings.unexpected':
		'The operation could not be completed, so authentication settings were not changed. Please try again later.',
	'authSettings.password.label': 'Deletion password',
	'authSettings.registered': 'Registered',
	'authSettings.notRegisteredBadge': 'Not registered',
	'authSettings.passkey.label': 'Passkey (WebAuthn)',
	'authSettings.passkey.unavailable': 'Coming soon',
	'authSettings.passkey.register': 'Register a passkey',
	'authSettings.passkey.description':
		'Passkey authentication is not available yet. The deletion password is used as the primary method.',
	'authSettings.register.title': 'Register a deletion password',
	'authSettings.register.description':
		'Register a password used only to allow deletions, separate from your Google account or Apple ID. Recovery codes are issued after registration.',
	'authSettings.register.submit': 'Register password',
	'authSettings.register.done':
		'The deletion password was registered. Write down the recovery codes shown below.',
	'authSettings.change.title': 'Change the deletion password',
	'authSettings.change.description':
		'Changing the authentication method can weaken protection, so you must verify with your current password first.',
	'authSettings.change.submit': 'Verify and change password',
	'authSettings.change.done': 'The deletion password was changed.',
	'authSettings.currentPassword': 'Current password',
	'authSettings.currentPasswordDescription':
		'Used to verify it is you (additional authentication).',
	'authSettings.newPassword': 'New password',
	'authSettings.newPasswordDescription': 'Enter 12 to 128 characters.',
	'authSettings.confirmPassword': 'New password (confirm)',
	'authSettings.password.confirmMismatch':
		'The confirmation does not match. Enter the same password again.',
	'authSettings.password.tooShort': 'The password is too short. Enter at least {min} characters.',
	'authSettings.password.tooLong': 'The password is too long. Enter at most {max} characters.',
	'authSettings.password.invalid': 'Enter a password.',
	'authSettings.alreadyRegistered':
		'A deletion password is already registered. Reload the page to change it.',
	'authSettings.notRegistered':
		'No deletion password is registered, so you cannot be verified. Register a password first.',
	'authSettings.currentPasswordMismatch':
		'The current password is incorrect, so nothing was changed. Please enter it again.',
	'authSettings.rateLimited':
		'Too many failed attempts. You cannot authenticate for {seconds} seconds. Please wait and try again.',
	'authSettings.rejected':
		'The authorization could not be confirmed, so nothing was changed. Please try again.',
	'recovery.title': 'Recovery',
	'recovery.description':
		'Recovery codes can only be used to re-register the deletion password if you forget it. They cannot be used to allow deletions.',
	'recovery.remaining': 'Unused recovery codes: {count}',
	'recovery.codes.title': 'Write down your recovery codes',
	'recovery.codes.description':
		'These codes are shown only now and cannot be displayed again after closing. Each code can be used once. Store them somewhere safe.',
	'recovery.codes.listLabel': 'Recovery codes ({count})',
	'recovery.codes.done': 'I have saved them',
	'recovery.reissue.title': 'Reissue recovery codes',
	'recovery.reissue.description':
		'Issues 10 new codes and disables all unused old codes. You must verify with your current password first.',
	'recovery.reissue.submit': 'Verify and reissue',
	'recovery.reissue.done':
		'Recovery codes were reissued. {count} unused old codes can no longer be used.',
	'recovery.reenroll.title': 'Re-register the password with a recovery code',
	'recovery.reenroll.description':
		'If you forgot the deletion password, use one recovery code to register a new password.',
	'recovery.reenroll.code': 'Recovery code',
	'recovery.reenroll.codeDescription': 'Hyphens and letter case are ignored.',
	'recovery.reenroll.submit': 'Re-register password',
	'recovery.reenroll.done':
		'The deletion password was re-registered. {count} unused recovery codes remain.',
	'recovery.reenroll.codeInvalid':
		'The recovery code does not match, so nothing was re-registered. Check the code and enter it again.',
	'recovery.reenroll.codeConsumed':
		'This recovery code has already been used. Enter a different unused code.',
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
	'logs.delete.title': 'Delete logs',
	'logs.delete.description':
		'Deletes logs in the specified period. Additional authentication is required, and the period, count, time, and result are recorded as a new log.',
	'logs.delete.dateDescription':
		'Dates use the displayed time zone ({timeZone}). Leave a field empty to leave that side unbounded.',
	'logs.delete.from': 'Delete from',
	'logs.delete.to': 'Delete until',
	'logs.delete.submit': 'Delete logs',
	'logs.delete.confirm': 'Logs in the specified period will be deleted. This cannot be undone.',
	'logs.delete.confirmAll': 'All logs will be deleted. This cannot be undone.',
	'logs.delete.execute': 'Delete',
	'logs.delete.cancel': 'Cancel',
	'logs.delete.invalidRange': 'The date range is invalid. The start must be before the end.',
	'logs.delete.running': 'Deleting logs…',
	'logs.delete.done': 'Deleted {count} log entries.',
	'logs.delete.authRequired':
		'Additional authentication is required to delete logs. No logs were deleted.',
	'logs.delete.rejected': 'Log deletion was rejected. No logs were deleted.',
	'logs.delete.failed': 'Could not delete logs. Please try again later.',
	'transfer.title': 'Import and export protection settings',
	'transfer.export.title': 'Export protection settings',
	'transfer.export.description':
		'Saves the list of protected items as JSON. Password hashes, recovery codes, authenticator secrets, and authorizations are not included.',
	'transfer.export.run': 'Export protection settings',
	'transfer.export.running': 'Exporting protection settings…',
	'transfer.export.done': 'Exported {count} protected items to {fileName}.',
	'transfer.export.failed': 'Could not export protection settings. Please try again later.',
	'transfer.import.title': 'Import protection settings',
	'transfer.import.description':
		'Merges an exported JSON file into the current settings. Existing protected items are not removed. Additional authentication is required if the file reduces protection.',
	'transfer.import.fileLabel': 'File to import',
	'transfer.import.run': 'Import',
	'transfer.import.running': 'Importing protection settings…',
	'transfer.import.done':
		'Imported ({added} added, {updated} protection scopes changed, {unchanged} unchanged, {skipped} not applied due to conflicts).',
	'transfer.import.failed':
		'Could not import protection settings. Some settings may have been applied. Please check the list of protected items.',
	'transfer.import.notApplied': 'The import was not applied. Protection settings were not changed.',
	'transfer.import.authRequired.title': 'Additional authentication required',
	'transfer.import.authRequired.detail':
		'This file reduces the protection scope of {count} protected items, so the import was not applied. Authenticate and import again, or check the contents of the file.',
	'transfer.import.invalid.invalid_json':
		'The file could not be read as JSON. Nothing was imported.',
	'transfer.import.invalid.invalid_format':
		'This is not a protection settings export file. Nothing was imported.',
	'transfer.import.invalid.unsupported_version':
		'The schema version of this file is not supported. Nothing was imported.',
	'transfer.import.invalid.invalid_schema':
		'The file contains invalid items. Nothing was imported.',
	'transfer.import.invalid.too_large': 'The file is too large (limit: 5 MB). Nothing was imported.',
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
	'logs.column.detail': 'Details',
	'logs.detail.open': 'Details',
	'logs.detail.openLabel': 'Show details of the log at {time}',
	'logs.detail.title': 'Log details',
	'logs.detail.back': 'Back to logs',
	'logs.detail.copy': 'Copy log details',
	'logs.detail.copied': 'Copied the log details to the clipboard as JSON.',
	'logs.detail.copyFailed':
		'Could not copy the log details. Select the structured data and copy it manually.',
	'logs.detail.structured': 'Structured data',
	'logs.detail.error': 'Error details',
	'logs.detail.errorMessage': 'Error message',
	'logs.detail.noError': 'This log has no error information.',
	'logs.detail.stackTrace': 'Stack trace',
	'logs.detail.noStackTrace': 'No stack trace was recorded.',
	'logs.detail.related': 'Related operation',
	'logs.detail.operationId': 'Operation ID',
	'logs.trace.title': 'Operation trace',
	'logs.trace.description':
		'Shows logs with the same Trace ID ({traceId}), oldest first. Indentation shows the parent-child relationship of spans.',
	'logs.trace.noTrace': 'This log has no Trace ID, so the operation trace cannot be shown.',
	'logs.trace.loading': 'Loading the operation trace…',
	'logs.trace.loadFailed':
		'Could not load the operation trace. Logs are still being recorded. Please try again.',
	'logs.trace.truncated': 'There are many logs, so only the newest {count} are shown.',
	'logs.trace.caption': 'Operation trace ({count} logs)',
	'logs.trace.column.offset': 'Elapsed',
	'logs.trace.column.event': 'Step',
	'logs.trace.offset': '+{ms} ms',
	'logs.trace.depth': 'Level {depth}',
	'logs.trace.current': 'Current log',
	'error.title': 'An error occurred',
	'error.codeLabel': 'Error code',
	'notifications.title': 'Errors and warnings',
	'notifications.loading': 'Loading errors and warnings…',
	'notifications.loadFailed': 'Could not show errors and warnings. Please reopen this page.',
	'notifications.empty': 'There are no unresolved errors or warnings.',
	'notifications.level.fatal': 'Critical warning',
	'notifications.level.error': 'Error',
	'notifications.level.warn': 'Warning',
	'notifications.persistent':
		'This problem affects protection. It stays shown until the cause is resolved.',
	'notifications.occurrences':
		'Occurred {count} times for the same cause ({suppressed} notifications suppressed)',
	'notifications.lastOccurredAt': 'Last occurred',
	...PROTECTED_RESOURCE_MESSAGES_EN,
	...SETUP_MESSAGES_EN,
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
