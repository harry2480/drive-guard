import { classifyContextKey, createLogAnonymizer } from '@/src/logging/log-anonymizer';
import { REDACTED } from '@/src/logging/sanitize';
import { describe, expect, it } from 'vitest';
import { logEntry } from './log-export-fixtures';

const DRIVE_ID = '1AbCdEfGhIjKlMnOpQrStUvWxYz012345';
const OTHER_DRIVE_ID = '0BzYxWvUtSrQpOnMlKjIhGfEdCb987654';

describe('createLogAnonymizer', () => {
	describe('構造化フィールド（AC-065）', () => {
		it('アカウント識別子とリソースIDを匿名識別子に置き換える', () => {
			const anonymizer = createLogAnonymizer();
			const result = anonymizer.anonymize(
				logEntry(1, { accountId: 'user-1234567890', resourceIds: [DRIVE_ID, OTHER_DRIVE_ID] }),
			);
			expect(result.accountId).toBe('[account-1]');
			expect(result.resourceIds).toEqual(['[resource-1]', '[resource-2]']);
		});

		it('accountId が null の場合は null のまま', () => {
			const result = createLogAnonymizer().anonymize(logEntry(1, { accountId: null }));
			expect(result.accountId).toBeNull();
		});

		it('追跡に必要な項目と個人を識別しない項目は変更しない', () => {
			const entry = logEntry(1);
			const result = createLogAnonymizer().anonymize(entry);
			for (const key of [
				'id',
				'timestamp',
				'level',
				'category',
				'event',
				'module',
				'traceId',
				'spanId',
				'parentSpanId',
				'operationId',
				'operation',
				'result',
				'durationMs',
				'errorCode',
				'extensionVersion',
			] as const) {
				expect(result[key]).toEqual(entry[key]);
			}
		});

		it('元のログを変更しない', () => {
			const entry = logEntry(1, { context: { fileName: '経理.xlsx' } });
			const snapshot = structuredClone(entry);
			createLogAnonymizer().anonymize(entry);
			expect(entry).toEqual(snapshot);
		});
	});

	describe('同一識別子の対応', () => {
		it('同一の匿名化器では同一の識別子に同一の匿名識別子を割り当てる', () => {
			const anonymizer = createLogAnonymizer();
			const first = anonymizer.anonymize(
				logEntry(1, { accountId: 'acc-A', resourceIds: [DRIVE_ID] }),
			);
			const second = anonymizer.anonymize(
				logEntry(2, { accountId: 'acc-B', resourceIds: [OTHER_DRIVE_ID, DRIVE_ID] }),
			);
			const third = anonymizer.anonymize(
				logEntry(3, { accountId: 'acc-A', resourceIds: [OTHER_DRIVE_ID] }),
			);
			expect([first.accountId, second.accountId, third.accountId]).toEqual([
				'[account-1]',
				'[account-2]',
				'[account-1]',
			]);
			expect(second.resourceIds).toEqual(['[resource-2]', '[resource-1]']);
			expect(third.resourceIds).toEqual(['[resource-2]']);
		});

		it('構造化フィールドと context・自由記述の間でも同じ匿名識別子を使う', () => {
			const result = createLogAnonymizer().anonymize(
				logEntry(1, {
					resourceIds: [DRIVE_ID],
					message: `Blocked deletion of ${DRIVE_ID}.`,
					context: { parentId: DRIVE_ID, ownerEmail: 'alice@example.com' },
					errorMessage: 'Owner alice@example.com is not allowed',
				}),
			);
			expect(result.message).toBe('Blocked deletion of [resource-1].');
			expect(result.context).toEqual({ parentId: '[resource-1]', ownerEmail: '[email-1]' });
			expect(result.errorMessage).toBe('Owner [email-1] is not allowed');
		});

		it('匿名化器を作り直すと対応表は引き継がない', () => {
			const first = createLogAnonymizer().anonymize(logEntry(1, { accountId: 'acc-B' }));
			const second = createLogAnonymizer().anonymize(logEntry(1, { accountId: 'acc-A' }));
			expect(first.accountId).toBe('[account-1]');
			expect(second.accountId).toBe('[account-1]');
		});
	});

	describe('自由記述の匿名化（AC-065）', () => {
		const anonymizeMessage = (message: string) =>
			createLogAnonymizer().anonymize(logEntry(1, { accountId: null, resourceIds: [], message }))
				.message;

		it('メールアドレスを置き換える', () => {
			expect(anonymizeMessage('signed in as Taro.Yamada+drive@mail.example.co.jp')).toBe(
				'signed in as [email-1]',
			);
		});

		it('個人を識別できる URL を置き換える', () => {
			expect(
				anonymizeMessage(`open https://drive.google.com/drive/u/0/folders/${DRIVE_ID}?usp=sharing`),
			).toBe('open [url-1]');
			expect(anonymizeMessage('see docs.google.com/document/d/abc/edit')).toBe('see [url-1]');
			expect(
				anonymizeMessage(
					'http://intranet.example/users/taro and http://intranet.example/users/taro',
				),
			).toBe('[url-1] and [url-1]');
		});

		it('拡張機能の URL は拡張機能 ID だけを端末固有情報として置き換え、パスは残す', () => {
			expect(
				anonymizeMessage(
					'at chrome-extension://abcdefghijklmnopabcdefghijklmnop/background.js:10:5',
				),
			).toBe('at chrome-extension://[device-1]/background.js:10:5');
		});

		it('利用者名を含むローカルのファイルパスを置き換える', () => {
			expect(anonymizeMessage('read /Users/taro/Library/data.json failed')).toBe(
				'read [path-1] failed',
			);
			expect(anonymizeMessage('read C:\\Users\\hanako\\AppData\\x.json failed')).toBe(
				'read [path-1] failed',
			);
			expect(anonymizeMessage('read /home/jiro/.config failed')).toBe('read [path-1] failed');
		});

		it('ユーザーエージェントを端末固有情報として置き換える', () => {
			expect(
				anonymizeMessage(
					'UA: Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0',
				),
			).toBe('UA: [device-1]');
		});

		it('Drive のリソースIDに見える長い文字列を置き換え、UUID は残す', () => {
			const uuid = '123e4567-e89b-42d3-a456-426614174000';
			expect(anonymizeMessage(`resource ${OTHER_DRIVE_ID} trace ${uuid}`)).toBe(
				`resource [resource-1] trace ${uuid}`,
			);
		});

		it('既知の識別子は単語単位で一致した場合だけ置き換える', () => {
			const result = createLogAnonymizer().anonymize(
				logEntry(1, {
					resourceIds: ['file-1'],
					message: 'file-1. file-10 profile-1',
				}),
			);
			expect(result.message).toBe('[resource-1]. file-10 profile-1');
		});

		it('短い識別子は自由記述の中では置き換えない', () => {
			const result = createLogAnonymizer().anonymize(
				logEntry(1, { accountId: 'abc', message: 'abc is short' }),
			);
			expect(result.accountId).toBe('[account-1]');
			expect(result.message).toBe('abc is short');
		});

		it('stackTrace と errorMessage も匿名化し、null は null のまま', () => {
			const result = createLogAnonymizer().anonymize(
				logEntry(1, {
					errorMessage: 'Error: failed for bob@example.com',
					stackTrace: 'Error\n    at f (chrome-extension://abcdefghijklmnop/content.js:1:2)',
				}),
			);
			expect(result.errorMessage).toBe('Error: failed for [email-1]');
			expect(result.stackTrace).toBe(
				'Error\n    at f (chrome-extension://[device-1]/content.js:1:2)',
			);
			const empty = createLogAnonymizer().anonymize(logEntry(1));
			expect(empty.errorMessage).toBeNull();
			expect(empty.stackTrace).toBeNull();
		});

		it('保存禁止情報はサニタイズで除去したうえで匿名化する', () => {
			expect(anonymizeMessage('Authorization: Bearer abc.def')).toBe(`Authorization: ${REDACTED}`);
		});
	});

	describe('context の匿名化（AC-065）', () => {
		it('キー名から種類を判定して置き換える', () => {
			const result = createLogAnonymizer().anonymize(
				logEntry(1, {
					accountId: null,
					resourceIds: [],
					context: {
						email: 'carol@example.com',
						accountId: 'acc-9',
						fileName: '給与明細.pdf',
						title: '経営会議',
						folderPath: 'マイドライブ/経理/2026',
						breadcrumbs: ['マイドライブ', '経理'],
						pageUrl: 'https://drive.google.com/drive/my-drive',
						userAgent: 'Mozilla/5.0',
						platform: 'MacIntel',
						targetIds: ['id-1', 'id-2'],
						reason: 'direct',
						count: 3,
						inherited: true,
						accountIndex: 0,
					},
				}),
			);
			expect(result.context).toEqual({
				email: '[email-1]',
				accountId: '[account-1]',
				fileName: '[resource-name-1]',
				title: '[resource-name-2]',
				folderPath: '[path-1]',
				breadcrumbs: ['[path-2]', '[path-3]'],
				pageUrl: '[url-1]',
				userAgent: '[device-1]',
				platform: '[device-2]',
				targetIds: ['[resource-1]', '[resource-2]'],
				reason: 'direct',
				count: 3,
				inherited: true,
				accountIndex: 0,
			});
		});

		it('入れ子のオブジェクトは親キーの種類を引き継ぎ、子キーの種類を優先する', () => {
			const result = createLogAnonymizer().anonymize(
				logEntry(1, {
					accountId: null,
					resourceIds: [],
					context: {
						target: { id: 'res-1', name: '議事録', ownerEmail: 'dave@example.com' },
						detail: { note: 'contact eve@example.com', nested: [{ step: 'check' }] },
					},
				}),
			);
			expect(result.context).toEqual({
				target: { id: '[resource-1]', name: '[resource-name-1]', ownerEmail: '[email-1]' },
				detail: { note: 'contact [email-2]', nested: [{ step: 'check' }] },
			});
		});

		it('保存禁止情報を指すキーの値は除去する', () => {
			const result = createLogAnonymizer().anonymize(
				logEntry(1, { context: { accessToken: 'abc', sessionId: 'xyz' } }),
			);
			expect(result.context).toEqual({ accessToken: REDACTED, sessionId: REDACTED });
		});

		it('空文字と null はそのまま残す', () => {
			const result = createLogAnonymizer().anonymize(
				logEntry(1, { context: { fileName: '', folderPath: null } }),
			);
			expect(result.context).toEqual({ fileName: '', folderPath: null });
		});
	});
});

describe('classifyContextKey', () => {
	it.each([
		['userEmail', 'email'],
		['redirect_url', 'url'],
		['folderPath', 'path'],
		['deviceId', 'device'],
		['accountId', 'account'],
		['displayName', 'resource-name'],
		['parentFolderId', 'resource'],
		['reason', null],
		['format', null],
	])('%s は %s', (key, kind) => {
		expect(classifyContextKey(key)).toBe(kind);
	});
});
