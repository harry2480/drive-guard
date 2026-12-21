import { useI18n } from '@/src/components/i18n-provider';
import { StatusBadge } from '@/src/components/status-badge';
import type { VerificationStatus } from '@/src/schemas/enums';
import type { ComponentProps } from 'react';

const STATUS_DISPLAY: Record<
	VerificationStatus,
	{
		tone: ComponentProps<typeof StatusBadge>['tone'];
		key: 'protected.status.verified' | 'protected.status.unknown' | 'protected.status.unavailable';
	}
> = {
	verified: { tone: 'success', key: 'protected.status.verified' },
	unknown: { tone: 'warning', key: 'protected.status.unknown' },
	unavailable: { tone: 'error', key: 'protected.status.unavailable' },
};

/** 保護対象の確認状態（要件 12.2）。色・記号・文言で示す */
export function VerificationBadge({ status }: { status: VerificationStatus }) {
	const { t } = useI18n();
	const { tone, key } = STATUS_DISPLAY[status];
	return <StatusBadge tone={tone} label={t(key)} />;
}
