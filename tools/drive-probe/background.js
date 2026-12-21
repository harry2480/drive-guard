// probe.js から受け取ったログを、ローカルの受信サーバー（log-server.mjs）へ送る。
// Content Script からは Drive のページの制約（CSP・CORS）を受けるため、Service Worker から送る。
// 送り先は 127.0.0.1 だけ。受信サーバーが動いていなければ送らずに失敗を返す。
const LOG_ENDPOINT = 'http://127.0.0.1:8765/log';

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
	if (message?.type !== 'drive-guard-probe:log' || !Array.isArray(message.entries)) return false;
	fetch(LOG_ENDPOINT, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(message.entries),
	})
		.then((response) => sendResponse({ ok: response.ok }))
		.catch(() => sendResponse({ ok: false }));
	return true;
});
