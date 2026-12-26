/**
 * 保護対象管理画面（UI-004〜006）の表示文言。messages.ts の文言定義に展開して使う。
 * キーは日本語版を正とし、英語版は同じキーをすべて持つことを型で保証する。
 */
export const PROTECTED_RESOURCE_MESSAGES_JA = {
	'protected.title': '保護対象',
	'protected.description':
		'削除の前に追加認証を求める Google Drive のファイル・フォルダ・共有ドライブを管理します。',
	'protected.loading': '保護対象を読み込んでいます…',
	'protected.loadFailed':
		'保護対象を読み込めなかったため、一覧を表示できません。保護設定は変更されていません。もう一度お試しください。',
	'protected.retry': '再読み込み',
	'protected.add': '保護対象を登録',
	'protected.none': '—',
	'protected.filter.title': '検索条件',
	'protected.filter.keyword': 'フリーワード',
	'protected.filter.keywordDescription':
		'表示名、リソースID、アカウントのメールアドレスの一部で検索します。',
	'protected.filter.type': '種別',
	'protected.filter.account': 'アカウント',
	'protected.filter.mode': '保護方式',
	'protected.filter.any': 'すべて',
	'protected.filter.clear': '条件をクリア',
	'protected.count': '{count} 件を表示しています（登録数 {total} 件）。',
	'protected.empty': '保護対象はまだ登録されていません。',
	'protected.noMatch': '条件に一致する保護対象はありません。',
	'protected.table.caption': '保護対象一覧',
	'protected.column.name': '名前',
	'protected.column.type': '種別',
	'protected.column.account': 'アカウント',
	'protected.column.mode': '保護方式',
	'protected.column.status': '確認状態',
	'protected.column.lastVerified': '最終確認日時',
	'protected.column.detail': '詳細',
	'protected.detail.open': '詳細',
	'protected.detail.openLabel': '「{name}」の詳細を表示',
	'protected.type.file': 'ファイル',
	'protected.type.folder': 'フォルダ',
	'protected.type.drive': '共有ドライブ',
	'protected.mode.self': '単体（指定した対象のみ）',
	'protected.mode.recursive': '階層（配下をすべて含む）',
	'protected.status.verified': '確認済み',
	'protected.status.unknown': '未確認',
	'protected.status.unavailable': '確認できません',
	'protected.neverVerified': 'まだ確認されていません',
	'protected.unknownAccount': '不明なアカウント（{id}）',
	'protected.selection.title': '選択中の項目を保護',
	'protected.selection.description':
		'Google Drive で選択しているファイルやフォルダを、保護対象に登録します。',
	'protected.selection.read': '選択中の項目を読み取る',
	'protected.selection.reread': 'もう一度読み取る',
	'protected.selection.loading': '選択中の項目を読み取っています…',
	'protected.selection.account': 'アカウント: {email}',
	'protected.selection.submit': '{count} 件を登録する',
	'protected.selection.typeOf': '「{name}」の種別',
	'protected.selection.typeUnknown':
		'種別を画面から確認できませんでした。フォルダをファイルとして登録すると、中身は保護されません。',
	'protected.selection.typePlaceholder': '選択してください',
	'protected.selection.typeMissing': '種別を選ぶと登録できます。',
	'protected.selection.modeOf': '「{name}」の保護方式',
	'protected.selection.shortcut':
		'ショートカットは登録できません。保護したい元のファイルやフォルダを選択してください。',
	'protected.selection.ancestors.PARTIAL':
		'上位フォルダの情報を一部しか取得できませんでした。取得できなかった上位フォルダごと削除された場合は、検知できないことがあります。',
	'protected.selection.ancestors.NONE':
		'この画面では上位フォルダの情報を取得できません。上位フォルダごと削除された場合は、検知できないことがあります。フォルダを開いた画面で選択し直すと取得できる場合があります。',
	'protected.selection.unavailable.UNREACHABLE':
		'Google Drive の画面を読み取れません。Google Drive のタブで開いてください。Google Drive のタブの場合は、ページを再読み込みしてからもう一度お試しください。',
	'protected.selection.unavailable.NO_TARGETS':
		'選択中の項目がありません。Google Drive で保護したいファイルやフォルダを選択してから、もう一度読み取ってください。',
	'protected.selection.unavailable.INVALID_TARGET':
		'選択中の項目を正しく読み取れなかったため、登録できません。ページを再読み込みしてからもう一度お試しください。',
	'protected.selection.unavailable.ACCOUNT_UNRESOLVED':
		'操作中の Google アカウントを確認できないため、登録できません。ページを再読み込みしてからもう一度お試しください。',
	'protected.selection.failed':
		'処理を完了できませんでした。登録されたかどうかは、もう一度読み取ると確認できます。',
	'protected.selection.result.REGISTERED': '「{name}」を保護対象に登録しました。',
	'protected.selection.result.DUPLICATE': '「{name}」は既に登録されています。',
	'protected.selection.result.FAILED': '「{name}」を登録できませんでした。保護されていません。',
	'protected.register.title': '保護対象の登録',
	'protected.register.description':
		'Google Drive のファイル・フォルダ・共有ドライブを開いたときの URL を入力して登録します。',
	'protected.register.url': 'Google Drive の URL',
	'protected.register.urlDescription':
		'例: https://drive.google.com/drive/folders/… または https://drive.google.com/file/d/…',
	'protected.register.urlError.INVALID_URL':
		'URL として読み取れません。ブラウザのアドレス欄の URL をそのまま貼り付けてください。',
	'protected.register.urlError.UNSUPPORTED_HOST':
		'Google Drive（drive.google.com）または Google ドキュメント（docs.google.com）の https の URL を入力してください。',
	'protected.register.urlError.UNSUPPORTED_PATH':
		'この URL からはリソースを特定できません。フォルダやファイルを開いた画面の URL を入力してください。',
	'protected.register.resourceId': '読み取ったリソースID: {id}',
	'protected.register.type': '種別',
	'protected.register.typeDescription':
		'フォルダと共有ドライブは URL の形式が同じため、どちらかを選んでください。',
	'protected.register.mode': '保護方式',
	'protected.register.account': 'Google アカウント',
	'protected.register.accountDescription': 'このリソースが属するアカウントを選びます。',
	'protected.register.noAccounts':
		'識別済みの Google アカウントがありません。Google Drive を開くとアカウントが識別され、登録できるようになります。',
	'protected.register.name': '表示名（任意）',
	'protected.register.nameDescription':
		'一覧で見分けるための名前です。省略するとリソースIDを表示します。',
	'protected.register.unverifiedNote':
		'URL から登録した対象は「未確認」として登録されます。Google Drive 上で表示された時点で、種別とアカウントの確認と祖先フォルダ情報の記録を行います。',
	'protected.register.submit': '登録する',
	'protected.register.cancel': 'キャンセル',
	'protected.register.registered':
		'「{name}」を未確認として登録しました。Google Drive 上で表示された時点で確認と祖先フォルダ情報の記録を行います。',
	'protected.register.duplicate': 'この対象は既に登録されています。',
	'protected.register.showExisting': '登録済みの保護対象を表示',
	'protected.detail.title': '保護対象の詳細',
	'protected.detail.back': '保護対象一覧に戻る',
	'protected.detail.name': '名前',
	'protected.detail.resourceId': 'リソースID',
	'protected.detail.type': '種別',
	'protected.detail.account': 'アカウント',
	'protected.detail.mode': '保護方式',
	'protected.detail.status': '確認状態',
	'protected.detail.lastVerified': '最終確認日時',
	'protected.detail.createdAt': '登録日時',
	'protected.detail.updatedAt': '更新日時',
	'protected.detail.ancestors': '祖先フォルダ情報',
	'protected.detail.openInDrive': 'Google Drive で開く（新しいタブ）',
	'protected.ancestors.complete': '記録済み（{count} 件）',
	'protected.ancestors.incomplete': '一部のみ記録（{count} 件）',
	'protected.ancestors.notRecorded': '未記録',
	'protected.issues.title': '保護判定に関する状態',
	'protected.issues.none': '保護判定に影響する問題は見つかっていません。',
	'protected.issue.UNVERIFIED':
		'Google Drive 上でまだ確認していません。Drive でこの対象を表示すると、確認と祖先フォルダ情報の記録を行います。',
	'protected.issue.UNAVAILABLE':
		'Google Drive 上で確認できません。アクセス権がなくなったか、削除された可能性があります。保護設定は自動では解除しません。',
	'protected.issue.ANCESTORS_NOT_RECORDED':
		'祖先フォルダの情報が記録されていません。上位フォルダを削除するときに影響を判定できず、判定不能として操作を止める場合があります。',
	'protected.issue.ANCESTORS_INCOMPLETE':
		'祖先フォルダの情報が一部しか記録されていません。上位フォルダを削除するときに判定不能として操作を止める場合があります。',
	'protected.modeChange.title': '保護方式の変更',
	'protected.modeChange.submit': '保護方式を変更',
	'protected.modeChange.fixed': 'この種別の保護方式は変更できません。',
	'protected.modeChange.reduceNote': '階層から単体への変更は保護を弱めるため、追加認証が必要です。',
	'protected.modeChange.updated': '保護方式を変更しました。',
	'protected.remove.title': '保護の解除',
	'protected.remove.description':
		'解除すると、この対象を削除するときに追加認証を求めなくなります。解除には追加認証が必要です。',
	'protected.remove.submit': '保護を解除',
	'protected.remove.removed': '「{name}」の保護を解除しました。',
	'protected.change.saving': '変更を保存しています…',
	'protected.change.authRequired': '保護を弱める変更のため、追加認証を行います。',
	'protected.change.authUnavailable': '追加認証を開始できなかったため、変更していません。',
	'protected.change.authCancelled': '追加認証が完了しなかったため、変更していません。',
	'protected.change.rejected': '変更は適用されていません。もう一度お試しください。',
	'protected.change.failed':
		'変更を保存できなかったため、保護設定は変更されていません。時間をおいてもう一度お試しください。',
	'protected.change.notFound':
		'対象の保護対象が見つかりませんでした。一覧を最新の状態に更新しました。',
} as const;

