import { Button } from '@/src/components/button';
import { useI18n } from '@/src/components/i18n-provider';
import { SelectField } from '@/src/components/select-field';
import { TextField } from '@/src/components/text-field';
import { type LogSearchFilter, LogSearchFilterSchema } from '@/src/logging/log-filter';
import { LOG_CATEGORIES, LOG_LEVELS, OPERATION_TYPES, RESULT_TYPES } from '@/src/schemas/enums';
import { localDateTimeToUtc } from '@/src/utils/local-datetime';
import type { FormEvent } from 'react';

/** 検索フォームの入力値。日時は datetime-local のローカル時刻、選択欄の空文字は「すべて」 */
export type LogFilterFormValues = {
	from: string;
	to: string;
	level: string;
	category: string;
	accountId: string;
	resourceId: string;
	traceId: string;
	spanId: string;
	operation: string;
	result: string;
	errorCode: string;
	module: string;
	keyword: string;
};

export const EMPTY_LOG_FILTER_FORM_VALUES: LogFilterFormValues = {
	from: '',
	to: '',
	level: '',
	category: '',
	accountId: '',
	resourceId: '',
	traceId: '',
	spanId: '',
	operation: '',
	result: '',
	errorCode: '',
	module: '',
	keyword: '',
};

/**
 * フォームの入力値を検索条件に変換し、Zod で検証する。
 * 日時が不正、または開始が終了より後の場合は undefined を返す。
 */
export function toLogSearchFilter(values: LogFilterFormValues): LogSearchFilter | undefined {
	const from = values.from === '' ? undefined : localDateTimeToUtc(values.from, 'start');
	const to = values.to === '' ? undefined : localDateTimeToUtc(values.to, 'end');
	if ((values.from !== '' && from === undefined) || (values.to !== '' && to === undefined)) {
		return undefined;
	}
	const optional = (value: string) => (value === '' ? undefined : value);
	const parsed = LogSearchFilterSchema.safeParse({
		from,
		to,
		level: optional(values.level),
		category: optional(values.category),
		accountId: values.accountId,
		resourceId: values.resourceId,
		traceId: values.traceId,
		spanId: values.spanId,
		operation: optional(values.operation),
		result: optional(values.result),
		errorCode: values.errorCode,
		module: values.module,
		keyword: values.keyword,
	});
	return parsed.success ? parsed.data : undefined;
}

type TextKey = 'accountId' | 'resourceId' | 'traceId' | 'spanId' | 'errorCode' | 'module';
const TEXT_FIELDS: readonly TextKey[] = [
	'accountId',
	'resourceId',
	'traceId',
	'spanId',
	'errorCode',
	'module',
];

type SelectKey = 'level' | 'category' | 'operation' | 'result';
const SELECT_FIELDS: readonly { key: SelectKey; options: readonly string[] }[] = [
	{ key: 'level', options: LOG_LEVELS },
	{ key: 'category', options: LOG_CATEGORIES },
	{ key: 'operation', options: OPERATION_TYPES },
	{ key: 'result', options: RESULT_TYPES },
];

type LogFilterFormProps = {
	values: LogFilterFormValues;
	onChange: (values: LogFilterFormValues) => void;
	onSubmit: () => void;
	onClear: () => void;
	/** 日時入力の説明に表示するタイムゾーン名 */
	timeZone: string;
	invalid: boolean;
};

/** ログの検索・絞り込みフォーム（要件 FR-038） */
export function LogFilterForm({
	values,
	onChange,
	onSubmit,
	onClear,
	timeZone,
	invalid,
}: LogFilterFormProps) {
	const { t } = useI18n();
	const set = (key: keyof LogFilterFormValues) => (value: string) =>
		onChange({ ...values, [key]: value });
	const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		onSubmit();
	};

	return (
		<form
			role="search"
			aria-labelledby="log-filter-title"
			onSubmit={handleSubmit}
			className="flex flex-col gap-3 rounded border border-gray-300 p-3 dark:border-gray-700"
		>
			<h3 id="log-filter-title" className="font-bold">
				{t('logs.filter.title')}
			</h3>
			<p className="text-xs text-gray-600 dark:text-gray-400">
				{t('logs.filter.dateDescription', { timeZone })}
			</p>
			<div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
				<TextField
					type="datetime-local"
					step={1}
					label={t('logs.filter.from')}
					value={values.from}
					onChange={set('from')}
				/>
				<TextField
					type="datetime-local"
					step={1}
					label={t('logs.filter.to')}
					value={values.to}
					onChange={set('to')}
				/>
				{SELECT_FIELDS.map(({ key, options }) => (
					<SelectField<string>
						key={key}
						label={t(`logs.filter.${key}`)}
						value={values[key]}
						options={[
							{ value: '', label: t('logs.filter.any') },
							...options.map((value) => ({ value, label: value })),
						]}
						onChange={set(key)}
					/>
				))}
				{TEXT_FIELDS.map((key) => (
					<TextField
						key={key}
						label={t(`logs.filter.${key}`)}
						value={values[key]}
						onChange={set(key)}
					/>
				))}
			</div>
			<TextField
				type="search"
				label={t('logs.filter.keyword')}
				description={t('logs.filter.keywordDescription')}
				value={values.keyword}
				onChange={set('keyword')}
			/>
			{invalid && (
				<p role="alert" className="flex items-center gap-1 text-red-800 dark:text-red-300">
					<span aria-hidden="true">✕</span>
					{t('logs.filter.invalidRange')}
				</p>
			)}
			<div className="flex flex-wrap items-center gap-2">
				<Button type="submit">{t('logs.filter.search')}</Button>
				<Button variant="secondary" onClick={onClear}>
					{t('logs.filter.clear')}
				</Button>
				<p className="text-xs text-gray-600 dark:text-gray-400">{t('logs.filter.note')}</p>
			</div>
		</form>
	);
}
