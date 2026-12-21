import {
	isSensitiveKey,
	MAX_ERROR_MESSAGE_LENGTH,
	MAX_STACK_TRACE_LENGTH,
	REDACTED,
	sanitizeErrorDetails,
	sanitizeErrorMessage,
	sanitizeStackTrace,
	sanitizeText,
	sanitizeUrl,
} from '@/src/logging/sanitize';
import { describe, expect, it } from 'vitest';

// テスト用のダミー値。実在の秘密情報ではない
const DUMMY_JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJkdW1teSJ9.ZHVtbXlzaWduYXR1cmU';
const DUMMY_ACCESS_TOKEN = 'ya29.dummy-access-token_value';
const DUMMY_REFRESH_TOKEN = '1//0dummy-refresh-token';
const DUMMY_HASH = '$argon2id$v=19$m=65536,t=3,p=4$ZHVtbXlzYWx0$ZHVtbXloYXNo';
const DUMMY_HEX_DIGEST = 'a'.repeat(64);

describe('isSensitiveKey', () => {
	it.each([
		'accessToken',
		'refresh_token',
		'Authorization',
		'Cookie',
		'set-cookie',
		'password',
		'passwordHash',
		'recoveryCode',
		'privateKey',
		'clientDataJSON',
		'authenticatorData',
		'challenge',
		'assertion',
		'signature',
		'grantSecret',
		'apiKey',
		'code',
		'pwd',
		'responseBody',
		'fileContent',
	])('%s は機密キーとみなす', (key) => {
		expect(isSensitiveKey(key)).toBe(true);
	});

	it.each(['operationId', 'errorCode', 'resourceCount', 'module', 'keyboardLayout', 'result'])(
		'%s は機密キーとみなさない',
		(key) => {
			expect(isSensitiveKey(key)).toBe(false);
		},
	);
});

describe('sanitizeText', () => {
	it('機密情報を含まない文字列はそのまま返す', () => {
		const text = 'operation=DELETE resourceCount=3 errorCode=AUTH_FAILED';
		expect(sanitizeText(text)).toBe(text);
	});

	it('Authorization・Cookie・Set-Cookie ヘッダーの値を除去する', () => {
		const text = [
			'Authorization: Bearer abc.def',
			'Proxy-Authorization: Basic Zm9vOmJhcg==',
			'Cookie: SID=dummy; HSID=dummy2',
			'set-cookie=NID=dummy',
		].join('\n');
		const result = sanitizeText(text);
		expect(result).toBe(
			[
				`Authorization: ${REDACTED}`,
				`Proxy-Authorization: ${REDACTED}`,
				`Cookie: ${REDACTED}`,
				`set-cookie=${REDACTED}`,
			].join('\n'),
		);
	});

	it('ヘッダー名なしの Bearer 資格情報を除去する', () => {
		expect(sanitizeText('sent bearer abc123.xyz to server')).toBe(
			`sent bearer ${REDACTED} to server`,
		);
	});

	it('JWT・Google のアクセストークン・リフレッシュトークンを値パターンで除去する', () => {
		const result = sanitizeText(
			`id ${DUMMY_JWT} access ${DUMMY_ACCESS_TOKEN} refresh ${DUMMY_REFRESH_TOKEN}`,
		);
		expect(result).toBe(`id ${REDACTED} access ${REDACTED} refresh ${REDACTED}`);
	});

	it('Google API キーとクライアントシークレットを除去する', () => {
		const apiKey = `AIza${'x'.repeat(35)}`;
		const result = sanitizeText(`k ${apiKey} s GOCSPX-dummySecret`);
		expect(result).toBe(`k ${REDACTED} s ${REDACTED}`);
	});

	it('パスワードハッシュ（Argon2・bcrypt）を除去する', () => {
		const bcrypt = '$2b$10$dummydummydummydummydu';
		expect(sanitizeText(`stored ${DUMMY_HASH} and ${bcrypt}`)).toBe(
			`stored ${REDACTED} and ${REDACTED}`,
		);
	});

	it('PEM 形式の秘密鍵を終端の有無にかかわらず除去する', () => {
		const pem = '-----BEGIN PRIVATE KEY-----\nZHVtbXk=\n-----END PRIVATE KEY-----';
		expect(sanitizeText(`key:\n${pem}\nafter`)).toBe(`key:\n${REDACTED}\nafter`);
		expect(sanitizeText('-----BEGIN EC PRIVATE KEY-----\nZHVtbXk=')).toBe(REDACTED);
	});

	it('ハッシュ値や認証チャレンジ等の長い不透明な文字列を除去する', () => {
		expect(sanitizeText(`digest ${DUMMY_HEX_DIGEST} end`)).toBe(`digest ${REDACTED} end`);
		const shortId = '1AbCdEfGhIjKlMnOpQrStUvWxYz012345';
		expect(sanitizeText(`file ${shortId}`)).toBe(`file ${shortId}`);
	});

	it('機密キー名の key=value・key: value・JSON 形式の値を除去する', () => {
		expect(sanitizeText('password=hunter2 mode=strict')).toBe(`password=${REDACTED} mode=strict`);
		expect(sanitizeText('recoveryCode: ABCD-EFGH')).toBe(`recoveryCode: ${REDACTED}`);
		expect(sanitizeText('{"challenge":"abc def","result":"FAILED"}')).toBe(
			`{"challenge":"${REDACTED}","result":"FAILED"}`,
		);
		expect(sanitizeText("{'assertion': 'raw'}")).toBe(`{'assertion': '${REDACTED}'}`);
	});

	it('機密でないキーの値に埋め込まれた機密の組も除去する', () => {
		expect(sanitizeText('redirect=https://example.test/?token=dummy&page=2')).toBe(
			`redirect=https://example.test/?token=${REDACTED}&page=2`,
		);
	});

	it('除去済みの値を二重に置き換えない', () => {
		expect(sanitizeText(sanitizeText('password=hunter2'))).toBe(`password=${REDACTED}`);
	});

	it('maxLength を超える場合は除去後に切り詰める', () => {
		const result = sanitizeText(`password=secret ${'x'.repeat(100)}`, 20);
		expect(result).toBe(`password=${REDACTED} …[TRUNCATED]`);
		expect(result).not.toContain('secret');
	});

	it('maxLength 以内なら切り詰めない', () => {
		expect(sanitizeText('short', 10)).toBe('short');
	});
});

