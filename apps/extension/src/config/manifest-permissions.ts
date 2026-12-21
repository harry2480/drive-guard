/**
 * 拡張機能が要求する権限の定義（要件 14.2 最小権限）。
 * Google Drive API・OAuth を使わないため `identity` は要求しない（要件 10章）。
 */
export const PERMISSIONS = ['storage', 'alarms'] as const;

export const HOST_PERMISSIONS = ['https://drive.google.com/*'] as const;

export const CONTENT_SCRIPT_MATCHES = ['https://drive.google.com/*'] as const;

/** 拡張機能ページのCSP。外部コードの動的取得と eval を許可しない（要件 14.5） */
export const EXTENSION_PAGES_CSP = "script-src 'self'; object-src 'self'";
