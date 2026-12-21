import type { DashboardSnapshot } from '@/src/dashboard/dashboard-snapshot';

/** テスト用のダッシュボード表示データ。実在のアカウント情報は含めない */
export const dashboardSnapshot = (
	overrides: Partial<DashboardSnapshot> = {},
): DashboardSnapshot => ({
	extensionState: { status: 'ready', value: 'ACTIVE' },
	protectedResourceCount: { status: 'ready', value: 3 },
	accounts: {
		status: 'ready',
		value: [
			{
				id: 'account-1',
				email: 'user@example.com',
				displayName: 'テスト利用者',
				identificationStatus: 'identified',
			},
		],
	},
	recentOperations: {
		status: 'ready',
		value: [
			{
				id: '00000000-0000-4000-8000-000000000001',
				operation: 'TRASH',
				status: 'DENIED',
				result: 'BLOCKED',
				startedAt: '2026-01-01T00:30:00.000Z',
			},
		],
	},
	recentBlockedCount: { status: 'ready', value: { count: 4, capped: false } },
	recentAuthFailureCount: { status: 'ready', value: { count: 2, capped: false } },
	unresolvedIssues: { status: 'ready', value: [] },
	logStorage: {
		status: 'ready',
		value: {
			entryCount: 1200,
			bytes: 2 * 1024 * 1024,
			maxCount: 100_000,
			maxBytes: 100 * 1024 * 1024,
		},
	},
	lastDiagnosticAt: { status: 'ready', value: null },
	extensionVersion: '1.2.3',
	recentPeriodDays: 7,
	...overrides,
});
