// 検証プローブのログを受け取り、ローカルのファイルに追記するだけの小さなサーバー。
// 127.0.0.1 だけで待ち受け、外部からは接続できない。保存先は Git の管理外（tools/drive-probe/logs/）。
//
//   node tools/drive-probe/log-server.mjs
//
import { appendFileSync, mkdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HOST = '127.0.0.1';
const PORT = 8765;
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const logDir = join(dirname(fileURLToPath(import.meta.url)), 'logs');
const logFile = join(logDir, `probe-${new Date().toISOString().slice(0, 10)}.jsonl`);

mkdirSync(logDir, { recursive: true });

const server = createServer((request, response) => {
	if (request.method !== 'POST' || request.url !== '/log') {
		response.writeHead(404).end();
		return;
	}
	let size = 0;
	const chunks = [];
	request.on('data', (chunk) => {
		size += chunk.length;
		if (size > MAX_BODY_BYTES) {
			response.writeHead(413).end();
			request.destroy();
			return;
		}
		chunks.push(chunk);
	});
	request.on('end', () => {
		if (response.writableEnded) return;
		try {
			const entries = JSON.parse(Buffer.concat(chunks).toString('utf8'));
			if (!Array.isArray(entries)) throw new Error('配列ではない');
			appendFileSync(logFile, entries.map((entry) => `${JSON.stringify(entry)}\n`).join(''));
			response.writeHead(204).end();
		} catch (error) {
			console.error('受け取ったログを保存できませんでした:', error.message);
			response.writeHead(400).end();
		}
	});
});

server.listen(PORT, HOST, () => {
	console.log(`検証プローブのログを待ち受けています: http://${HOST}:${PORT}/log`);
	console.log(`保存先: ${logFile}`);
});
