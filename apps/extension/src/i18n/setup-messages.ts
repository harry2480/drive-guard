/**
 * 初期セットアップ画面（UI-001）の表示文言。messages.ts の文言定義に展開して使う。
 * キーは日本語版を正とし、英語版は同じキーをすべて持つことを型で保証する。
 */
export const SETUP_MESSAGES_JA = {
	'page.setup.title': '初期セットアップ',
	'setup.loading': '初期セットアップの状態を読み込んでいます…',
	'setup.loadFailed':
		'初期セットアップの状態を読み込めなかったため、セットアップを開始できません。保護機能は有効になっていません。もう一度お試しください。',
	'setup.retry': '再読み込み',
	'setup.processing': '処理しています…',
	'setup.progress.label': 'セットアップの工程',
	'setup.progress.current': '工程 {current} / {total}',
	'setup.progress.done': '完了',
	'setup.progress.notDone': '未完了',
	'setup.resumed': '前回の続きから再開しました。',
	'setup.next': '次へ',
	'setup.interrupt': '中断する',
	'setup.interruptFailed':
		'中断を保存できませんでした。このまま閉じると、次回は保存済みの工程から再開します。',
	'setup.interrupted.title': 'セットアップを中断しました',
	'setup.interrupted.description':
		'ここまでの工程は保存されています。セットアップが完了するまで、保護機能は有効（ACTIVE）になりません。',
	'setup.resume': '続きから再開',
	'setup.completed.title': '初期セットアップは完了しています',
	'setup.completed.description':
		'保護対象の追加や認証設定の変更は、設定画面から行えます。拡張機能の状態はポップアップで確認できます。',
	'setup.notActiveNotice':
		'セットアップがすべて完了するまで、保護機能は有効（ACTIVE）になりません。',
	'setup.step.OVERVIEW': '製品概要と保護範囲',
	'setup.step.UNSUPPORTED_PATHS': '保護できない操作経路と制約',
	'setup.step.ACCOUNT': '操作するアカウントの確認',
	'setup.step.AUTH_METHOD': '認証方式の登録',
	'setup.step.RECOVERY_CODES': 'リカバリーコードの発行',
	'setup.step.PROTECTED_RESOURCES': '保護対象の登録',
	'setup.step.PROTECTION_CHECK': '保護機能の動作確認',
	'setup.step.LOG_CHECK': 'ログ保存の動作確認',
	'setup.overview.description':
		'Google Drive Guard は、Google Drive で保護対象に関わる削除操作を検知し、実行する前に追加認証を求める拡張機能です。',
	'setup.overview.scope':
		'拡張機能が正常に動作しており、対応済みと確認されたブラウザ上の操作経路に対して、追加認証による削除保護を提供します。',
	'setup.overview.notReplacement':
		'Google Drive のサーバー側のアクセス制御を置き換えるものではありません。保護対象の共有設定・権限は Google Drive で管理してください。',
	'setup.overview.local':
		'設定・ログ・認証情報はこの端末の中だけに保存し、外部のサーバーには送信しません。',
	'setup.unsupported.description': '次の経路による削除は保護できません。',
	'setup.unsupported.notInstalled': '拡張機能がインストールされていないブラウザ',
	'setup.unsupported.disabled': '拡張機能が無効化されたブラウザ、アンインストール後',
	'setup.unsupported.mobile': 'Google Drive のスマートフォンアプリ',
	'setup.unsupported.desktop': 'Finder・エクスプローラー、Google Drive for desktop、外部 API',
	'setup.unsupported.others':
		'他の利用者による削除、Google 側の自動削除、組織の保持ポリシーによる削除',
	'setup.unsupported.unknown': '未知の Google Drive の操作経路',
	'setup.unsupported.unobservedMove':
		'拡張機能が観測していない間に移動された保護対象・上位フォルダに対する間接的な削除（祖先情報の更新前）',
	'setup.unsupported.intentional': '悪意のある利用者による意図的な保護の回避',
	'setup.constraints.title': '認証とログの制約',
	'setup.constraints.auth':
		'認証は削除専用パスワードで行います。Apple ID や Google アカウントのパスワードを検証することはできません。',
	'setup.constraints.log':
		'ブラウザの強制終了やストレージの破損などで、終了直前のログを保存できない場合があります。拡張機能が検知できなかった操作はログに残りません。',
	'setup.unsupported.acknowledge': '理解して次へ',
	'setup.account.description':
		'保護対象は Google アカウントごとに管理します。Google Drive を開いたときに画面から識別したアカウントを表示しています。',
	'setup.account.loading': '識別済みのアカウントを読み込んでいます…',
	'setup.account.loadFailed':
		'識別済みのアカウントを読み込めませんでした。もう一度確認してください。',
	'setup.account.none':
		'識別済みのアカウントはまだありません。操作する Google アカウントで Google Drive を開いてから、「再確認」を押してください。',
	'setup.account.listLabel': '識別済みの Google アカウント',
	'setup.account.recheck': '再確認',
	'setup.account.confirm': 'このアカウントで操作することを確認して次へ',
	'setup.auth.description':
		'保護対象の削除や保護設定の変更を許可するときに使う、削除専用パスワードを登録します。Google アカウントや Apple ID とは別のパスワードにしてください。',
	'setup.auth.loading': '認証設定を読み込んでいます…',
	'setup.auth.loadFailed': '認証設定を読み込めませんでした。もう一度お試しください。',
	'setup.auth.registered': '削除専用パスワードは登録済みです。',
	'setup.auth.submit': 'パスワードを登録して次へ',
	'setup.recovery.description':
		'パスワードを忘れたときに再登録するためのリカバリーコードです。1つにつき1回だけ使えます。',
	'setup.recovery.notShown':
		'リカバリーコードは発行時にだけ表示されます。控えていない場合は、現在のパスワードで本人確認して再発行してください。',
	'setup.recovery.alreadySaved': '控え済みなので次へ',
	'setup.resources.description':
		'削除の前に追加認証を求めるファイル・フォルダ・共有ドライブを1件以上登録してください。後から設定画面で追加・変更できます。',
	'setup.protectionCheck.description':
		'拡張機能の状態と、登録した保護対象が保護対象として判定されることを確認します。Google Drive のファイルは変更しません。',
	'setup.logCheck.description':
		'確認用のログを1件記録し、保存先から読み戻せることを確認します。確認できるとセットアップが完了します。',
	'setup.check.run': '動作を確認',
	'setup.done': 'セットアップが完了しました。保護機能が有効になります。',
	'setup.failure.NOT_CURRENT_STEP':
		'この工程はまだ実行できません。画面を再読み込みして、表示されている工程から続けてください。',
	'setup.failure.NO_IDENTIFIED_ACCOUNT':
		'識別済みのアカウントがありません。操作する Google アカウントで Google Drive を開いてから、もう一度確認してください。',
	'setup.failure.PASSWORD_NOT_REGISTERED':
		'削除専用パスワードが登録されていません。パスワードを登録してから次へ進んでください。',
	'setup.failure.NO_RECOVERY_CODES':
		'未使用のリカバリーコードがありません。再発行してから次へ進んでください。',
	'setup.failure.NO_PROTECTED_RESOURCE':
		'保護対象が登録されていません。1件以上登録してから次へ進んでください。',
	'setup.failure.EXTENSION_STATE_NOT_READY':
		'拡張機能の初期化が終わっていないか、異常が発生しています。通知を確認し、しばらく待ってからもう一度確認してください。',
	'setup.failure.PROTECTION_NOT_APPLIED':
		'登録した保護対象を保護対象として判定できませんでした。保護対象の登録内容を確認してください。',
	'setup.failure.FAIL_CLOSED_NOT_APPLIED':
		'判定できない操作を止める動作を確認できませんでした。拡張機能を再読み込みしてからもう一度確認してください。',
	'setup.failure.LOG_NOT_PERSISTED':
		'ログを保存できることを確認できませんでした。ストレージの空き容量を確認してから、もう一度お試しください。',
	'setup.failure.CHECK_FAILED':
		'確認に必要なデータを読み書きできませんでした。時間をおいてもう一度お試しください。',
} as const;

