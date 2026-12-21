import { useId } from 'react';

type PasswordFieldProps = {
	label: string;
	description?: string;
	value: string;
	onChange: (value: string) => void;
	/** パスワードマネージャーが新規・既存を区別できるように指定する */
	autoComplete: 'current-password' | 'new-password' | 'off';
	disabled?: boolean;
};

/**
 * パスワード・リカバリーコードの入力欄。入力値は表示せず、ラベルと説明をスクリーンリーダー向けに関連付ける。
 * 値は呼び出し側の state にだけ保持し、ログやストレージには渡さない。
 */
export function PasswordField({
	label,
	description,
	value,
	onChange,
	autoComplete,
	disabled,
}: PasswordFieldProps) {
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
				type="password"
				value={value}
				autoComplete={autoComplete}
				spellCheck={false}
				disabled={disabled}
				aria-describedby={description ? descriptionId : undefined}
				onChange={(event) => onChange(event.target.value)}
				className="rounded border border-gray-400 bg-white px-2 py-1 text-gray-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-50 dark:border-gray-500 dark:bg-gray-900 dark:text-gray-100 dark:focus-visible:outline-blue-300"
			/>
		</div>
	);
}
