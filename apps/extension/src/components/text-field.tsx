import { useId } from 'react';

type TextFieldProps = {
	label: string;
	description?: string;
	value: string;
	onChange: (value: string) => void;
	type?: 'text' | 'search' | 'datetime-local';
	disabled?: boolean;
	/** datetime-local の刻み（秒）。1 で秒まで入力できる */
	step?: number;
};

/** ラベルと説明文をスクリーンリーダー向けに関連付けた入力欄 */
export function TextField({
	label,
	description,
	value,
	onChange,
	type = 'text',
	disabled,
	step,
}: TextFieldProps) {
	const id = useId();
	const descriptionId = `${id}-description`;
	return (
		<div className="flex flex-col gap-1">
			<label htmlFor={id} className="font-medium">
				{label}
			</label>
			{description && (
				<p id={descriptionId} className="text-xs text-gray-600 dark:text-gray-400">
					{description}
				</p>
			)}
			<input
				id={id}
				type={type}
				value={value}
				step={step}
				disabled={disabled}
				aria-describedby={description ? descriptionId : undefined}
				onChange={(event) => onChange(event.target.value)}
				className="rounded border border-gray-400 bg-white px-2 py-1 text-gray-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-50 dark:border-gray-500 dark:bg-gray-900 dark:text-gray-100 dark:focus-visible:outline-blue-300"
			/>
		</div>
	);
}
