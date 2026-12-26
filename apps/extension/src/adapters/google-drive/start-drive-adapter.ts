import {
	createDeleteEvaluator,
	type DeleteEvaluationOutcome,
} from '@/src/adapters/google-drive/drive-delete-evaluation';
import { installDeleteInterceptor } from '@/src/adapters/google-drive/drive-delete-interceptor';
import { collectDeleteSnapshot } from '@/src/adapters/google-drive/drive-delete-snapshot';
import type { Logger } from '@/src/logging/logger';
import type { GenerateId } from '@/src/logging/trace-context';
import { createMessageSender, type MessageTransport } from '@/src/messaging/message-sender';

/**
 * Drive Adapter を開始する（Content Script から呼ぶ）。
 * 削除操作を同期的に遮断し、イベント発生時点の画面の情報を読み取ってから、非同期で判定を依頼する。
 */
export type DriveAdapterDependencies = {
	/** リスナーを登録し、DOM と URL を読む対象。本番では window */
	readonly window: Pick<
		Window,
		'addEventListener' | 'removeEventListener' | 'document' | 'location'
	>;
	readonly transport: MessageTransport;
	/** Content Script 用の Logger（ログはページのオリジンでは永続保存できない） */
	readonly logger: Logger;
	readonly now: () => number;
	readonly generateId: GenerateId;
	/** 画面の読み取り・判定の依頼が失敗した場合の報告先。操作は遮断したままになる */
	readonly onError: (error: unknown) => void;
	/** 判定の依頼が終わったときに呼ぶ（単体テスト用） */
	readonly onEvaluated?: (outcome: DeleteEvaluationOutcome) => void;
};

/** Drive Adapter を開始する。戻り値の関数で停止する */
export const startDriveAdapter = (deps: DriveAdapterDependencies): (() => void) => {
	const { window, logger, generateId, onError } = deps;
	const evaluate = createDeleteEvaluator({
		sender: createMessageSender({ transport: deps.transport, logger }),
		logger,
		generateId,
	});
	return installDeleteInterceptor({
		target: window,
		now: deps.now,
		onDeleteGesture: (gesture) => {
			let snapshot: ReturnType<typeof collectDeleteSnapshot>;
			try {
				snapshot = collectDeleteSnapshot(window.document, window.location.href, gesture);
			} catch (error) {
				// 遮断は済んでいる。画面を読み取れない場合は判定を依頼せず、エラーとして報告する
				onError(error);
				return;
			}
			evaluate(snapshot).then((outcome) => deps.onEvaluated?.(outcome), onError);
		},
	});
};
