import { ErrorNotice } from '@/src/components/error-notice';
import { useGeneralSettings } from '@/src/components/general-settings-provider';
import { useI18n } from '@/src/components/i18n-provider';
import { SelectField } from '@/src/components/select-field';
import type { ErrorCode } from '@/src/errors/error-codes';
import { LANGUAGE_PREFERENCES, type LanguagePreference } from '@/src/i18n/locale';
import {
	type GeneralSettings,
	THEME_PREFERENCES,
	type ThemePreference,
} from '@/src/types/general-settings';
import { useState } from 'react';

type SaveState = 'idle' | 'saving' | 'saved' | 'failed';

const STORAGE_READ_FAILED: ErrorCode = 'STORAGE_READ_FAILED';
const STORAGE_WRITE_FAILED: ErrorCode = 'STORAGE_WRITE_FAILED';

/** 一般設定画面（UI-015）。項目を変更するとすぐに保存し、結果を通知する */
export function GeneralSettingsPage() {
	const { t } = useI18n();
	const { settings, loadStatus, saveSettings } = useGeneralSettings();
	const [saveState, setSaveState] = useState<SaveState>('idle');

	const update = async (patch: Partial<GeneralSettings>) => {
		setSaveState('saving');
		try {
			await saveSettings({ ...settings, ...patch });
			setSaveState('saved');
		} catch (error) {
			// 画面にエラーコード付きで表示する。共通 Logger（#24・#25）の導入後はそちらで記録する
			console.error(`[${STORAGE_WRITE_FAILED}] 一般設定を保存できませんでした`, error);
			setSaveState('failed');
		}
	};

	const disabled = loadStatus === 'loading' || saveState === 'saving';

	return (
		<section aria-labelledby="general-settings-title" className="mt-4 flex flex-col gap-4">
			<div>
				<h2 id="general-settings-title" className="font-bold">
					{t('settings.general.title')}
				</h2>
				<p className="text-gray-600 dark:text-gray-400">{t('settings.general.description')}</p>
			</div>

			{loadStatus === 'load-failed' && (
				<ErrorNotice code={STORAGE_READ_FAILED} detail={t('settings.loadFailed')} />
			)}

			<SelectField<LanguagePreference>
				label={t('settings.language.label')}
				description={t('settings.language.description')}
				value={settings.language}
				disabled={disabled}
				options={LANGUAGE_PREFERENCES.map((value) => ({
					value,
					label: t(`settings.language.${value}`),
				}))}
				onChange={(language) => void update({ language })}
			/>

			<SelectField<ThemePreference>
				label={t('settings.theme.label')}
				description={t('settings.theme.description')}
				value={settings.theme}
				disabled={disabled}
				options={THEME_PREFERENCES.map((value) => ({
					value,
					label: t(`settings.theme.${value}`),
				}))}
				onChange={(theme) => void update({ theme })}
			/>

			<p role="status" className="min-h-5">
				{loadStatus === 'loading' && t('settings.loading')}
				{saveState === 'saving' && t('settings.saving')}
				{saveState === 'saved' && t('settings.saved')}
			</p>

			{saveState === 'failed' && (
				<ErrorNotice code={STORAGE_WRITE_FAILED} detail={t('settings.saveFailed')} />
			)}
		</section>
	);
}
