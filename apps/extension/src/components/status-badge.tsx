type StatusTone = 'success' | 'info' | 'warning' | 'error';

type StatusBadgeProps = {
	tone: StatusTone;
	label: string;
};

/** 状態ごとに色・記号・文言の3つを変え、色だけに頼らずに状態を識別できるようにする */
const TONE_STYLES: Record<StatusTone, { icon: string; className: string }> = {
	success: {
		icon: '✓',
		className:
			'border-green-700 bg-green-50 text-green-900 dark:border-green-400 dark:bg-green-950 dark:text-green-100',
	},
	info: {
		icon: 'i',
		className:
			'border-blue-700 bg-blue-50 text-blue-900 dark:border-blue-400 dark:bg-blue-950 dark:text-blue-100',
	},
	warning: {
		icon: '!',
		className:
			'border-amber-700 bg-amber-50 text-amber-900 dark:border-amber-400 dark:bg-amber-950 dark:text-amber-100',
	},
	error: {
		icon: '✕',
		className:
			'border-red-700 bg-red-50 text-red-900 dark:border-red-400 dark:bg-red-950 dark:text-red-100',
	},
};

export function StatusBadge({ tone, label }: StatusBadgeProps) {
	const { icon, className } = TONE_STYLES[tone];
	return (
		<span
			data-tone={tone}
			className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-xs font-medium ${className}`}
		>
			<span aria-hidden="true" className="font-bold">
				{icon}
			</span>
			{label}
		</span>
	);
}
