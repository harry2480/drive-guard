import {
	type AccountObservation,
	AccountObservationSchema,
} from '@/src/accounts/account-observation';
import { parseDriveLocation } from '@/src/adapters/google-drive/drive-screen-context';
import { ACCOUNT_BUTTON_LABEL_PATTERN } from '@/src/adapters/google-drive/drive-ui-labels';

/**
 * 操作中のアカウントの識別情報を画面から読み取る（要件 FR-021、10.2）。
 *
 * アカウントボタン（`a[role=button]`、aria-label が `Google アカウント:` で始まる）だけを使う。
 * 一覧の「オーナー」列などには他人のメールアドレスが表示されるため、ページ内の他の場所からは読まない。
 * 判定できない場合はメールアドレスを null にし、Service Worker 側で特定不能として扱わせる（Fail Closed）。
 */

const EMAIL_IN_PARENTHESES = /\(\s*([^\s()]+@[^\s()]+)\s*\)/;

type ParsedAccountLabel = {
	readonly email: string | null;
	readonly displayName: string | null;
};

/**
 * アカウントボタンの aria-label を解析する。
 * 形式: `Google アカウント: <表示名>\n(<メールアドレス>)`（後ろに `, Google メンバーシップ` 等が続く場合がある）。
 * アカウントボタンの文言でなければ null
 */
export const parseAccountButtonLabel = (label: string): ParsedAccountLabel | null => {
	const prefix = ACCOUNT_BUTTON_LABEL_PATTERN.exec(label);
	if (prefix === null) return null;
	const rest = label.slice(prefix[0].length);
	const email = EMAIL_IN_PARENTHESES.exec(rest);
	const namePart = email === null ? (rest.split(',')[0] ?? '') : rest.slice(0, email.index);
	const displayName = namePart.replace(/\s+/g, ' ').trim();
	return { email: email?.[1] ?? null, displayName: displayName === '' ? null : displayName };
};

const UNRESOLVED: Omit<AccountObservation, 'accountIndex'> = { email: null, displayName: null };

/** 画面のアカウントボタンと URL から、アカウント識別情報を読み取る */
export const readAccountObservation = (document: Document, href: string): AccountObservation => {
	const { accountIndex } = parseDriveLocation(href);
	const parsed = Array.from(document.querySelectorAll('a[role="button"][aria-label]'))
		.map((button) => parseAccountButtonLabel(button.getAttribute('aria-label') ?? ''))
		.filter((value): value is ParsedAccountLabel => value !== null);
	const emails = new Set(parsed.map((value) => value.email?.trim().toLowerCase() ?? null));
	// アカウントボタンがない、またはメールアドレスの異なるボタンが複数ある場合は特定しない
	const [first] = parsed;
	const observed = first !== undefined && emails.size === 1 ? first : UNRESOLVED;
	const result = AccountObservationSchema.safeParse({ ...observed, accountIndex });
	return result.success ? result.data : { ...UNRESOLVED, accountIndex: null };
};
