import type { LogPersistenceHealth } from '@/src/logging/resilient-log-sink';
import type { ProtectionStatus } from '@/src/schemas/enums';

/**
 * ログ永続化の異常時に削除操作をどう扱うか（要件 FR-044）。
 * - UNRESTRICTED: ログ保存は正常。通常の保護判定に従う
 * - ALLOW_WITH_WARNING: 非保護と確定している。警告を表示したうえで通常操作を継続できる
 * - DENY: 保護対象または判定不能。操作を許可しない
 */
export type DeletionDecisionUnderLogFailure = 'UNRESTRICTED' | 'ALLOW_WITH_WARNING' | 'DENY';

/**
 * ログ永続化の状態と対象の保護状態から、削除操作の扱いを決める純粋関数。
 * ログを永続化できない間は、必要な認証ログ・許可ログを残せないため保護対象の削除を許可しない。
 * UNKNOWN（判定不能）は UNPROTECTED として扱わず拒否する。
 */
export const evaluateDeletionUnderLogFailure = (
	health: LogPersistenceHealth,
	protectionStatus: ProtectionStatus,
): DeletionDecisionUnderLogFailure => {
	if (health === 'HEALTHY') {
		return 'UNRESTRICTED';
	}
	return protectionStatus === 'UNPROTECTED' ? 'ALLOW_WITH_WARNING' : 'DENY';
};
