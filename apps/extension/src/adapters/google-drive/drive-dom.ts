import { z } from 'zod';

/**
 * Drive Adapter の DOM 読み取りで共通に使う処理。
 * DOM から得た値は外部入力として扱い、Zod で検証してから使う。
 */

/** Drive のリソース ID（`data-id` 等）。英数字・`-`・`_` だけからなる文字列 */
export const DriveResourceIdSchema = z
	.string()
	.min(1)
	.max(200)
	.regex(/^[A-Za-z0-9_-]+$/);

/** 要素の属性からリソース ID を読み取る。形式が不正なら null */
export const readResourceId = (element: Element, attribute: string): string | null => {
	const parsed = DriveResourceIdSchema.safeParse(element.getAttribute(attribute));
	return parsed.success ? parsed.data : null;
};

/** 要素の aria-label・data-tooltip（空でないもの） */
export const labelAttributesOf = (element: Element): string[] =>
	[element.getAttribute('aria-label'), element.getAttribute('data-tooltip')].filter(
		(value): value is string => value !== null && value.trim() !== '',
	);

/** 要素の表示名。aria-label、data-tooltip、テキストの順に使う */
export const accessibleTextOf = (element: Element): string =>
	labelAttributesOf(element)[0] ?? (element.textContent ?? '').trim();

/** hidden 属性で隠された要素の中にあるか。画面遷移後も DOM に残る以前の表示を除外するために使う */
export const isInsideHidden = (element: Element): boolean => element.closest('[hidden]') !== null;

/** 子要素のうち、role が一致するもの */
export const childrenWithRole = (element: Element, role: string): Element[] =>
	Array.from(element.children).filter((child) => child.getAttribute('role') === role);
