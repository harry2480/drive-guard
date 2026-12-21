import { StatusBadge } from '@/src/components/status-badge';
import { useDashboardText } from '@/src/components/use-dashboard-text';
import type { ExtensionState } from '@/src/schemas/local-settings';

type StatusTone = Parameters<typeof StatusBadge>[0]['tone'];

/** 状態ごとのバッジの種類。色に加えて記号と文言で区別する（13.6） */
const STATE_TONES: Record<ExtensionState, StatusTone> = {
	SETUP_REQUIRED: 'info',
	INITIALIZING: 'info',
	ACTIVE: 'success',
	DEGRADED: 'warning',
	ERROR: 'error',
};

type ExtensionStateSummaryProps = {
	/** 現在の状態。読み込めなかった場合は null（保護が有効とはみなさない） */
	state: ExtensionState | null;
	headingId: string;
};

/**
 * 拡張機能の状態（要件 13.3）の表示。状態の説明と、ACTIVE がすべての操作経路の保護を
 * 意味しない旨（13.3）を常に併記する。
 */
export function ExtensionStateSummary({ state, headingId }: ExtensionStateSummaryProps) {
	const { text } = useDashboardText();
	return (
		<section aria-labelledby={headingId} className="flex flex-col gap-2">
			<h2 id={headingId} className="font-bold">
				{text('state.heading')}
			</h2>
			<p>
				{state === null ? (
					<StatusBadge tone="error" label={text('state.unknown')} />
				) : (
					<StatusBadge tone={STATE_TONES[state]} label={text(`state.${state}`)} />
				)}
			</p>
			<p>{text(state === null ? 'state.description.unknown' : `state.description.${state}`)}</p>
			<p
				data-testid="active-note"
				className="rounded border border-gray-300 bg-gray-50 p-2 text-xs text-gray-700 dark:border-gray-600 dark:bg-gray-900 dark:text-gray-300"
			>
				<span aria-hidden="true">ⓘ </span>
				{text('state.activeNote')}
			</p>
		</section>
	);
}
