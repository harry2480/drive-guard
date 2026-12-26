/**
 * 追加認証画面（UI-007）の表示文言。messages.ts の文言定義に展開して使う。
 * キーは日本語版を正とし、英語版は同じキーをすべて持つことを型で保証する。
 */
export const AUTH_MESSAGES_JA = {
	'auth.description':
		'Google Drive で保護対象に関わる操作が検知されました。内容を確認し、実行してよい場合だけ認証してください。',
	'auth.loading': '認証要求を読み込んでいます…',
	'auth.loadFailed':
		'認証要求を読み込めなかったため、操作は許可していません。キャンセルして Google Drive で操作をやり直してください。',
	'auth.details.title': '操作の内容',
	'auth.field.operation': '操作種別',
	'auth.field.targets': '対象リソース',
	'auth.field.totalCount': '対象リソース数',
	'auth.field.protectedCount': '保護対象数',
	'auth.field.account': 'Google アカウント',
	'auth.field.drive': '所属ドライブ',
	'auth.field.rules': '適用される保護ルール',
	'auth.field.authMethod': '認証方式',
	'auth.field.impact': '操作による影響',
	'auth.count': '{count} 件',
	'auth.targets.more': 'ほか {count} 件',
	'auth.target.protected': '保護対象',
	'auth.target.possiblyProtected': '保護対象の可能性',
	'auth.folderUnobservable':
		'この画面では所属フォルダを確認できないため、保護対象を含む可能性があります。保護されたフォルダの中にないことを確認してから認証してください。',
	'auth.field.possiblyProtectedCount': '保護対象の可能性がある数',
	'auth.rules.unknown': '所属フォルダを確認できないため特定できません',
	'auth.drive.MY_DRIVE': 'マイドライブ',
	'auth.drive.SHARED_DRIVE': '共有ドライブ「{name}」',
	'auth.drive.SHARED_DRIVE_UNNAMED': '共有ドライブ',
	'auth.drive.UNKNOWN': '判定できませんでした',
	'auth.rule.item': '{name}（{basis}・{mode}）',
	'auth.rule.DIRECT': '直接保護',
	'auth.rule.INHERITED': '上位フォルダの保護を継承',
	'auth.rule.DESCENDANT': '配下にある保護対象',
	'auth.rule.mode.self': 'このリソースのみ',
	'auth.rule.mode.recursive': '配下を含む',
	'auth.method.password': '削除専用パスワード',
	'auth.operation.TRASH': 'ゴミ箱に移動',
	'auth.operation.PERMANENT_DELETE': '完全に削除',
	'auth.operation.EMPTY_TRASH': 'ゴミ箱を空にする',
	'auth.operation.DELETE_SHARED_DRIVE': '共有ドライブを削除',
	'auth.operation.MOVE': '移動',
	'auth.operation.TRANSFER_OWNERSHIP': 'オーナー権限の移転',
	'auth.operation.REMOVE_PROTECTION': '保護の解除',
	'auth.operation.REDUCE_PROTECTION': '保護範囲の縮小',
	'auth.operation.CHANGE_AUTH': '認証設定の変更',
	'auth.operation.RESET_CONFIG': '設定の初期化',
	'auth.operation.DELETE_LOGS': 'ログの削除',
	'auth.impact.TRASH': '対象をゴミ箱に移動します。完全に削除されるまでは、ゴミ箱から復元できます。',
	'auth.impact.PERMANENT_DELETE': '対象を完全に削除します。',
	'auth.impact.EMPTY_TRASH': 'ゴミ箱にあるアイテムをすべて完全に削除します。',
	'auth.impact.DELETE_SHARED_DRIVE': '共有ドライブを削除します。',
	'auth.impact.MOVE': '対象を移動します。移動先によっては保護が弱まるか、保護の対象外になります。',
	'auth.impact.TRANSFER_OWNERSHIP':
		'対象のオーナーを変更します。変更後は、このアカウントで削除を制御できなくなる場合があります。',
	'auth.impact.REMOVE_PROTECTION':
		'保護を解除します。解除後は追加認証なしで削除できるようになります。',
	'auth.impact.REDUCE_PROTECTION':
		'保護範囲を縮小します。保護の対象外になったリソースは追加認証なしで削除できるようになります。',
	'auth.impact.CHANGE_AUTH': '追加認証の設定を変更します。',
	'auth.impact.RESET_CONFIG': '設定を初期化します。保護設定が失われます。',
	'auth.impact.DELETE_LOGS': 'ログを削除します。削除したログは復元できません。',
	'auth.irreversible':
		'完全に削除したアイテムはゴミ箱に残らないため、復元が困難になります。対象をよく確認してください。',
	'auth.affected.title': '間接的に影響を受ける保護対象',
	'auth.password.label': '削除専用パスワード',
	'auth.password.description':
		'認証に成功すると、この操作を1回だけ許可します。パスワードは拡張機能の外へ送信しません。',
	'auth.password.required': 'パスワードを入力してください。',
	'auth.submit': '認証して操作を許可',
	'auth.submitting': '認証しています…',
	'auth.cancel': 'キャンセル',
	'auth.cancelHint':
		'キャンセルするか、この画面を閉じると、操作は実行されません。Esc キーでもキャンセルできます。',
	'auth.result.failed': 'パスワードが一致しません。もう一度入力するか、キャンセルしてください。',
	'auth.result.notRegistered':
		'削除専用パスワードが登録されていないため認証できません。キャンセルし、設定画面で登録してから操作をやり直してください。',
	'auth.result.rateLimited':
		'認証の失敗が続いたため、約 {seconds} 秒間は認証できません。待ってから再試行するか、キャンセルしてください。',
	'auth.result.expired':
		'この認証要求は無効になったため、操作は許可していません。Google Drive で操作をやり直してください。',
	'auth.result.error':
		'認証を完了できなかったため、操作は許可していません。もう一度お試しいただくか、キャンセルしてください。',
	'auth.result.authorized':
		'認証しました。この操作を1回だけ許可しました。Google Drive の画面に戻ってください。',
	'auth.result.cancelled': '操作をキャンセルしました。操作は実行されません。',
	'auth.close': '画面を閉じる',
} as const;

