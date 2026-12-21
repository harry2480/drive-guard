import { Button } from '@/src/components/button';
import { useI18n } from '@/src/components/i18n-provider';
import type { MessageKey } from '@/src/i18n/messages';

type ExplanationStepProps = {
	pending: boolean;
	onNext: () => void;
};

const UNSUPPORTED_PATH_KEYS: readonly MessageKey[] = [
	'setup.unsupported.notInstalled',
	'setup.unsupported.disabled',
	'setup.unsupported.mobile',
	'setup.unsupported.desktop',
	'setup.unsupported.others',
	'setup.unsupported.unknown',
	'setup.unsupported.unobservedMove',
	'setup.unsupported.intentional',
];

/** 工程1: 製品概要および保護範囲の説明（要件 FR-001、25.1） */
export function SetupOverviewStep({ pending, onNext }: ExplanationStepProps) {
	const { t } = useI18n();
	return (
		<div className="flex flex-col gap-3">
			<p>{t('setup.overview.description')}</p>
			<ul className="flex list-inside list-disc flex-col gap-1">
				<li>{t('setup.overview.scope')}</li>
				<li>{t('setup.overview.notReplacement')}</li>
				<li>{t('setup.overview.local')}</li>
			</ul>
			<div>
				<Button onClick={onNext} disabled={pending}>
					{t('setup.next')}
				</Button>
			</div>
		</div>
	);
}

/** 工程2: 非対応経路および制約の説明（要件 FR-001、25.2〜25.4） */
export function SetupUnsupportedPathsStep({ pending, onNext }: ExplanationStepProps) {
	const { t } = useI18n();
	return (
		<div className="flex flex-col gap-3">
			<p>{t('setup.unsupported.description')}</p>
			<ul className="flex list-inside list-disc flex-col gap-1">
				{UNSUPPORTED_PATH_KEYS.map((key) => (
					<li key={key}>{t(key)}</li>
				))}
			</ul>
			<h3 className="font-bold">{t('setup.constraints.title')}</h3>
			<ul className="flex list-inside list-disc flex-col gap-1">
				<li>{t('setup.constraints.auth')}</li>
				<li>{t('setup.constraints.log')}</li>
			</ul>
			<div>
				<Button onClick={onNext} disabled={pending}>
					{t('setup.unsupported.acknowledge')}
				</Button>
			</div>
		</div>
	);
}