describe('sanitizeUrl', () => {
	it('クエリ・フラグメント中のトークン類を除去し、それ以外は残す', () => {
		const url =
			'https://example.test/cb?state=ok&access_token=dummy&code=dummycode#id_token=dummy&x=1';
		expect(sanitizeUrl(url)).toBe(
			`https://example.test/cb?state=ok&access_token=${REDACTED}&code=${REDACTED}#id_token=${REDACTED}&x=1`,
		);
	});

	it('URL のユーザー情報を除去する', () => {
		expect(sanitizeUrl('https://user:pass@example.test/path')).toBe(
			`https://${REDACTED}@example.test/path`,
		);
	});

	it('Drive のファイル URL はそのまま残す', () => {
		const url = 'https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrStUvWxYz012345';
		expect(sanitizeUrl(url)).toBe(url);
	});
});

describe('sanitizeErrorMessage と sanitizeStackTrace', () => {
	it('エラーメッセージ中のトークンを除去し、上限で切り詰める', () => {
		const message = `request failed: Authorization: Bearer ${DUMMY_ACCESS_TOKEN}`;
		expect(sanitizeErrorMessage(message)).toBe(`request failed: Authorization: ${REDACTED}`);
		const long = sanitizeErrorMessage('m '.repeat(MAX_ERROR_MESSAGE_LENGTH));
		expect(long).toHaveLength(MAX_ERROR_MESSAGE_LENGTH + '…[TRUNCATED]'.length);
		expect(long.endsWith('[TRUNCATED]')).toBe(true);
	});

	it('スタックトレース中の URL のトークンを除去し、上限で切り詰める', () => {
		const stack = [
			'Error: boom',
			'    at fetchMeta (chrome-extension://abc/background.js?token=dummy:10:5)',
		].join('\n');
		const result = sanitizeStackTrace(stack);
		expect(result).toContain(`token=${REDACTED}`);
		expect(result).not.toContain('token=dummy');
		const long = sanitizeStackTrace('at x\n'.repeat(MAX_STACK_TRACE_LENGTH));
		expect(long.endsWith('[TRUNCATED]')).toBe(true);
	});
});

describe('sanitizeErrorDetails', () => {
	it('AC-060: 機密情報を含むエラーからメッセージ・スタックトレースとも機密情報を除外する', () => {
		const error = new Error(
			`auth failed password=hunter2 token ${DUMMY_JWT} recoveryCode=ABCD-EFGH-IJKL`,
		);
		error.stack = `Error: ${error.message}\n    at verify (chrome-extension://abc/auth.js?access_token=${DUMMY_ACCESS_TOKEN}:1:1)`;

		const details = sanitizeErrorDetails(error);

		for (const secret of ['hunter2', DUMMY_JWT, 'ABCD-EFGH-IJKL', DUMMY_ACCESS_TOKEN]) {
			expect(details.errorMessage).not.toContain(secret);
			expect(details.stackTrace).not.toContain(secret);
		}
		expect(details.errorMessage).toBe(
			`Error: auth failed password=${REDACTED} token ${REDACTED} recoveryCode=${REDACTED}`,
		);
	});

	it('スタックトレースのない Error は stackTrace を null にする', () => {
		const error = new TypeError('bad input');
		error.stack = undefined;
		expect(sanitizeErrorDetails(error)).toEqual({
			errorMessage: 'TypeError: bad input',
			stackTrace: null,
		});
	});

	it('文字列はサニタイズしてメッセージにする', () => {
		expect(sanitizeErrorDetails(`Cookie: SID=dummy`)).toEqual({
			errorMessage: `Cookie: ${REDACTED}`,
			stackTrace: null,
		});
	});

	it.each([
		[42, '42'],
		[false, 'false'],
		[10n, '10'],
	])('プリミティブ %s は文字列化する', (value, expected) => {
		expect(sanitizeErrorDetails(value)).toEqual({ errorMessage: expected, stackTrace: null });
	});

	it.each([[{ password: 'hunter2' }], [null], [undefined], [Symbol('s')]])(
		'Error 以外のオブジェクト等は中身を文字列化しない',
		(value) => {
			expect(sanitizeErrorDetails(value)).toEqual({ errorMessage: null, stackTrace: null });
		},
	);
});
