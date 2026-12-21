import { useId } from 'react';

type SelectOption<T extends string> = {
	value: T;
	label: string;
};

type SelectFieldProps<T extends string> = {
	label: string;
	description?: string;
	value: T;
	options: readonly SelectOption<T>[];
	onChange: (value: T) => void;
	disabled?: boolean;
};

/** ラベルと説明文をスクリーンリーダー向けに関連付けた選択欄 */
export function SelectField<T extends string>({
	label,
	description,
	value,
	options,
	onChange,
	disabled,
}: SelectFieldProps<T>) {
	const id = useId();
	const descriptionId = `${id}-description`;
	return (
		<div className="flex flex-col gap-1">
			<label htmlFor={id} className="font-medium">
				{label}
			</label>
			{description && (
				<p id={descriptionId} className="text-gray-600 dark:text-gray-400">
					{description}
				</p>
			)}
			<select
				id={id}
				value={value}
				disabled={disabled}
				aria-describedby={description ? descriptionId : undefined}
				onChange={(event) => {
					const selected = options.find((option) => option.value === event.target.value);
					if (selected) {
						onChange(selected.value);
					}
				}}
				className="w-fit rounded border border-gray-400 bg-white px-2 py-1 text-gray-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-50 dark:border-gray-500 dark:bg-gray-900 dark:text-gray-100 dark:focus-visible:outline-blue-300"
			>
				{options.map((option) => (
					<option key={option.value} value={option.value}>
						{option.label}
					</option>
				))}
			</select>
		</div>
	);
}
