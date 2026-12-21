// ページ側（MAIN world）で fetch・XMLHttpRequest の送信を観測し、probe.js に知らせる。
// 目的は「遮断したあとに Drive が変更系のリクエストを送ったか」を確かめることだけ。
// 記録するのはメソッド・ホスト・パスと送信時刻のみで、クエリ・本文・ヘッダーは読まない（認証情報を扱わない）。
// リクエストの中身を書き換えたり、止めたりはしない。
(() => {
	'use strict';
	const SOURCE = 'drive-guard-probe:network';

	const report = (method, url, via) => {
		let host;
		let path;
		try {
			const parsed = new URL(String(url), location.href);
			host = parsed.host;
			path = parsed.pathname;
		} catch {
			host = '';
			path = '(解釈できないURL)';
		}
		window.postMessage(
			{
				source: SOURCE,
				method: String(method || 'GET').toUpperCase(),
				host,
				path,
				via,
				at: Date.now(),
			},
			location.origin,
		);
	};

	const originalFetch = window.fetch;
	window.fetch = function (input, init) {
		const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
		const url = input instanceof Request ? input.url : input;
		report(method, url, 'fetch');
		return originalFetch.apply(this, arguments);
	};

	const originalOpen = XMLHttpRequest.prototype.open;
	const originalSend = XMLHttpRequest.prototype.send;
	const pending = new WeakMap();
	XMLHttpRequest.prototype.open = function (method, url) {
		pending.set(this, { method, url });
		return originalOpen.apply(this, arguments);
	};
	XMLHttpRequest.prototype.send = function () {
		const info = pending.get(this);
		if (info) report(info.method, info.url, 'xhr');
		return originalSend.apply(this, arguments);
	};

	const originalBeacon = navigator.sendBeacon?.bind(navigator);
	if (originalBeacon) {
		navigator.sendBeacon = (url, data) => {
			report('POST', url, 'beacon');
			return originalBeacon(url, data);
		};
	}
})();
