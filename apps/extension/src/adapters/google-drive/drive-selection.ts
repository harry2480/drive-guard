import { labelAttributesOf, readResourceId } from '@/src/adapters/google-drive/drive-dom';
import {
	FILE_TYPE_LABELS,
	FOLDER_TYPE_LABELS,
	SHORTCUT_TYPE_LABELS,
} from '@/src/adapters/google-drive/drive-ui-labels';
import { type OperationTarget, OperationTargetSchema } from '@/src/messaging/message-contract';
import type { SelectedResource } from '@/src/messaging/selection-read-contract';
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

export type TargetCollection<T extends OperationTarget = OperationTarget> =
	| { readonly ok: true; readonly targets: readonly T[] }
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

/** 名前セルの文言から種別と名前を取り出す。typeConfirmed は、既知の種別の文言で判別できたか */
export const parseRowLabel = (
	label: string,
): { resourceType: TargetResourceType; name: string; typeConfirmed: boolean } => {
	const text = label.replace(/\s+/g, ' ').trim();
	const shortcut = endsWithLabel(text, SHORTCUT_TYPE_LABELS);
	if (shortcut !== null) {
		return {
			resourceType: 'shortcut',
			name: stripSuffix(text, shortcut),
			typeConfirmed: true,
		};
	}
	const folder = endsWithLabel(text, FOLDER_TYPE_LABELS);
	if (folder !== null) {
		return { resourceType: 'folder', name: stripSuffix(text, folder), typeConfirmed: true };
	}
	const file = endsWithLabel(text, FILE_TYPE_LABELS);
	return { resourceType: 'file', name: stripSuffix(text, file), typeConfirmed: file !== null };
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
): SelectedResource | null => {
	const resourceId = readResourceId(row, 'data-id');
	if (resourceId === null) return null;
	const { resourceType, name, typeConfirmed } = parseRowLabel(rowLabelOf(row));
	const parsed = OperationTargetSchema.safeParse({
		resourceId,
		resourceType: typeOverride ?? resourceType,
		name,
	});
	return parsed.success
		? { ...parsed.data, typeConfirmed: typeOverride !== null || typeConfirmed }
		: null;
};

const collect = (
	rows: readonly Element[],
	typeOverride: TargetResourceType | null,
): TargetCollection<SelectedResource> => {
	if (rows.length === 0) return { ok: false, reason: 'NO_TARGETS' };
	const targets = new Map<string, SelectedResource>();
	for (const row of rows) {
		const target = toTarget(row, typeOverride);
		if (target === null) return { ok: false, reason: 'INVALID_TARGET' };
		targets.set(target.resourceId, target);
	}
	return { ok: true, targets: [...targets.values()] };
};

/** 操作対象として Service Worker に送る形にする（メッセージ契約にない項目を含めない） */
const toOperationTargets = (collection: TargetCollection<SelectedResource>): TargetCollection =>
	collection.ok
		? {
				ok: true,
				targets: collection.targets.map(({ resourceId, resourceType, name }) => ({
					resourceId,
					resourceType,
					name,
				})),
			}
		: collection;

/** 選択中の行を、種別を画面で確認できたかを添えて読み取る（保護対象の登録で使う、FR-002） */
export const readSelectedResources = (
	document: Document,
	typeOverride: TargetResourceType | null,
): TargetCollection<SelectedResource> =>
	collect(Array.from(document.querySelectorAll(SELECTED_ROW_SELECTOR)), typeOverride);

/**
 * 選択中の行を操作対象として読み取る。
 * typeOverride は共有ドライブの削除のように、操作から種別が決まる場合に指定する
 */
export const readSelectedTargets = (
	document: Document,
	typeOverride: TargetResourceType | null = null,
): TargetCollection => toOperationTargets(readSelectedResources(document, typeOverride));

/** 一覧に表示されているすべての行を読み取る（ゴミ箱を空にする操作で使う） */
export const readListedTargets = (document: Document): TargetCollection =>
	toOperationTargets(collect(Array.from(document.querySelectorAll(ROW_SELECTOR)), null));

/** 要素が属するアイテム一覧に選択中の行があるか */
export const hasSelectionIn = (grid: Element): boolean =>
	grid.querySelector('[role="row"][data-id][aria-selected="true"]') !== null;