export const SETUP_MESSAGES_EN = {
	'page.setup.title': 'Initial setup',
	'setup.loading': 'Loading setup status…',
	'setup.loadFailed':
		'Could not load the setup status, so setup cannot start. Protection is not enabled. Please try again.',
	'setup.retry': 'Reload',
	'setup.processing': 'Processing…',
	'setup.progress.label': 'Setup steps',
	'setup.progress.current': 'Step {current} of {total}',
	'setup.progress.done': 'Done',
	'setup.progress.notDone': 'Not done',
	'setup.resumed': 'Resumed from where you left off.',
	'setup.next': 'Next',
	'setup.interrupt': 'Pause setup',
	'setup.interruptFailed':
		'Could not save the pause. If you close this page now, setup will resume from the last saved step.',
	'setup.interrupted.title': 'Setup paused',
	'setup.interrupted.description':
		'Your progress is saved. Protection will not become active (ACTIVE) until setup is complete.',
	'setup.resume': 'Resume',
	'setup.completed.title': 'Initial setup is complete',
	'setup.completed.description':
		'You can add protected items or change authentication from the settings page. Check the extension status in the popup.',
	'setup.notActiveNotice':
		'Protection will not become active (ACTIVE) until all steps are complete.',
	'setup.step.OVERVIEW': 'Overview and protection scope',
	'setup.step.UNSUPPORTED_PATHS': 'Unsupported paths and limitations',
	'setup.step.ACCOUNT': 'Confirm your account',
	'setup.step.AUTH_METHOD': 'Register authentication',
	'setup.step.RECOVERY_CODES': 'Issue recovery codes',
	'setup.step.PROTECTED_RESOURCES': 'Register protected items',
	'setup.step.PROTECTION_CHECK': 'Check protection',
	'setup.step.LOG_CHECK': 'Check log storage',
	'setup.overview.description':
		'Google Drive Guard detects deletions that affect protected items in Google Drive and asks for additional authentication before they run.',
	'setup.overview.scope':
		'While the extension is working normally, it protects deletions made through browser paths that have been verified as supported.',
	'setup.overview.notReplacement':
		'It does not replace Google Drive server-side access control. Manage sharing and permissions of protected items in Google Drive.',
	'setup.overview.local':
		'Settings, logs and authentication data are stored only on this device and are never sent to external servers.',
	'setup.unsupported.description': 'Deletions through the following paths cannot be protected.',
	'setup.unsupported.notInstalled': 'Browsers without the extension installed',
	'setup.unsupported.disabled': 'Browsers where the extension is disabled, or after uninstalling',
	'setup.unsupported.mobile': 'The Google Drive mobile app',
	'setup.unsupported.desktop': 'Finder or File Explorer, Google Drive for desktop, external APIs',
	'setup.unsupported.others':
		'Deletions by other users, automatic deletion by Google, deletion by organization retention policies',
	'setup.unsupported.unknown': 'Unknown Google Drive operation paths',
	'setup.unsupported.unobservedMove':
		'Indirect deletion of protected items or parent folders that were moved while the extension was not watching (before ancestor information is updated)',
	'setup.unsupported.intentional': 'Intentional bypass of protection by a malicious user',
	'setup.constraints.title': 'Authentication and log limitations',
	'setup.constraints.auth':
		'Authentication uses a deletion password. Apple ID or Google account passwords cannot be verified.',
	'setup.constraints.log':
		'Logs written just before a browser crash or storage failure may be lost. Operations the extension could not detect are not logged.',
	'setup.unsupported.acknowledge': 'I understand, continue',
	'setup.account.description':
		'Protected items are managed per Google account. These are the accounts identified from the screen when Google Drive was opened.',
	'setup.account.loading': 'Loading identified accounts…',
	'setup.account.loadFailed': 'Could not load identified accounts. Please check again.',
	'setup.account.none':
		'No account has been identified yet. Open Google Drive with the Google account you will use, then press "Check again".',
	'setup.account.listLabel': 'Identified Google accounts',
	'setup.account.recheck': 'Check again',
	'setup.account.confirm': 'Confirm this account and continue',
	'setup.auth.description':
		'Register a deletion password used to allow deleting protected items or changing protection settings. Use a password different from your Google account or Apple ID.',
	'setup.auth.loading': 'Loading authentication settings…',
	'setup.auth.loadFailed': 'Could not load authentication settings. Please try again.',
	'setup.auth.registered': 'A deletion password is already registered.',
	'setup.auth.submit': 'Register password and continue',
	'setup.recovery.description':
		'Recovery codes let you re-register your password if you forget it. Each code can be used only once.',
	'setup.recovery.notShown':
		'Recovery codes are shown only when issued. If you did not save them, verify with your current password and reissue them.',
	'setup.recovery.alreadySaved': 'I already saved them, continue',
	'setup.resources.description':
		'Register at least one file, folder or shared drive that requires additional authentication before deletion. You can add or change them later in settings.',
	'setup.protectionCheck.description':
		'Checks the extension status and that your protected items are judged as protected. No Google Drive files are changed.',
	'setup.logCheck.description':
		'Writes one test log entry and checks that it can be read back. Setup completes when the check succeeds.',
	'setup.check.run': 'Run check',
	'setup.done': 'Setup is complete. Protection is now enabled.',
	'setup.failure.NOT_CURRENT_STEP':
		'This step cannot run yet. Reload the page and continue from the step shown.',
	'setup.failure.NO_IDENTIFIED_ACCOUNT':
		'No account has been identified. Open Google Drive with the Google account you will use, then check again.',
	'setup.failure.PASSWORD_NOT_REGISTERED':
		'No deletion password is registered. Register a password before continuing.',
	'setup.failure.NO_RECOVERY_CODES':
		'There are no unused recovery codes. Reissue them before continuing.',
	'setup.failure.NO_PROTECTED_RESOURCE':
		'No protected items are registered. Register at least one before continuing.',
	'setup.failure.EXTENSION_STATE_NOT_READY':
		'The extension has not finished starting or has a problem. Check notifications, wait a moment and check again.',
	'setup.failure.PROTECTION_NOT_APPLIED':
		'Your protected items could not be judged as protected. Check the registered items.',
	'setup.failure.FAIL_CLOSED_NOT_APPLIED':
		'Could not confirm that undeterminable operations are stopped. Reload the extension and check again.',
	'setup.failure.LOG_NOT_PERSISTED':
		'Could not confirm that logs can be saved. Check free storage space and try again.',
	'setup.failure.CHECK_FAILED':
		'Could not read or write the data needed for the check. Please try again later.',
} as const satisfies Record<keyof typeof SETUP_MESSAGES_JA, string>;
