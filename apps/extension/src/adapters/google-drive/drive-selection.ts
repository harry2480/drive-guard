import { labelAttributesOf, readResourceId } from '@/src/adapters/google-drive/drive-dom';
import {
	FILE_TYPE_LABELS,
	FOLDER_TYPE_LABELS,
	SHORTCUT_TYPE_LABELS,
} from '@/src/adapters/google-drive/drive-ui-labels';
import { type OperationTarget, OperationTargetSchema } from '@/src/messaging/message-contract';
import type { TargetResourceType } from '@/src/protection/evaluate-protection';

/**
 * アイテム一覧（`[role=grid]` の `[role=row][data-id]`）から操作対象を読み取る（要件 10.2、FR-004）。
 *
 * - 複数選択時もキーボードイベントの対象はフォーカス中の1行だけのため、対象は常に
 *   `aria-selected="true"` の全行から集める
 * - 種別は名前セルの文言の末尾（`<名前> フォルダ` 等）で判別し、判別できない場合はファイルとする
 * - 1行でも ID を正しく読み取れない場合は、対象集合を確定できないものとして扱う（Fail Closed）
 */

const ROW_SELECTOR = '[role="grid"] [role="row"][data-id]';
const SELECTED_ROW_SELECTOR = '[role="grid"] [role="row"][data-id][aria-selected="true"]';

export type TargetCollection =
	| { readonly ok: true; readonly targets: readonly OperationTarget[] }
	| {
			readonly ok: false;
			/** NO_TARGETS: 対象の行がない。INVALID_TARGET: ID 等を正しく読み取れない行がある */
			readonly reason: 'NO_TARGETS' | 'INVALID_TARGET';
	  };

const endsWithLabel = (text: string, labels: readonly string[]): string | null => {
	const lower = text.toLowerCase();
	return labels.find((label) => lower.endsWith(label.toLowerCase())) ?? null;
};

const stripSuffix = (text: string, suffix: string | null): string =>
	suffix === null ? text : text.slice(0, text.length - suffix.length).trim();

/** 名前セルの文言から種別と名前を取り出す */
export const parseRowLabel = (
	label: string,
): { resourceType: TargetResourceType; name: string } => {
	const text = label.replace(/\s+/g, ' ').trim();
	const shortcut = endsWithLabel(text, SHORTCUT_TYPE_LABELS);
	if (shortcut !== null) return { resourceType: 'shortcut', name: stripSuffix(text, shortcut) };
	const folder = endsWithLabel(text, FOLDER_TYPE_LABELS);
	if (folder !== null) return { resourceType: 'folder', name: stripSuffix(text, folder) };
	return { resourceType: 'file', name: stripSuffix(text, endsWithLabel(text, FILE_TYPE_LABELS)) };
};

/** 行の名前セル（文言を持つ最初の子孫要素）の文言 */
const rowLabelOf = (row: Element): string => {
	for (const element of Array.from(row.querySelectorAll('[data-tooltip], [aria-label]'))) {
		const [label] = labelAttributesOf(element);
		if (label !== undefined) return label;
	}
	return '';
};

const toTarget = (
	row: Element,
	typeOverride: TargetResourceType | null,
): OperationTarget | null => {
	const resourceId = readResourceId(row, 'data-id');
	if (resourceId === null) return null;
	const { resourceType, name } = parseRowLabel(rowLabelOf(row));
	const parsed = OperationTargetSchema.safeParse({
		resourceId,
		resourceType: typeOverride ?? resourceType,
		name,
	});
	return parsed.success ? parsed.data : null;
};

const collect = (
	rows: readonly Element[],
	typeOverride: TargetResourceType | null,
): TargetCollection => {
	if (rows.length === 0) return { ok: false, reason: 'NO_TARGETS' };
	const targets = new Map<string, OperationTarget>();
	for (const row of rows) {
		const target = toTarget(row, typeOverride);
		if (target === null) return { ok: false, reason: 'INVALID_TARGET' };
		targets.set(target.resourceId, target);
	}
	return { ok: true, targets: [...targets.values()] };
};

/**
 * 選択中の行を操作対象として読み取る。
 * typeOverride は共有ドライブの削除のように、操作から種別が決まる場合に指定する
 */
export const readSelectedTargets = (
	document: Document,
	typeOverride: TargetResourceType | null = null,
): TargetCollection =>
	collect(Array.from(document.querySelectorAll(SELECTED_ROW_SELECTOR)), typeOverride);

/** 一覧に表示されているすべての行を読み取る（ゴミ箱を空にする操作で使う） */
export const readListedTargets = (document: Document): TargetCollection =>
	collect(Array.from(document.querySelectorAll(ROW_SELECTOR)), null);

/** 要素が属するアイテム一覧に選択中の行があるか */
export const hasSelectionIn = (grid: Element): boolean =>
	grid.querySelector('[role="row"][data-id][aria-selected="true"]') !== null;