export type AuthMessageKey = keyof typeof AUTH_MESSAGES_JA;

export const AUTH_MESSAGES_EN: Record<AuthMessageKey, string> = {
	'auth.description':
		'An operation involving a protected item was detected in Google Drive. Review it and authenticate only if it should proceed.',
	'auth.loading': 'Loading the authentication request…',
	'auth.loadFailed':
		'Could not load the authentication request, so the operation has not been allowed. Cancel and try the operation again in Google Drive.',
	'auth.details.title': 'Operation details',
	'auth.field.operation': 'Operation',
	'auth.field.targets': 'Target items',
	'auth.field.totalCount': 'Number of items',
	'auth.field.protectedCount': 'Protected items',
	'auth.field.account': 'Google account',
	'auth.field.drive': 'Drive',
	'auth.field.rules': 'Protection rules applied',
	'auth.field.authMethod': 'Authentication method',
	'auth.field.impact': 'Impact of the operation',
	'auth.count': '{count}',
	'auth.targets.more': 'and {count} more',
	'auth.target.protected': 'Protected',
	'auth.target.possiblyProtected': 'Possibly protected',
	'auth.folderUnobservable':
		'The containing folder cannot be determined on this screen, so the operation may include protected items. Authenticate only after confirming the items are not inside a protected folder.',
	'auth.field.possiblyProtectedCount': 'Possibly protected items',
	'auth.rules.unknown': 'Cannot be determined because the containing folder is unknown',
	'auth.drive.MY_DRIVE': 'My Drive',
	'auth.drive.SHARED_DRIVE': 'Shared drive "{name}"',
	'auth.drive.SHARED_DRIVE_UNNAMED': 'Shared drive',
	'auth.drive.UNKNOWN': 'Could not be determined',
	'auth.rule.item': '{name} ({basis}, {mode})',
	'auth.rule.DIRECT': 'Protected directly',
	'auth.rule.INHERITED': 'Inherited from a parent folder',
	'auth.rule.DESCENDANT': 'Protected item inside the target',
	'auth.rule.mode.self': 'This item only',
	'auth.rule.mode.recursive': 'Including contents',
	'auth.method.password': 'Deletion password',
	'auth.operation.TRASH': 'Move to trash',
	'auth.operation.PERMANENT_DELETE': 'Delete permanently',
	'auth.operation.EMPTY_TRASH': 'Empty trash',
	'auth.operation.DELETE_SHARED_DRIVE': 'Delete shared drive',
	'auth.operation.MOVE': 'Move',
	'auth.operation.TRANSFER_OWNERSHIP': 'Transfer ownership',
	'auth.operation.REMOVE_PROTECTION': 'Remove protection',
	'auth.operation.REDUCE_PROTECTION': 'Reduce protection scope',
	'auth.operation.CHANGE_AUTH': 'Change authentication settings',
	'auth.operation.RESET_CONFIG': 'Reset settings',
	'auth.operation.DELETE_LOGS': 'Delete logs',
	'auth.impact.TRASH':
		'The items will be moved to the trash. They can be restored from the trash until they are deleted permanently.',
	'auth.impact.PERMANENT_DELETE': 'The items will be deleted permanently.',
	'auth.impact.EMPTY_TRASH': 'All items in the trash will be deleted permanently.',
	'auth.impact.DELETE_SHARED_DRIVE': 'The shared drive will be deleted.',
	'auth.impact.MOVE':
		'The items will be moved. Depending on the destination, their protection may be weakened or removed.',
	'auth.impact.TRANSFER_OWNERSHIP':
		'The owner of the items will change. This account may no longer be able to control their deletion.',
	'auth.impact.REMOVE_PROTECTION':
		'Protection will be removed. The items can then be deleted without additional authentication.',
	'auth.impact.REDUCE_PROTECTION':
		'The protection scope will be reduced. Items that are no longer protected can be deleted without additional authentication.',
	'auth.impact.CHANGE_AUTH': 'The additional authentication settings will be changed.',
	'auth.impact.RESET_CONFIG': 'Settings will be reset, and protection settings will be lost.',
	'auth.impact.DELETE_LOGS': 'Logs will be deleted. Deleted logs cannot be restored.',
	'auth.irreversible':
		'Permanently deleted items do not stay in the trash, so restoring them will be difficult. Check the items carefully.',
	'auth.affected.title': 'Protected items affected indirectly',
	'auth.password.label': 'Deletion password',
	'auth.password.description':
		'If authentication succeeds, this operation is allowed once. The password is not sent outside the extension.',
	'auth.password.required': 'Enter the password.',
	'auth.submit': 'Authenticate and allow',
	'auth.submitting': 'Authenticating…',
	'auth.cancel': 'Cancel',
	'auth.cancelHint':
		'If you cancel or close this page, the operation will not run. You can also press Esc to cancel.',
	'auth.result.failed': 'The password is incorrect. Enter it again, or cancel.',
	'auth.result.notRegistered':
		'No deletion password is registered, so authentication is not possible. Cancel, register one in the settings, and try the operation again.',
	'auth.result.rateLimited':
		'Too many failed attempts. Authentication is unavailable for about {seconds} seconds. Wait and try again, or cancel.',
	'auth.result.expired':
		'This authentication request is no longer valid, so the operation has not been allowed. Try the operation again in Google Drive.',
	'auth.result.error':
		'Authentication could not be completed, so the operation has not been allowed. Try again, or cancel.',
	'auth.result.authorized':
		'Authenticated. This operation is allowed once. Return to Google Drive.',
	'auth.result.cancelled': 'The operation was cancelled and will not run.',
	'auth.close': 'Close this page',
};
