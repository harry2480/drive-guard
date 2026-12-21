import { Dexie, type EntityTable } from 'dexie';
import type { LogEntry } from '@/src/schemas/log-entry';

/**
 * 構造化ログを保存する IndexedDB（Dexie）の定義（要件 FR-035、12.1）。
 *
 * ログは件数・容量が大きく、ローテーション（#27）で頻繁に削除されるため、
 * 設定や保護対象とは別のデータベースに分けてスキーマ移行の影響範囲を限定する。
 */

/** 既定のデータベース名 */
const LOG_DATABASE_NAME = 'drive-guard-logs';

/** IndexedDB に保存するログレコード。sizeBytes はシリアライズ済み LogEntry の UTF-8 バイト数 */
export type StoredLogRecord = LogEntry & {
	readonly sizeBytes: number;
};

/**
 * インデックス定義。FR-038 の検索条件（日時範囲、レベル、分類、アカウント、リソースID、Trace ID、
 * Span ID、操作種別、実行結果、エラーコード、モジュール）に対応する。
 * null の値は IndexedDB のキーにならないため、そのレコードは該当インデックスに現れない。
 * フリーワード検索はインデックスを使わず走査で行う。
 * sizeBytes は論理容量の集計でレコード本体を読まずにキーだけ取得するために使う。
 */
const LOG_STORE_SCHEMA_V1 = [
	'&id',
	'timestamp',
	'level',
	'category',
	'module',
	'accountId',
	'*resourceIds',
	'traceId',
	'spanId',
	'operation',
	'result',
	'errorCode',
	'sizeBytes',
	'[level+timestamp]',
].join(', ');

export type LogDatabase = Dexie & {
	logs: EntityTable<StoredLogRecord, 'id'>;
};

/** ログ用のデータベースを生成する。テストではデータベース名を分けて独立させる */
export const createLogDatabase = (name: string = LOG_DATABASE_NAME): LogDatabase => {
	const db = new Dexie(name) as LogDatabase;
	db.version(1).stores({ logs: LOG_STORE_SCHEMA_V1 });
	return db;
};
