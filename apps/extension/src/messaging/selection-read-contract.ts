/**
 * Service Worker → Content Script の「選択中のリソースの読み取り」の契約（要件 FR-002、14.4）。
 *
 * 他のメッセージ（message-contract.ts）は Content Script から Service Worker への向きで、送信元の検証規則が異なるため分ける。
 * Content Script は画面から読み取った値を返すだけで、登録の可否や保護設定は扱わない。
 * 応答は外部入力として、Service Worker 側で Zod により検証してから使う。
 */
import { z } from 'zod';
import { AccountObservationSchema } from '@/src/accounts/account-observation';
import { OperationTargetSchema, ScreenContextSchema } from '@/src/messaging/message-contract';

export const SELECTION_READ_CHANNEL = 'drive-guard.selection-read';

export const SelectionReadRequestSchema = z.strictObject({
	channel: z.literal(SELECTION_READ_CHANNEL),
	version: z.literal(1),
});
export const SELECTION_READ_REQUEST: z.infer<typeof SelectionReadRequestSchema> = {
	channel: SELECTION_READ_CHANNEL,
	version: 1,
};

/** 画面で選択中のリソース */
export const SelectedResourceSchema = OperationTargetSchema.extend({
	/** 種別を画面の文言から確認できたか。false の場合、resourceType は推定値で登録には使わない */
	typeConfirmed: z.boolean(),
});
export type SelectedResource = z.infer<typeof SelectedResourceSchema>;

export const SelectionReadResponseSchema = z.discriminatedUnion('status', [
	z.strictObject({
		status: z.literal('SELECTED'),
		resources: z.array(SelectedResourceSchema).min(1),
		screen: ScreenContextSchema,
		account: AccountObservationSchema,
	}),
	z.strictObject({
		status: z.literal('UNAVAILABLE'),
		/** NO_TARGETS: 選択がない。INVALID_TARGET: ID 等を正しく読み取れない行がある */
		reason: z.enum(['NO_TARGETS', 'INVALID_TARGET']),
	}),
]);
export type SelectionReadResponse = z.infer<typeof SelectionReadResponseSchema>;
