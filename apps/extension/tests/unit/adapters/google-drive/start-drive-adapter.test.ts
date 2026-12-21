// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DeleteEvaluationOutcome } from '@/src/adapters/google-drive/drive-delete-evaluation';
import { startDriveAdapter } from '@/src/adapters/google-drive/start-drive-adapter';
import { InMemoryLogSink } from '@/src/logging/log-sink';
import { createLogger } from '@/src/logging/logger';
import type { RequestMessage } from '@/src/messaging/message-contract';
import type { MessageTransport } from '@/src/messaging/message-sender';
import { uuid } from '../../messaging/fixtures';
import {
	CURRENT_FOLDER_ID,
	confirmDialog,
	FILE_ID,
	FOLDER_ID,
	FOLDER_URL,
	folderPage,
	keySequence,
	PARENT_ID,
	pointerSequence,
	render,
	ROOT_ID,
	SHORTCUT_ID,
	TRASH_URL,
	trashPage,
	UNSELECTED_ID,
	USER_EMAIL,
} from './drive-dom-fixtures';

const ACCOUNT_ID = uuid(900);

/** Service Worker の代わりに、契約どおりの成功応答を返す */
const respond = (message: RequestMessage): unknown => ({
	ok: true,
	type: message.type,
	operationId: message.operationId,
	trace: message.trace,
	payload:
		message.type === 'ACCOUNT_IDENTIFY'
			? { accountId: message.payload.email === null ? null : ACCOUNT_ID }
			: { status: 'PROTECTED', decision: 'REQUIRE_AUTH' },
});

let stop: () => void = () => undefined;

afterEach(() => {
	stop();
	document.body.innerHTML = '';
});

const start = (href: string, transport: MessageTransport) => {
	let idCount = 0;
	const generateId = () => uuid(++idCount);
	const sink = new InMemoryLogSink();
	const outcomes: DeleteEvaluationOutcome[] = [];
	const onError = vi.fn();
	stop = startDriveAdapter({
		window: {
			addEventListener: window.addEventListener.bind(window),
			removeEventListener: window.removeEventListener.bind(window),
			document,
			location: { href } as Location,
		},
		transport,
		logger: createLogger({
			module: 'drive-adapter',
			sink,
			extensionVersion: '0.0.0',
			now: () => Date.parse('2026-12-01T00:00:00.000Z'),
			generateId: () => uuid(5000 + ++idCount),
		}),
		now: () => 0,
		generateId,
		onError,
		onEvaluated: (outcome) => outcomes.push(outcome),
	});
	return { sink, outcomes, onError };
};

const focusedRow = () => document.querySelector(`[data-id="${FILE_ID}"]`) as Element;