export const PROTECTED_RESOURCE_MESSAGES_EN: Record<
	keyof typeof PROTECTED_RESOURCE_MESSAGES_JA,
	string
> = {
	'protected.title': 'Protected resources',
	'protected.description':
		'Manage the Google Drive files, folders, and shared drives that require additional authentication before deletion.',
	'protected.loading': 'Loading protected resources…',
	'protected.loadFailed':
		'Could not load protected resources, so the list cannot be shown. Protection settings were not changed. Please try again.',
	'protected.retry': 'Reload',
	'protected.add': 'Add protected resource',
	'protected.none': '—',
	'protected.filter.title': 'Search conditions',
	'protected.filter.keyword': 'Keyword',
	'protected.filter.keywordDescription':
		'Searches display names, resource IDs, and account email addresses by partial match.',
	'protected.filter.type': 'Type',
	'protected.filter.account': 'Account',
	'protected.filter.mode': 'Protection mode',
	'protected.filter.any': 'All',
	'protected.filter.clear': 'Clear conditions',
	'protected.count': 'Showing {count} of {total} protected resources.',
	'protected.empty': 'No protected resources have been added yet.',
	'protected.noMatch': 'No protected resources match the conditions.',
	'protected.table.caption': 'Protected resources',
	'protected.column.name': 'Name',
	'protected.column.type': 'Type',
	'protected.column.account': 'Account',
	'protected.column.mode': 'Protection mode',
	'protected.column.status': 'Verification',
	'protected.column.lastVerified': 'Last verified',
	'protected.column.detail': 'Details',
	'protected.detail.open': 'Details',
	'protected.detail.openLabel': 'Show details of "{name}"',
	'protected.type.file': 'File',
	'protected.type.folder': 'Folder',
	'protected.type.drive': 'Shared drive',
	'protected.mode.self': 'Single (this item only)',
	'protected.mode.recursive': 'Hierarchy (including everything inside)',
	'protected.status.verified': 'Verified',
	'protected.status.unknown': 'Unverified',
	'protected.status.unavailable': 'Unavailable',
	'protected.neverVerified': 'Not verified yet',
	'protected.unknownAccount': 'Unknown account ({id})',
	'protected.selection.title': 'Protect selected items',
	'protected.selection.description':
		'Add the files and folders selected in Google Drive as protected resources.',
	'protected.selection.read': 'Read selected items',
	'protected.selection.reread': 'Read again',
	'protected.selection.loading': 'Reading the selected items…',
	'protected.selection.account': 'Account: {email}',
	'protected.selection.submit': 'Add {count} item(s)',
	'protected.selection.typeOf': 'Type of "{name}"',
	'protected.selection.typeUnknown':
		'The type could not be confirmed on the page. If a folder is added as a file, its contents are not protected.',
	'protected.selection.typePlaceholder': 'Select a type',
	'protected.selection.typeMissing': 'Select the type to continue.',
	'protected.selection.modeOf': 'Protection mode of "{name}"',
	'protected.selection.shortcut':
		'Shortcuts cannot be added. Select the original file or folder instead.',
	'protected.selection.ancestors.PARTIAL':
		'Only some of the parent folders could be read. Deletion of a parent folder that could not be read may go undetected.',
	'protected.selection.ancestors.NONE':
		'Parent folders cannot be read on this page. Deletion of a parent folder may go undetected. Selecting the item from inside its folder may allow them to be read.',
	'protected.selection.unavailable.UNREACHABLE':
		'The Google Drive page could not be read. Open this from a Google Drive tab. If this is a Google Drive tab, reload the page and try again.',
	'protected.selection.unavailable.NO_TARGETS':
		'Nothing is selected. Select the files or folders to protect in Google Drive, then read again.',
	'protected.selection.unavailable.INVALID_TARGET':
		'The selected items could not be read correctly, so they cannot be added. Reload the page and try again.',
	'protected.selection.unavailable.ACCOUNT_UNRESOLVED':
		'The current Google account could not be confirmed, so the items cannot be added. Reload the page and try again.',
	'protected.selection.failed':
		'The request could not be completed. Read again to check whether the items were added.',
	'protected.selection.result.REGISTERED': 'Added "{name}" as a protected resource.',
	'protected.selection.result.DUPLICATE': '"{name}" has already been added.',
	'protected.selection.result.FAILED': '"{name}" could not be added. It is not protected.',
	'protected.register.title': 'Add a protected resource',
	'protected.register.description':
		'Enter the URL shown when you open a Google Drive file, folder, or shared drive.',
	'protected.register.url': 'Google Drive URL',
	'protected.register.urlDescription':
		'For example: https://drive.google.com/drive/folders/… or https://drive.google.com/file/d/…',
	'protected.register.urlError.INVALID_URL':
		'This cannot be read as a URL. Paste the URL from the browser address bar as is.',
	'protected.register.urlError.UNSUPPORTED_HOST':
		'Enter an https URL of Google Drive (drive.google.com) or Google Docs (docs.google.com).',
	'protected.register.urlError.UNSUPPORTED_PATH':
		'The resource cannot be identified from this URL. Enter the URL shown when the folder or file is open.',
	'protected.register.resourceId': 'Resource ID read from the URL: {id}',
	'protected.register.type': 'Type',
	'protected.register.typeDescription':
		'Folders and shared drives have the same URL format, so choose one of them.',
	'protected.register.mode': 'Protection mode',
	'protected.register.account': 'Google account',
	'protected.register.accountDescription': 'Choose the account this resource belongs to.',
	'protected.register.noAccounts':
		'No Google account has been identified. Open Google Drive so that the account is identified, and then add the resource.',
	'protected.register.name': 'Display name (optional)',
	'protected.register.nameDescription':
		'A name to tell resources apart in the list. If omitted, the resource ID is shown.',
	'protected.register.unverifiedNote':
		'Resources added from a URL are added as "Unverified". When the resource is shown in Google Drive, its type and account are verified and its ancestor folders are recorded.',
	'protected.register.submit': 'Add',
	'protected.register.cancel': 'Cancel',
	'protected.register.registered':
		'Added "{name}" as unverified. It will be verified and its ancestor folders recorded when it is shown in Google Drive.',
	'protected.register.duplicate': 'This resource has already been added.',
	'protected.register.showExisting': 'Show the existing protected resource',
	'protected.detail.title': 'Protected resource details',
	'protected.detail.back': 'Back to protected resources',
	'protected.detail.name': 'Name',
	'protected.detail.resourceId': 'Resource ID',
	'protected.detail.type': 'Type',
	'protected.detail.account': 'Account',
	'protected.detail.mode': 'Protection mode',
	'protected.detail.status': 'Verification',
	'protected.detail.lastVerified': 'Last verified',
	'protected.detail.createdAt': 'Added',
	'protected.detail.updatedAt': 'Updated',
	'protected.detail.ancestors': 'Ancestor folders',
	'protected.detail.openInDrive': 'Open in Google Drive (new tab)',
	'protected.ancestors.complete': 'Recorded ({count})',
	'protected.ancestors.incomplete': 'Partially recorded ({count})',
	'protected.ancestors.notRecorded': 'Not recorded',
	'protected.issues.title': 'Protection evaluation status',
	'protected.issues.none': 'No problems affecting protection evaluation were found.',
	'protected.issue.UNVERIFIED':
		'Not verified in Google Drive yet. Show this resource in Drive to verify it and record its ancestor folders.',
	'protected.issue.UNAVAILABLE':
		'Cannot be verified in Google Drive. Access may have been lost or the resource may have been deleted. The protection is not removed automatically.',
	'protected.issue.ANCESTORS_NOT_RECORDED':
		'Ancestor folders are not recorded. When a parent folder is deleted, the impact may not be determinable and the operation may be stopped as undeterminable.',
	'protected.issue.ANCESTORS_INCOMPLETE':
		'Only some ancestor folders are recorded. When a parent folder is deleted, the operation may be stopped as undeterminable.',
	'protected.modeChange.title': 'Change protection mode',
	'protected.modeChange.submit': 'Change protection mode',
	'protected.modeChange.fixed': 'The protection mode of this type cannot be changed.',
	'protected.modeChange.reduceNote':
		'Changing from hierarchy to single weakens protection, so additional authentication is required.',
	'protected.modeChange.updated': 'Changed the protection mode.',
	'protected.remove.title': 'Remove protection',
	'protected.remove.description':
		'After removal, deleting this resource no longer requires additional authentication. Removal requires additional authentication.',
	'protected.remove.submit': 'Remove protection',
	'protected.remove.removed': 'Removed the protection of "{name}".',
	'protected.change.saving': 'Saving the change…',
	'protected.change.authRequired':
		'This change weakens protection, so additional authentication is required.',
	'protected.change.authUnavailable':
		'Additional authentication could not be started, so nothing was changed.',
	'protected.change.authCancelled':
		'Additional authentication was not completed, so nothing was changed.',
	'protected.change.rejected': 'The change was not applied. Please try again.',
	'protected.change.failed':
		'Could not save the change, so the protection settings were not changed. Please try again later.',
	'protected.change.notFound': 'The protected resource was not found. The list has been refreshed.',
};
