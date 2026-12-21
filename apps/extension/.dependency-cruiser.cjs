/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
	forbidden: [
		{
			name: 'no-circular',
			severity: 'error',
			from: {},
			to: { circular: true },
		},
		{
			name: 'src-not-to-entrypoints',
			comment: 'src/ のモジュールは entrypoints/ に依存しない',
			severity: 'error',
			from: { path: '^src/' },
			to: { path: '^entrypoints/' },
		},
	],
	options: {
		doNotFollow: { path: 'node_modules' },
		tsConfig: { fileName: 'tsconfig.json' },
		tsPreCompilationDeps: true,
	},
};
