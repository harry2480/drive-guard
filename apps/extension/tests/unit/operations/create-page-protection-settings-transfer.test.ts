import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { InMemoryLogSink } from '@/src/logging/log-sink';
import { createLogger } from '@/src/logging/logger';
import { createPageProtectionSettingsTransfer } from '@/src/operations/create-page-protection-settings-transfer';

describe('createPageProtectionSettingsTransfer', () => {
	it('保存済みの保護対象を読み出してエクスポートできる', async () => {
		const logger = createLogger({
			module: 'ui.settings',
			sink: new InMemoryLogSink(),
			extensionVersion: '1.0.0',
			now: () => Date.parse('2026-03-01T00:00:00.000Z'),
			generateId: () => crypto.randomUUID(),
		});

		const file = await createPageProtectionSettingsTransfer(logger).exportToFile();

		expect(file.count).toBe(0);
		expect(JSON.parse(await file.blob.text())).toMatchObject({ protectedResources: [] });
	});
});
