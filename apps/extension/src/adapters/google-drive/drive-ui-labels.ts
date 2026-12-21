import type { OperationType } from '@/src/schemas/enums';

/**
 * Google Drive の画面に表示される文言（日本語・英語 UI の差異、要件 11.2）。
 *
 * Drive Adapter が文言で要素を判別する箇所は、すべてこのファイルの定義を使う。
 * 日本語は実機（Chrome、2026年12月）で確認した値。英語は未確認の推定値で、実機確認後に修正する。
 * 比較は normalizeLabel で正規化した値どうしで行う。
 */

/** 削除操作として扱う操作種別 */
export type DeleteOperation = Extract<
	OperationType,
	'TRASH' | 'PERMANENT_DELETE' | 'EMPTY_TRASH' | 'DELETE_SHARED_DRIVE'
>;

/**
 * 削除操作を実行するボタン・メニュー項目の文言（ショートカット表記を除いた部分）。
 * 例: ツールバー `ゴミ箱に移動 Delete`、メニュー `ゴミ箱に移動, Delete`、ツールチップ `ゴミ箱に移動（Delete）`、
 * 確認ダイアログのボタン `ゴミ箱に移動`
 */
const DELETE_CONTROL_LABELS: Readonly<Record<DeleteOperation, readonly string[]>> = {
	TRASH: ['ゴミ箱に移動', 'Move to trash', 'Move to bin'],
	PERMANENT_DELETE: ['完全に削除', 'Delete forever', 'Delete permanently'],
	EMPTY_TRASH: ['ゴミ箱を空にする', 'Empty trash', 'Empty bin'],
	DELETE_SHARED_DRIVE: ['共有ドライブを削除', 'Delete shared drive'],
};

/** マイドライブ（ルート）の表示名 */
export const MY_DRIVE_LABELS: readonly string[] = ['マイドライブ', 'My Drive'];

/**
 * アカウントボタン（`a[role=button]`）の aria-label の接頭辞。
 * 形式: `Google アカウント: <表示名>\n(<メールアドレス>)`（後ろに `, Google メンバーシップ` 等が続く場合がある）
 */
export const ACCOUNT_BUTTON_LABEL_PATTERN = /^Google\s*(?:アカウント|Account)\s*[:：]\s*/i;

/**
 * アイテム一覧の行の名前セルに付く種別の文言（`<名前> フォルダ` の末尾）。
 * ショートカットは `…フォルダのショートカット` のように種別の後ろに付くため、フォルダより先に判定する
 */
export const SHORTCUT_TYPE_LABELS: readonly string[] = ['ショートカット', 'Shortcut'];
export const FOLDER_TYPE_LABELS: readonly string[] = ['フォルダ', 'Folder'];

/** ファイルの種別の文言。名前セルの文言から名前だけを取り出すために使う（表示用、判定には使わない） */
export const FILE_TYPE_LABELS: readonly string[] = [
	'Google ドキュメント',
	'Google スプレッドシート',
	'Google スライド',
	'Google フォーム',
	'Google 図形描画',
	'PDF',
	'画像',
	'動画',
	'音声',
	'圧縮ファイル',
	'テキスト',
	'Microsoft Word',
	'Microsoft Excel',
	'Microsoft PowerPoint',
	'Google Docs',
	'Google Sheets',
	'Google Slides',
	'Google Forms',
	'Google Drawings',
	'Image',
	'Video',
	'Audio',
	'Archive',
	'Text',
];

/** ボタン・メニュー項目の文言に付くキーボードショートカット表記（`Delete`、`(Delete)`、`, Delete` など） */
const SHORTCUT_HINT_PATTERN = /(?:[\s,、]+|[\s,、]*[（(])\s*(?:delete|del|#)\s*[)）]?$/i;

/** 比較用に文言を正規化する。空白を詰め、ショートカット表記を除き、小文字にする */
export const normalizeLabel = (label: string): string =>
	label.replace(/\s+/g, ' ').trim().replace(SHORTCUT_HINT_PATTERN, '').trim().toLowerCase();

const normalizedDeleteLabels = new Map<string, DeleteOperation>(
	(Object.entries(DELETE_CONTROL_LABELS) as [DeleteOperation, readonly string[]][]).flatMap(
		([operation, labels]) => labels.map((label) => [normalizeLabel(label), operation] as const),
	),
);

/** 文言が削除操作のボタン・メニュー項目のものなら、その操作種別を返す */
export const toDeleteOperation = (label: string): DeleteOperation | null =>
	normalizedDeleteLabels.get(normalizeLabel(label)) ?? null;

/** 文言が候補のいずれかと一致するか（正規化して比較する） */
export const matchesLabel = (label: string, candidates: readonly string[]): boolean => {
	const normalized = normalizeLabel(label);
	return (
		normalized !== '' && candidates.some((candidate) => normalizeLabel(candidate) === normalized)
	);
};