describe('startDriveAdapter', () => {
	it('選択中の3行での Backspace を遮断し、アカウントの識別と保護判定を同じ操作として依頼する', async () => {
		render(folderPage());
		const transport = vi.fn(async (message: RequestMessage) => respond(message));
		const { outcomes } = start(FOLDER_URL, transport);

		const events = keySequence(focusedRow(), 'Backspace');

		expect(events.every((event) => event.defaultPrevented)).toBe(true);
		await vi.waitFor(() => expect(outcomes).toHaveLength(1));
		const [identify, evaluate] = transport.mock.calls.map(([message]) => message);
		expect(transport).toHaveBeenCalledTimes(2);
		expect(identify).toMatchObject({
			type: 'ACCOUNT_IDENTIFY',
			payload: { email: USER_EMAIL, displayName: 'テスト ユーザー', accountIndex: 1 },
		});
		expect(evaluate).toMatchObject({
			type: 'OPERATION_EVALUATE',
			operationId: identify?.operationId,
			trace: identify?.trace,
			payload: {
				operation: 'TRASH',
				accountId: ACCOUNT_ID,
				targets: [
					{ resourceId: FILE_ID, resourceType: 'file', name: '報告書' },
					{ resourceId: FOLDER_ID, resourceType: 'folder', name: '資料' },
					{ resourceId: SHORTCUT_ID, resourceType: 'shortcut', name: 'リンク' },
				],
				screen: {
					viewType: 'FOLDER',
					currentFolderId: CURRENT_FOLDER_ID,
					breadcrumbIds: [PARENT_ID, ROOT_ID],
					breadcrumbComplete: true,
				},
			},
		});
		expect(identify?.trace.parentSpanId).toBeNull();
		expect(outcomes[0]).toMatchObject({ status: 'EVALUATED', accountId: ACCOUNT_ID });
	});

	it('判定の応答を待たずに同期的に遮断する', () => {
		render(folderPage());
		const transport = vi.fn(() => new Promise<unknown>(() => undefined));
		start(FOLDER_URL, transport);

		const events = pointerSequence(document.getElementById('trash-icon') as Element);

		expect(events.every((event) => event.defaultPrevented)).toBe(true);
	});

	it('確認ダイアログ（ドラッグでゴミ箱へ移動する経路を含む）のボタンで判定を依頼する', async () => {
		render(folderPage() + confirmDialog);
		const transport = vi.fn(async (message: RequestMessage) => respond(message));
		const { outcomes } = start(FOLDER_URL, transport);

		pointerSequence(document.getElementById('dialog-confirm-text') as Element);

		await vi.waitFor(() => expect(outcomes).toHaveLength(1));
		expect(transport.mock.calls[1]?.[0]).toMatchObject({
			type: 'OPERATION_EVALUATE',
			payload: { operation: 'TRASH' },
		});
	});

	it('ゴミ箱の画面での削除キーは完全に削除する操作として依頼する', async () => {
		render(trashPage());
		const transport = vi.fn(async (message: RequestMessage) => respond(message));
		const { outcomes } = start(TRASH_URL, transport);

		keySequence(focusedRow(), 'Delete');

		await vi.waitFor(() => expect(outcomes).toHaveLength(1));
		expect(transport.mock.calls[1]?.[0]).toMatchObject({
			payload: {
				operation: 'PERMANENT_DELETE',
				screen: { viewType: 'TRASH', currentFolderId: null, breadcrumbComplete: false },
			},
		});
	});

	it('ゴミ箱を空にする操作は、ゴミ箱に表示中の行を対象として依頼する', async () => {
		render(trashPage());
		const transport = vi.fn(async (message: RequestMessage) => respond(message));
		const { outcomes } = start(TRASH_URL, transport);

		pointerSequence(document.getElementById('empty-trash-text') as Element);

		await vi.waitFor(() => expect(outcomes).toHaveLength(1));
		const evaluate = transport.mock.calls[1]?.[0] as RequestMessage<'OPERATION_EVALUATE'>;
		expect(evaluate.payload.operation).toBe('EMPTY_TRASH');
		expect(evaluate.payload.targets.map((target) => target.resourceId)).toEqual([
			FILE_ID,
			FOLDER_ID,
			SHORTCUT_ID,
			UNSELECTED_ID,
		]);
	});

	it('対象を特定できない場合は送信せずに遮断したままにする（ゴミ箱以外の「ゴミ箱を空にする」）', async () => {
		render(
			folderPage() + '<button id="empty"><span id="empty-text">ゴミ箱を空にする</span></button>',
		);
		const transport = vi.fn(async (message: RequestMessage) => respond(message));
		const { outcomes, sink } = start(FOLDER_URL, transport);

		const events = pointerSequence(document.getElementById('empty-text') as Element);

		expect(events.every((event) => event.defaultPrevented)).toBe(true);
		await vi.waitFor(() =>
			expect(outcomes).toEqual([{ status: 'NOT_SENT', reason: 'NO_TARGETS' }]),
		);
		expect(transport).not.toHaveBeenCalled();
		expect(sink.entries.at(-1)).toMatchObject({
			event: 'drive.delete_not_sent',
			result: 'BLOCKED',
			operation: 'EMPTY_TRASH',
		});
	});

	it('アカウントを特定できない場合は accountId を null にして判定を依頼する（Service Worker が拒否する）', async () => {
		render(folderPage().replace(/<a role="button"[^>]*>.*?<\/a>/s, ''));
		const transport = vi.fn(async (message: RequestMessage) => respond(message));
		const { outcomes } = start(FOLDER_URL, transport);

		pointerSequence(document.getElementById('trash-icon') as Element);

		await vi.waitFor(() => expect(outcomes).toHaveLength(1));
		expect(transport.mock.calls[0]?.[0]).toMatchObject({
			type: 'ACCOUNT_IDENTIFY',
			payload: { email: null, displayName: null, accountIndex: 1 },
		});
		expect(transport.mock.calls[1]?.[0]).toMatchObject({ payload: { accountId: null } });
	});

	it('アカウントの識別が失敗応答の場合も accountId を null にして依頼する', async () => {
		render(folderPage());
		const transport = vi.fn(async (message: RequestMessage) =>
			message.type === 'ACCOUNT_IDENTIFY'
				? {
						ok: false,
						operationId: message.operationId,
						trace: message.trace,
						error: { reason: 'HANDLER_FAILED', errorCode: null },
					}
				: respond(message),
		);
		const { outcomes } = start(FOLDER_URL, transport);

		pointerSequence(document.getElementById('trash-icon') as Element);

		await vi.waitFor(() => expect(outcomes).toHaveLength(1));
		expect(transport.mock.calls[1]?.[0]).toMatchObject({ payload: { accountId: null } });
	});

	it('通信に失敗した場合はエラーとして報告し、操作は遮断したままにする', async () => {
		render(folderPage());
		const failure = new Error('Could not establish connection');
		const transport = vi.fn(async () => {
			throw failure;
		});
		const { onError } = start(FOLDER_URL, transport);

		const events = pointerSequence(document.getElementById('trash-icon') as Element);

		expect(events.every((event) => event.defaultPrevented)).toBe(true);
		await vi.waitFor(() => expect(onError).toHaveBeenCalledWith(failure));
	});
});
