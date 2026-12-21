import { CONTENT_SCRIPT_MATCHES } from '@/src/config/manifest-permissions';

export default defineContentScript({
	matches: [...CONTENT_SCRIPT_MATCHES],
	runAt: 'document_start',
	main() {
		// Google Drive 上の削除操作の検知は Drive Adapter の Issue で実装する
	},
});
