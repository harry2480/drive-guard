import { z } from 'zod';
import type { ErrorCode } from '@/src/errors/error-codes';
import type { OperationOutcomeResult } from '@/src/operations/operation-record-manager';
import { IdentifierSchema, TimestampSchema } from '@/src/schemas/common';
import type { OperationType } from '@/src/schemas/enums';

/**
 * 操作の実行結果を、Drive 上で観測した証拠から確認する（要件 7.5、FR-027、AC-048）。
 *
 * 「操作を許可した」「Content Script が成功を報告した」ことと「Drive 上で操作が完了した」ことを区別し、
 * 十分な証拠がない結果は成功にせず UNKNOWN（OPERATION_RESULT_UNKNOWN）とする。
 *
 * - ゴミ箱への移動（TRASH）は、trashed 情報（ResourceMetadata.trashed、要件 12.4）または
 *   ゴミ箱での表示で確認する。一覧からの消失だけでは確定しない（移動・絞り込みでも消えるため）
 * - 完全削除（PERMANENT_DELETE）は、404 応答（NOT_FOUND）だけでは確定しない
 *   （権限の喪失・アカウントの違いでも 404 になるため）。一覧からの消失と 404 の両方がそろった場合だけ確定する
 * - それ以外の操作は、初期版では確認手段がないため UNKNOWN とする
 * - 実行を許可する前に観測した証拠（古い情報）は使わない
 * - 完了を示す証拠と矛盾する証拠（trashed=false、一覧に残っている等）が同時にある場合は UNKNOWN とする。
 *   画面の反映遅れがあり得るため、観測だけで FAILED とは断定しない
 *
 * 証拠の取得（Drive の画面からの確認）は Drive Adapter が担当し、ここは副作用のない純粋関数とする。
 */

const evidenceBase = {
	resourceId: IdentifierSchema,
	observedAt: TimestampSchema,
};

/**
 * リソースごとの証拠。Drive Adapter から受け取る外部入力のため Zod で検証する。
 * - TRASHED_STATE: リソースの trashed 情報（ResourceMetadata.trashed）
 * - SHOWN_IN_TRASH: ゴミ箱の一覧に表示されている
 * - REMOVED_FROM_LIST: 操作前に表示されていた一覧から消えた
 * - STILL_LISTED: 操作前に表示されていた一覧に残っている
 * - NOT_FOUND: リソースを取得しようとして 404（見つからない）になった
 */
const ResultEvidenceSchema = z.discriminatedUnion('kind', [
	z.strictObject({ ...evidenceBase, kind: z.literal('TRASHED_STATE'), trashed: z.boolean() }),
	z.strictObject({ ...evidenceBase, kind: z.literal('SHOWN_IN_TRASH') }),
	z.strictObject({ ...evidenceBase, kind: z.literal('REMOVED_FROM_LIST') }),
	z.strictObject({ ...evidenceBase, kind: z.literal('STILL_LISTED') }),
	z.strictObject({ ...evidenceBase, kind: z.literal('NOT_FOUND') }),
]);
export type ResultEvidence = z.infer<typeof ResultEvidenceSchema>;
type ResultEvidenceKind = ResultEvidence['kind'];

/** 確認手段から得た観測結果 */
export const ResultObservationSchema = z.discriminatedUnion('status', [
	z.strictObject({
		status: z.literal('OBSERVED'),
		/** 観測したアカウント。操作のアカウントと一致しない観測は使わない */
		accountId: IdentifierSchema,
		evidence: z.array(ResultEvidenceSchema).max(1000),
	}),
	z.strictObject({
		status: z.literal('UNAVAILABLE'),
		/** 観測できなかった理由（ログ用の短いコード） */
		reason: z.string().min(1).max(100),
	}),
]);
type ResultObservation = z.infer<typeof ResultObservationSchema>;

/** 証拠を得られなかった場合の確認方法（FR-027 のログに残す） */
export const VERIFICATION_METHODS = {
	/** 確認手段から観測できないと返された */
	unavailable: 'OBSERVATION_UNAVAILABLE',
	/** 確認手段が時間内に応答しなかった */
	timeout: 'OBSERVATION_TIMEOUT',
	/** 確認手段が失敗した */
	error: 'OBSERVATION_ERROR',
	/** 確認手段の応答が形式に合わない */
	invalid: 'OBSERVATION_INVALID',
	/** 観測はできたが証拠がない */
	noEvidence: 'NO_EVIDENCE',
} as const;

export type OperationResultVerificationInput = {
	readonly operation: OperationType;
	/** 操作のアカウント。特定できていない場合は null（観測を使わない） */
	readonly accountId: string | null;
	/** 実行を許可した対象リソース */
	readonly expectedResourceIds: readonly string[];
	/** 実行を許可した時刻（エポックミリ秒）。これより前の観測は使わない */
	readonly permittedAtMs: number;
	readonly observation: ResultObservation;
};

export type OperationResultVerification = {
	readonly status: 'COMPLETED' | 'UNKNOWN';
	readonly result: Extract<OperationOutcomeResult, 'SUCCESS' | 'UNKNOWN'>;
	readonly errorCode: ErrorCode | null;
	/** 確認方法。確定に使った証拠の種類を `+` でつないだもの、または VERIFICATION_METHODS の値 */
	readonly verificationMethod: string;
	readonly message: string;
	readonly confirmedResourceIds: readonly string[];
	readonly insufficientResourceIds: readonly string[];
	readonly contradictedResourceIds: readonly string[];
	/** 使った（観測時刻が許可後の）証拠の種類 */
	readonly evidenceKinds: readonly ResultEvidenceKind[];
};

