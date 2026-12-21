// Drive Guard 検証プローブ（#16・#17）。Google Drive 上で次を観測して記録する。
// - 削除操作の各経路で、どのイベントがどの要素で起きるか、捕捉段階で同期的に止められるか（TG-001）
// - そのとき対象リソースの ID 集合を画面から取れるか（TG-002）
// - 操作中のアカウントと切り替えを画面から識別できるか（TG-008）
// - パンくずリストなどから祖先フォルダの ID を取れるか（TG-003）
// 記録はこのタブのメモリだけに置き、どこにも送らない。メールアドレスはマスクする。
(() => {
	'use strict';

	const NETWORK_SOURCE = 'drive-guard-probe:network';
	const MAX_LOG = 2000;
	const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
	/** 計測・通知・候補表示などの通信。削除と関係がなく量が多いため記録しない */
	const IGNORED_HOSTS = new Set([
		'play.google.com',
		'waa-pa.clients6.google.com',
		'signaler-pa.clients6.google.com',
		'ogads-pa.clients6.google.com',
		'appsgenaiserver-pa.clients6.google.com',
		'peoplestack-pa.clients6.google.com',
		'people-pa.clients6.google.com',
		'addons-pa.clients6.google.com',
	]);
	const IGNORED_PATHS = /\/logImpressions$/;
	/** 読み取りだけの Drive の API（`items:get`・`changes:list` など） */
	const READ_ONLY_PATH = /^\/v1\/[A-Za-z]+:(get|list)$/;
	/** 遮断後に変更系リクエストが出たかを見る時間 */
	const AFTER_BLOCK_WINDOW_MS = 3000;

	/** 削除に関係しそうな操作の文言（日本語・英語 UI） */
	const DELETE_PATTERNS = [
		/ゴミ箱に移動/,
		/完全に削除/,
		/ゴミ箱を空にする/,
		/共有ドライブを削除/,
		/削除/,
		/move to (the )?(trash|bin)/i,
		/delete forever/i,
		/empty (trash|bin)/i,
		/delete shared drive/i,
		/\bremove\b/i,
		/\bdelete\b/i,
	];
	const DELETE_KEYS = new Set(['Delete', 'Backspace', '#']);
	const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
	const ACCOUNT_PATH = /\/u\/(\d+)\//;
	const FOLDER_PATH = /\/folders\/([A-Za-z0-9_-]+)/;

	const state = {
		blockMode: false,
		inspectMode: false,
		recordAll: false,
		log: [],
		lastBlockedAt: 0,
		account: null,
		url: location.href,
	};

	// ---- 記録 ---------------------------------------------------------------

	const maskEmail = (text) =>
		String(text).replace(EMAIL, (email) => {
			const [local, domain] = email.split('@');
			return `${local.slice(0, 1)}***@${domain}`;
		});

	const clip = (value, max = 80) => {
		const text = maskEmail(
			String(value ?? '')
				.replace(/\s+/g, ' ')
				.trim(),
		);
		return text.length > max ? `${text.slice(0, max)}…` : text;
	};

	const record = (type, detail) => {
		const entry = { at: new Date().toISOString(), type, url: location.pathname, ...detail };
		state.log.push(entry);
		if (state.log.length > MAX_LOG) state.log.shift();
		sink.enqueue(entry);
		panel.render(entry);
		return entry;
	};

	/**
	 * 記録をローカルの受信サーバー（log-server.mjs）へ送る。送るのは background.js 経由。
	 * サーバーが止まっている間は手元に溜め、つながったらまとめて送る。
	 */
	const sink = (() => {
		const pending = [];
		let connected = null;
		let sending = false;
		const flush = async () => {
			if (sending || pending.length === 0) return;
			sending = true;
			const batch = pending.splice(0, 200);
			try {
				const response = await chrome.runtime.sendMessage({
					type: 'drive-guard-probe:log',
					entries: batch,
				});
				connected = Boolean(response?.ok);
			} catch {
				connected = false;
			}
			if (!connected) pending.unshift(...batch.slice(-(MAX_LOG - pending.length)));
			sending = false;
			panel.updateStatus();
		};
		setInterval(() => void flush(), 1000);
		return {
			enqueue(entry) {
				pending.push(entry);
				if (pending.length > MAX_LOG) pending.shift();
			},
			describe() {
				if (connected === null) return '自動保存: 確認中';
				return connected
					? '自動保存: 接続中'
					: `自動保存: 未接続（受信サーバーを起動してください、未送信 ${pending.length}件）`;
			},
		};
	})();

	// ---- 要素の要約 ---------------------------------------------------------

	const ID_ATTRIBUTES = ['data-id', 'data-target-id', 'data-item-id', 'data-resource-id'];

	/**
	 * アカウントボタンのラベルには表示名とメールアドレスが入る（例: `Google アカウント: 名前 (メール)`）。
	 * 取得元が分かるよう、区切りの「:」より前だけを残し、名前とメールアドレスは伏せる。
	 */
	const redactPersonalLabel = (value) =>
		value.includes('@')
			? value.replace(/^([^:：]*[:：])[\s\S]*$/, '$1 （名前とメールアドレスは伏せる）')
			: value;

	const summarize = (element) => {
		if (!(element instanceof Element)) return null;
		const summary = { tag: element.tagName.toLowerCase() };
		for (const name of ['role', 'aria-label', 'data-tooltip', 'title', 'aria-selected', 'jsname']) {
			const value = element.getAttribute(name);
			if (value !== null) summary[name] = clip(redactPersonalLabel(value));
		}
		for (const name of ID_ATTRIBUTES) {
			const value = element.getAttribute(name);
			if (value !== null) summary[name] = value;
		}
		return summary;
	};

	const INTERACTIVE_ROLES = new Set([
		'button',
		'menuitem',
		'menuitemradio',
		'menuitemcheckbox',
		'option',
		'link',
		'tab',
	]);

	/**
	 * 操作の名前の候補を、押された要素から親へ 6 階層までさかのぼって集める。
	 * アイコンなど子要素が押されても、ボタン本体の aria-label・data-tooltip を拾えるようにする。
	 * 文字列そのものは、ボタン・メニュー項目など操作できる要素のものだけを使う（大きな領域の文字を誤検知しない）。
	 */
	const labelsOf = (element) => {
		const labels = [];
		for (
			let node = element, depth = 0;
			node instanceof Element && depth < 6;
			node = node.parentElement, depth += 1
		) {
			for (const name of ['aria-label', 'data-tooltip']) {
				const value = node.getAttribute(name);
				if (value && value.trim()) labels.push(clip(value, 60));
			}
			const role = node.getAttribute('role');
			if ((role && INTERACTIVE_ROLES.has(role)) || node.tagName === 'BUTTON') {
				const text = node.textContent;
				if (text && text.trim()) labels.push(clip(text, 60));
			}
		}
		return labels;
	};

	const matchDeleteLabel = (element, patterns) =>
		labelsOf(element).find((label) => patterns.some((pattern) => pattern.test(label))) ?? null;

	/** 深い階層で途中の祖先をまとめて隠すパンくずのボタン */
	const PATH_MENU_PATTERNS = [/パスを表示/, /show path/i];

	const TRASH_DROP_PATTERNS = [/ゴミ箱/, /trash/i, /\bbin\b/i];

	const ancestry = (element, depth = 8) => {
		const chain = [];
		for (
			let node = element;
			node instanceof Element && chain.length < depth;
			node = node.parentElement
		) {
			chain.push(summarize(node));
		}
		return chain;
	};

	const closestId = (element) => {
		for (let node = element; node instanceof Element; node = node.parentElement) {
			for (const name of ID_ATTRIBUTES) {
				const value = node.getAttribute(name);
				if (value) return { attribute: name, value };
			}
		}
		return null;
	};

	/** 画面上で選択されている項目の ID（aria-selected と data-id の組み合わせを候補にする） */
	const selectedIds = () => {
		const ids = new Set();
		for (const element of document.querySelectorAll('[aria-selected="true"]')) {
			const found = closestId(element) ?? findIdInside(element);
			if (found) ids.add(found.value);
		}
		return [...ids];
	};

	const findIdInside = (element) => {
		const inner = element.querySelector(ID_ATTRIBUTES.map((name) => `[${name}]`).join(','));
		if (!inner) return null;
		const name = ID_ATTRIBUTES.find((candidate) => inner.hasAttribute(candidate));
		return { attribute: name, value: inner.getAttribute(name) };
	};

	// ---- 削除操作の観測（#16） ---------------------------------------------

	const isProbeEvent = (event) => event.composedPath().includes(panel.host);

	const deleteIntent = (event) => {
		if (event.type === 'keydown') {
			if (!DELETE_KEYS.has(event.key)) return null;
			const target = event.target;
			const editing =
				target instanceof HTMLInputElement ||
				target instanceof HTMLTextAreaElement ||
				(target instanceof HTMLElement && target.isContentEditable);
			return editing ? null : `キー: ${event.key}`;
		}
		if (event.type === 'drop') {
			// ゴミ箱へのドロップだけを削除操作とみなす（フォルダ間の移動やアップロードは止めない）
			const label = matchDeleteLabel(event.target, TRASH_DROP_PATTERNS);
			return label ? `ゴミ箱へドロップ: ${label}` : null;
		}
		const label = matchDeleteLabel(event.target, DELETE_PATTERNS);
		return label ? `文言: ${label}` : null;
	};

	const OBSERVED_EVENTS = [
		'pointerdown',
		'mousedown',
		'pointerup',
		'mouseup',
		'click',
		'contextmenu',
		'keydown',
		'dragstart',
		'drop',
	];

	const onEvent = (event) => {
		if (isProbeEvent(event)) return;
		if (state.inspectMode && event.altKey && event.type === 'click') {
			event.preventDefault();
			event.stopImmediatePropagation();
			record('inspect', { ancestry: ancestry(event.target, 14), id: closestId(event.target) });
			return;
		}
		// パンくずの「パスを表示」を開いたら、表示が出そろうのを待って自動で現在地を記録する
		if (event.type === 'click' && matchDeleteLabel(event.target, PATH_MENU_PATTERNS)) {
			setTimeout(snapshotLocation, 800);
		}
		const intent = deleteIntent(event);
		// 削除と関係のないクリックまで記録すると読めなくなるため、右クリックと削除らしい操作だけ記録する
		// メニュー・ダイアログの中の操作は、削除の文言に当たらなくても記録する。
		// 止めた後にもう一度クリックすると確認ダイアログが出た件で、2 回目に何を押したのかを見るため
		const insidePopup =
			event.target instanceof Element &&
			event.target.closest('[role="menu"], [role="dialog"]') !== null &&
			(event.type === 'pointerdown' ||
				event.type === 'click' ||
				(event.type === 'keydown' && (event.key === 'Enter' || event.key === ' ')));
		// 全操作記録では、押した場所に関係なく pointerdown・click・keydown をすべて残す
		const recordAnyway =
			state.recordAll &&
			(event.type === 'pointerdown' || event.type === 'click' || event.type === 'keydown');
		if (!intent && event.type !== 'contextmenu' && !insidePopup && !recordAnyway) return;
		const blocked = Boolean(intent) && state.blockMode;
		if (blocked) {
			// 捕捉段階・同期処理の中で止める（FR-005）。非同期処理の前に呼ぶことが重要
			event.preventDefault();
			event.stopImmediatePropagation();
			// 遮断した瞬間の「ファイルパス」欄も残す（検索結果・最近使用などで所属フォルダが取れるかを見る）
			if (Date.now() - state.lastBlockedAt > 1000) setTimeout(snapshotLocation, 0);
			state.lastBlockedAt = Date.now();
		}
		record(blocked ? 'blocked' : 'event', {
			event: event.type,
			intent,
			key: event.type === 'keydown' ? event.key : undefined,
			modifiers: [
				event.ctrlKey && 'Ctrl',
				event.metaKey && 'Meta',
				event.shiftKey && 'Shift',
				event.altKey && 'Alt',
			]
				.filter(Boolean)
				.join('+'),
			target: summarize(event.target),
			targetId: closestId(event.target),
			selectedIds: selectedIds(),
			ancestry: ancestry(event.target, 5),
		});
	};

	for (const type of OBSERVED_EVENTS) {
		window.addEventListener(type, onEvent, { capture: true });
	}

	window.addEventListener('message', (event) => {
		// 拡張機能側とページ側では window が別物になるため、送信元はオリジンで確かめる
		if (event.origin !== location.origin || event.data?.source !== NETWORK_SOURCE) return;
		const { method, host, path, via, at } = event.data;
		if (!MUTATING_METHODS.has(method)) return;
		if (IGNORED_HOSTS.has(host) || IGNORED_PATHS.test(path)) return;
		if (READ_ONLY_PATH.test(path)) return;
		const sinceBlock = state.lastBlockedAt ? at - state.lastBlockedAt : null;
		record('request', {
			method,
			host,
			path,
			via,
			afterBlock: sinceBlock !== null && sinceBlock >= 0 && sinceBlock <= AFTER_BLOCK_WINDOW_MS,
		});
	});

	// ---- アカウント（#17・TG-008） -----------------------------------------

	const sha256 = async (text) => {
		const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
		return [...new Uint8Array(digest)]
			.slice(0, 6)
			.map((byte) => byte.toString(16).padStart(2, '0'))
			.join('');
	};

	/** 画面上のメールアドレスの出どころを集める。どの要素から取れるかを調べるのが目的 */
	const findAccountCandidates = () => {
		const candidates = [];
		for (const element of document.querySelectorAll('[aria-label], [data-email], [title]')) {
			for (const name of ['aria-label', 'data-email', 'title']) {
				const value = element.getAttribute(name);
				const emails = value?.match(EMAIL);
				if (emails)
					candidates.push({
						email: emails[0],
						attribute: name,
						element: summarize(element),
					});
			}
		}
		return candidates;
	};

	const checkAccount = async () => {
		const candidates = findAccountCandidates();
		const emails = [...new Set(candidates.map((candidate) => candidate.email.toLowerCase()))];
		const accountIndex = location.pathname.match(ACCOUNT_PATH)?.[1] ?? null;
		const hashes = await Promise.all(emails.map(sha256));
		const signature = `${accountIndex}|${hashes.join(',')}`;
		if (signature === state.account) return;
		const previous = state.account;
		state.account = signature;
		record(previous === null ? 'account' : 'account-changed', {
			accountIndex,
			emails: emails.map((email, index) => ({ masked: maskEmail(email), hash: hashes[index] })),
			sources: candidates
				.slice(0, 6)
				.map(({ email, ...rest }) => ({ ...rest, masked: maskEmail(email) })),
		});
	};

	// ---- 祖先フォルダ（#17・TG-003） ---------------------------------------

	const BREADCRUMB_HINTS = /パンくず|breadcrumb|マイドライブ|my drive|共有ドライブ|shared drives?/i;
	/** 左側のメニュー（ホーム・ゴミ箱・保存容量など）をパンくずと取り違えないための目印 */
	const SIDEBAR_HINTS = /保存容量|storage/i;

	const findBreadcrumbs = () => {
		const results = [];
		for (const element of document.querySelectorAll(
			'[role="navigation"], nav, [role="list"], [role="toolbar"]',
		)) {
			const label = element.getAttribute('aria-label') ?? '';
			const text = element.textContent ?? '';
			if (!BREADCRUMB_HINTS.test(label) && !BREADCRUMB_HINTS.test(text.slice(0, 200))) continue;
			if (SIDEBAR_HINTS.test(text)) continue;
			const items = [
				...element.querySelectorAll(
					'[data-id], a[href*="/folders/"], [role="button"], [role="link"]',
				),
			]
				.slice(0, 30)
				.map((item) => ({
					text: clip(item.getAttribute('aria-label') || item.textContent, 40),
					id: closestId(item)?.value ?? item.getAttribute('href')?.match(FOLDER_PATH)?.[1] ?? null,
					...summarize(item),
				}));
			if (items.length > 0) results.push({ container: summarize(element), items });
		}
		return results.slice(0, 4);
	};

	/**
	 * 指定した ID を属性の値に含む要素を、ページ全体から探す。
	 * パンくずの構造に頼らず、現在のフォルダ ID がどこに書かれているかを見つけるためのもの。
	 */
	const findIdOccurrences = (id) => {
		if (!id) return [];
		const found = [];
		for (const element of document.querySelectorAll('*')) {
			if (element === panel.host) continue;
			for (const attribute of element.attributes) {
				if (!attribute.value.includes(id)) continue;
				found.push({
					attribute: attribute.name,
					value: clip(attribute.value, 120),
					text: clip(element.textContent, 40),
					ancestry: ancestry(element, 6),
				});
				break;
			}
			if (found.length >= 12) break;
		}
		return found;
	};

	/** 一覧の行の外にある data-id（パンくずや詳細パネルの項目の候補） */
	const findIdsOutsideRows = () =>
		[...document.querySelectorAll(ID_ATTRIBUTES.map((name) => `[${name}]`).join(','))]
			.filter((element) => !element.closest('[role="row"], [role="gridcell"], [role="option"]'))
			.slice(0, 25)
			.map((element) => ({
				id: closestId(element)?.value ?? null,
				text: clip(element.getAttribute('aria-label') || element.textContent, 40),
				...summarize(element),
				parent: summarize(element.parentElement),
			}));

	/**
	 * 項目を選んだときに一覧の下に出る「ファイルパス」ツールバーの項目（`data-breadcrumb-id`）を、並び順で集める。
	 * 画面上部のパンくずではなく、選択中の項目の所属フォルダの道筋（検索結果などで使えるかを見る）。
	 * 省略表示（…）で隠れた祖先が DOM に残っているかも、ここで分かる。
	 */
	/**
	 * 画面上部のパンくず（現在のフォルダまでの道筋）を項目ごとに記録する。
	 * 実機では `[role=listitem]` の中の `[role=link][data-id]` に祖先フォルダの ID が入っていた。
	 * その一覧の入れ物を見つけ、ID のない項目（現在地・省略の「…」）も含めて並び順に残す。
	 */
	const findPathList = () => {
		const anchor = [...document.querySelectorAll('[role="listitem"] [data-id]')].find(
			(element) => !element.closest('[role="row"], [role="gridcell"], [role="option"]'),
		);
		const list = anchor?.closest('[role="list"]');
		if (!list) return null;
		return {
			container: summarize(list),
			parent: summarize(list.parentElement),
			items: [...list.querySelectorAll('[role="listitem"]')].map((item) => {
				const idElement = item.querySelector('[data-id]');
				return {
					text: clip(item.textContent, 40),
					id: idElement?.getAttribute('data-id') ?? null,
					visible: item.getClientRects().length > 0,
					interactive: summarize(item.querySelector('[role="link"], [role="button"], button')),
				};
			}),
		};
	};

	/** 開いているメニュー（パンくずの「…」を開いたときなど）の項目と ID */
	const findOpenMenus = () =>
		[...document.querySelectorAll('[role="menu"], [role="listbox"], [role="dialog"]')]
			.filter((menu) => menu.getClientRects().length > 0 && !panel.host.contains(menu))
			.map((menu) => ({
				menu: summarize(menu),
				items: [
					...menu.querySelectorAll('[role="menuitem"], [role="option"], [role="link"], [data-id]'),
				]
					.slice(0, 30)
					.map((item) => ({
						text: clip(item.getAttribute('aria-label') || item.textContent, 40),
						id:
							item.getAttribute('data-id') ??
							item.querySelector('[data-id]')?.getAttribute('data-id') ??
							null,
					})),
			}));

	const findBreadcrumbIds = () =>
		[...document.querySelectorAll('[data-breadcrumb-id]')].map((element) => ({
			id: element.getAttribute('data-breadcrumb-id'),
			text: clip(element.getAttribute('data-tooltip') || element.textContent, 40),
			visible: element.getClientRects().length > 0,
			container: summarize(element.closest('[role="toolbar"], [role="menu"], [role="dialog"]')),
		}));

	const snapshotLocation = () => {
		const folderIdFromUrl = location.pathname.match(FOLDER_PATH)?.[1] ?? null;
		record('location', {
			folderIdFromUrl,
			pathList: findPathList(),
			openMenus: findOpenMenus(),
			breadcrumbIds: findBreadcrumbIds(),
			folderIdOccurrences: findIdOccurrences(folderIdFromUrl),
			idsOutsideRows: findIdsOutsideRows(),
			accountIndex: location.pathname.match(ACCOUNT_PATH)?.[1] ?? null,
			lang: document.documentElement.lang || null,
			browserLanguage: navigator.language,
			breadcrumbs: findBreadcrumbs(),
		});
	};

	const onUrlChange = () => {
		if (location.href === state.url) return;
		state.url = location.href;
		// Drive は画面遷移後に DOM を描き直すため、少し待ってから読む
		setTimeout(snapshotLocation, 1500);
		void checkAccount();
	};

	// ---- 操作パネル --------------------------------------------------------

	const panel = (() => {
		const host = document.createElement('div');
		host.setAttribute('data-drive-guard-probe', '');
		const root = host.attachShadow({ mode: 'closed' });
		root.innerHTML = `
			<style>
				:host { all: initial; }
				.box { position: fixed; right: 12px; bottom: 12px; z-index: 2147483647; width: 360px;
					font: 12px/1.4 system-ui, sans-serif; color: #111; background: #fffbe6;
					border: 2px solid #b45309; border-radius: 8px; box-shadow: 0 4px 16px rgba(0,0,0,.25); }
				header { display: flex; align-items: center; gap: 6px; padding: 6px 8px; background: #fde68a; border-radius: 6px 6px 0 0; }
				header strong { flex: 1; }
				.body { padding: 6px 8px; display: grid; gap: 6px; }
				.collapsed .body { display: none; }
				label { display: flex; gap: 6px; align-items: center; }
				.row { display: flex; gap: 6px; flex-wrap: wrap; }
				button { font: inherit; padding: 2px 8px; border: 1px solid #92400e; border-radius: 4px; background: #fff; cursor: pointer; }
				ol { margin: 0; padding-left: 18px; max-height: 180px; overflow: auto; font-family: ui-monospace, monospace; font-size: 11px; }
				.blocked { color: #b91c1c; font-weight: bold; }
				.warn { color: #b91c1c; }
				.status { font-size: 11px; color: #555; }
			</style>
			<div class="box">
				<header><strong>Drive Guard 検証プローブ 0.0.9</strong><button data-action="toggle">－</button></header>
				<div class="body">
					<label><input type="checkbox" data-action="block"> 遮断モード（削除らしい操作を捕捉段階で止める）</label>
					<label><input type="checkbox" data-action="inspect"> 調査モード（Alt+クリックで要素の属性を記録）</label>
					<label><input type="checkbox" data-action="all"> 全操作記録（すべてのクリックとキーを記録）</label>
					<div class="row">
						<button data-action="location">現在地を記録</button>
						<button data-action="copy">ログをコピー</button>
						<button data-action="clear">消去</button>
					</div>
					<div class="status" data-role="status"></div>
					<ol data-role="log"></ol>
				</div>
			</div>`;
		const list = root.querySelector('[data-role="log"]');
		const status = root.querySelector('[data-role="status"]');
		const box = root.querySelector('.box');

		const describe = (entry) => {
			switch (entry.type) {
				case 'blocked':
				case 'event':
					return `${entry.type === 'blocked' ? '遮断' : '観測'} ${entry.event} ${entry.intent ?? ''} 対象ID=${entry.targetId?.value ?? 'なし'} 選択=${entry.selectedIds.length}件`;
				case 'request':
					return `${entry.afterBlock ? '⚠ 遮断後に送信 ' : ''}${entry.method} ${entry.host}${entry.path}`;
				case 'account':
				case 'account-changed':
					return `${entry.type === 'account' ? 'アカウント' : 'アカウント変更'} u=${entry.accountIndex} ${entry.emails.map((email) => email.masked).join(', ') || '（メール見つからず）'}`;
				case 'location':
					return `現在地 フォルダ=${entry.folderIdFromUrl ?? 'なし'} 上部パンくず=${entry.pathList?.items.length ?? 0}項目（ID付き${entry.pathList?.items.filter((item) => item.id).length ?? 0}） 開いたメニュー=${entry.openMenus.length}件 選択項目のパス=${entry.breadcrumbIds.length}件 ID出現=${entry.folderIdOccurrences.length}件 行外ID=${entry.idsOutsideRows.length}件 パンくず候補=${entry.breadcrumbs.length}件 lang=${entry.lang}`;
				case 'inspect':
					return `調査 ${entry.ancestry.length}階層 ID=${entry.id?.value ?? 'なし'}`;
				default:
					return entry.type;
			}
		};

		const updateStatus = () => {
			status.textContent = `記録 ${state.log.length}件 ／ 遮断モード ${state.blockMode ? 'ON' : 'OFF'} ／ 調査モード ${state.inspectMode ? 'ON' : 'OFF'} ／ ${sink.describe()}`;
		};

		root.addEventListener('click', async (event) => {
			const action =
				event.target instanceof Element ? event.target.getAttribute('data-action') : null;
			if (action === 'toggle') box.classList.toggle('collapsed');
			if (action === 'location') snapshotLocation();
			if (action === 'clear') {
				state.log.length = 0;
				list.replaceChildren();
			}
			if (action === 'copy') {
				const header = {
					probe: 'drive-guard-probe 0.0.9',
					copiedAt: new Date().toISOString(),
					userAgent: navigator.userAgent,
					lang: document.documentElement.lang || null,
				};
				await navigator.clipboard.writeText(JSON.stringify({ header, log: state.log }, null, 2));
				status.textContent = `${state.log.length}件をコピーしました`;
				return;
			}
			updateStatus();
		});
		root.addEventListener('change', (event) => {
			const action =
				event.target instanceof Element ? event.target.getAttribute('data-action') : null;
			if (action === 'block') state.blockMode = event.target.checked;
			if (action === 'inspect') state.inspectMode = event.target.checked;
			if (action === 'all') state.recordAll = event.target.checked;
			// あとでログだけを読んでも、どのモードで操作したかが分かるように切り替えを残す
			if (action === 'block' || action === 'inspect' || action === 'all') {
				record('mode', {
					blockMode: state.blockMode,
					inspectMode: state.inspectMode,
					recordAll: state.recordAll,
				});
			}
			updateStatus();
		});

		return {
			host,
			updateStatus,
			mount() {
				document.documentElement.append(host);
				updateStatus();
			},
			render(entry) {
				const item = document.createElement('li');
				item.textContent = describe(entry);
				if (entry.type === 'blocked') item.className = 'blocked';
				if (entry.type === 'request' && entry.afterBlock) item.className = 'warn';
				list.append(item);
				while (list.childElementCount > 200) list.firstElementChild.remove();
				list.scrollTop = list.scrollHeight;
				updateStatus();
			},
		};
	})();

	// ---- 起動 --------------------------------------------------------------

	const start = () => {
		panel.mount();
		record('session', {
			probe: 'drive-guard-probe 0.0.9',
			userAgent: navigator.userAgent,
			lang: document.documentElement.lang || null,
		});
		snapshotLocation();
		void checkAccount();
		// Drive は 1 ページのアプリのため、URL とアカウントを定期的に確かめる
		setInterval(() => {
			onUrlChange();
			void checkAccount();
		}, 2000);
	};

	if (document.readyState === 'loading') {
		document.addEventListener('DOMContentLoaded', start, { once: true });
	} else {
		start();
	}
})();
