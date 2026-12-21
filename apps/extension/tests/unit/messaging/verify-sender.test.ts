import { CONTENT_SCRIPT_ORIGINS, verifySender } from '@/src/messaging/verify-sender';
import { describe, expect, it } from 'vitest';
import { POLICY, validSender } from './fixtures';

describe('verifySender', () => {
	it('Drive のトップレベルフレームの Content Script からの送信を受け付け、タブ・ドキュメントを返す', () => {
		expect(verifySender(validSender(), POLICY)).toEqual({
			ok: true,
			sender: {
				tabId: 7,
				frameId: 0,
				documentId: 'DOCUMENT-0001',
				origin: 'https://drive.google.com',
				url: 'https://drive.google.com/drive/folders/folder-1',
			},
		});
	});

	it('origin・documentLifecycle がない場合（古いブラウザ）も url で検証して受け付ける', () => {
		const sender = { ...validSender(), origin: undefined, documentLifecycle: undefined };
		expect(verifySender(sender, POLICY).ok).toBe(true);
	});

	it('Content Script の許可オリジンは manifest の matches から導く', () => {
		expect(CONTENT_SCRIPT_ORIGINS).toEqual(['https://drive.google.com']);
	});

	it.each([
		['他の拡張機能 ID', { id: 'other-extension' }, 'UNTRUSTED_EXTENSION'],
		['拡張機能 ID なし（Web ページ）', { id: undefined }, 'UNTRUSTED_EXTENSION'],
		['タブなし（拡張機能ページ等）', { tab: undefined }, 'MISSING_TAB'],
		['TAB_ID_NONE', { tab: { id: -1 } }, 'MISSING_TAB'],
		['タブ ID なし', { tab: {} }, 'MISSING_TAB'],
		['小数のタブ ID', { tab: { id: 1.5 } }, 'MISSING_TAB'],
		['子フレーム', { frameId: 3 }, 'UNTRUSTED_FRAME'],
		['frameId なし', { frameId: undefined }, 'UNTRUSTED_FRAME'],
		['documentId なし', { documentId: undefined }, 'UNTRUSTED_DOCUMENT'],
		['空の documentId', { documentId: '' }, 'UNTRUSTED_DOCUMENT'],
		['プリレンダリング中のドキュメント', { documentLifecycle: 'prerender' }, 'UNTRUSTED_DOCUMENT'],
		['bfcache 内のドキュメント', { documentLifecycle: 'cached' }, 'UNTRUSTED_DOCUMENT'],
		['他のオリジンの URL', { url: 'https://evil.example.com/drive' }, 'UNTRUSTED_ORIGIN'],
		['http の Drive', { url: 'http://drive.google.com/drive' }, 'UNTRUSTED_ORIGIN'],
		['サブドメイン違い', { url: 'https://drive.google.com.evil.example/' }, 'UNTRUSTED_ORIGIN'],
		['URL なし', { url: undefined }, 'UNTRUSTED_ORIGIN'],
		['解析できない URL', { url: 'not a url' }, 'UNTRUSTED_ORIGIN'],
		['url と origin の不一致', { origin: 'https://evil.example.com' }, 'UNTRUSTED_ORIGIN'],
		['不正な形式の tab', { tab: 'tab-1' }, 'INVALID_SENDER'],
		['数値でない frameId', { frameId: '0' }, 'INVALID_SENDER'],
	] as const)('%s の場合は拒否する', (_label, override, reason) => {
		expect(verifySender({ ...validSender(), ...override }, POLICY)).toEqual({ ok: false, reason });
	});

	it.each([null, undefined, 'sender', 1])(
		'sender がオブジェクトでない場合（%s）は拒否する',
		(sender) => {
			expect(verifySender(sender, POLICY)).toEqual({ ok: false, reason: 'INVALID_SENDER' });
		},
	);

	it('自身の拡張機能 ID が空の場合はすべて拒否する', () => {
		expect(verifySender({ ...validSender(), id: '' }, { ...POLICY, extensionId: '' })).toEqual({
			ok: false,
			reason: 'UNTRUSTED_EXTENSION',
		});
	});
});