type Rule = {
	/** 単独で完了を示す証拠 */
	readonly sufficient: readonly ResultEvidenceKind[][];
	/** 完了と矛盾する証拠 */
	readonly contradicting: (evidence: ResultEvidence) => boolean;
};

/** 操作種別ごとの確認規則。ここにない操作は確認できない（UNKNOWN） */
const RULES: Partial<Record<OperationType, Rule>> = {
	TRASH: {
		sufficient: [['TRASHED_STATE'], ['SHOWN_IN_TRASH']],
		contradicting: (evidence) =>
			(evidence.kind === 'TRASHED_STATE' && !evidence.trashed) || evidence.kind === 'STILL_LISTED',
	},
	PERMANENT_DELETE: {
		// 404 だけでは確定しない。一覧からの消失と 404 の両方がそろった場合だけ確定する
		sufficient: [['REMOVED_FROM_LIST', 'NOT_FOUND']],
		contradicting: (evidence) =>
			evidence.kind === 'TRASHED_STATE' ||
			evidence.kind === 'SHOWN_IN_TRASH' ||
			evidence.kind === 'STILL_LISTED',
	},
};

/** 完了を示す証拠として数える種類（TRASHED_STATE は trashed=true のときだけ） */
const supportingKind = (evidence: ResultEvidence): ResultEvidenceKind | null => {
	if (evidence.kind === 'TRASHED_STATE') return evidence.trashed ? 'TRASHED_STATE' : null;
	if (evidence.kind === 'STILL_LISTED') return null;
	return evidence.kind;
};

const unknown = (
	input: OperationResultVerificationInput,
	verificationMethod: string,
	message: string,
	partial: Partial<
		Pick<
			OperationResultVerification,
			'confirmedResourceIds' | 'contradictedResourceIds' | 'evidenceKinds'
		>
	> = {},
): OperationResultVerification => {
	const confirmed = partial.confirmedResourceIds ?? [];
	const contradicted = partial.contradictedResourceIds ?? [];
	return {
		status: 'UNKNOWN',
		result: 'UNKNOWN',
		errorCode: 'OPERATION_RESULT_UNKNOWN',
		verificationMethod,
		message,
		confirmedResourceIds: confirmed,
		insufficientResourceIds: input.expectedResourceIds.filter(
			(id) => !confirmed.includes(id) && !contradicted.includes(id),
		),
		contradictedResourceIds: contradicted,
		evidenceKinds: partial.evidenceKinds ?? [],
	};
};

/** 観測した証拠から操作の実行結果を確認する。十分な証拠がなければ UNKNOWN */
export const verifyOperationResult = (
	input: OperationResultVerificationInput,
): OperationResultVerification => {
	const { observation } = input;
	if (observation.status === 'UNAVAILABLE') {
		return unknown(input, VERIFICATION_METHODS.unavailable, '操作の実行結果を確認できませんでした');
	}
	if (input.accountId === null || observation.accountId !== input.accountId) {
		return unknown(
			input,
			VERIFICATION_METHODS.invalid,
			'操作と異なるアカウントの観測のため実行結果を確認できませんでした',
		);
	}
	const expected = new Set(input.expectedResourceIds);
	// 許可前の観測（古い情報）と、対象外のリソースの証拠は使わない
	const fresh = observation.evidence.filter(
		(evidence) =>
			expected.has(evidence.resourceId) && Date.parse(evidence.observedAt) >= input.permittedAtMs,
	);
	const evidenceKinds = [...new Set(fresh.map((evidence) => evidence.kind))].sort();
	const rule = RULES[input.operation];
	if (rule === undefined) {
		return unknown(
			input,
			evidenceKinds.length === 0 ? VERIFICATION_METHODS.noEvidence : evidenceKinds.join('+'),
			'この操作の実行結果を確認する手段がないため結果を確認できませんでした',
			{ evidenceKinds },
		);
	}
	if (fresh.length === 0 || input.expectedResourceIds.length === 0) {
		return unknown(
			input,
			VERIFICATION_METHODS.noEvidence,
			'実行結果を確認できる証拠がないため結果を確認できませんでした',
		);
	}

	const confirmed: string[] = [];
	const contradicted: string[] = [];
	const usedKinds = new Set<ResultEvidenceKind>();
	for (const resourceId of input.expectedResourceIds) {
		const items = fresh.filter((evidence) => evidence.resourceId === resourceId);
		if (items.some(rule.contradicting)) {
			contradicted.push(resourceId);
			continue;
		}
		const kinds = new Set(items.map(supportingKind).filter((kind) => kind !== null));
		const matched = rule.sufficient.find((set) => set.every((kind) => kinds.has(kind)));
		if (matched !== undefined) {
			confirmed.push(resourceId);
			for (const kind of matched) usedKinds.add(kind);
		}
	}

	if (contradicted.length > 0) {
		return unknown(
			input,
			evidenceKinds.join('+'),
			'完了と矛盾する観測があるため実行結果を確認できませんでした',
			{ confirmedResourceIds: confirmed, contradictedResourceIds: contradicted, evidenceKinds },
		);
	}
	if (confirmed.length !== input.expectedResourceIds.length) {
		return unknown(
			input,
			evidenceKinds.join('+'),
			'一部の対象について十分な証拠がないため実行結果を確認できませんでした',
			{ confirmedResourceIds: confirmed, evidenceKinds },
		);
	}
	return {
		status: 'COMPLETED',
		result: 'SUCCESS',
		errorCode: null,
		verificationMethod: [...usedKinds].sort().join('+'),
		message: '操作の完了を確認しました',
		confirmedResourceIds: confirmed,
		insufficientResourceIds: [],
		contradictedResourceIds: [],
		evidenceKinds,
	};
};
