# Google Drive Guard

Google Drive で保護対象に関わる削除操作を検知し、実行前に追加認証を求める Chrome 拡張機能（Manifest V3）。
要件の正本は [docs/要件定義.md](docs/要件定義.md)。規約と要件が食い違う場合は要件定義を優先し、規約側の修正を提案する。

## 使い方（利用者向け）

```sh
pnpm dev               # WXT 開発モード（拡張機能を読み込んだブラウザを起動）
pnpm build             # .output/chrome-mv3 に本番ビルドを出力
pnpm zip               # 配布用 ZIP を作成
pnpm verify            # lint → typecheck → unit test → depcruise（変更後に必ず実行）
pnpm test:unit         # 単体テスト（Vitest）
pnpm test:coverage     # 単体テスト + カバレッジ
pnpm lint:fix          # 自動フォーマット
pnpm knip              # 未使用コード検出
scripts/loop-once.sh   # Loopを1回だけ実行
scripts/loop.sh        # 最大5回までLoopを反復（LOOP_MAX_ITERATIONSで調整）
```

Loopを使う場合は [docs/loop-engineering.md](docs/loop-engineering.md) の初期設定、Issue信頼境界、マージ条件に従う。Loop関連コマンドは `.claude/commands/loop-*.md` に定義する。

---

## Claude Code への指示（利用者は読まなくてOK）

### 出力言語

- ユーザーへの応答・説明・質問・作業報告はすべて日本語で書く
- コードコメント、コミットメッセージ、PR タイトル・本文、Issue、ドキュメントも日本語で書く
- コード識別子（変数名・関数名・ファイル名）、コマンド、ライブラリ名、エラーメッセージの引用は原文のまま残す
- Conventional Commits のプレフィックス（`feat:` `fix:` など）は英語のまま、説明部分を日本語にする

### 技術スタック

WXT / TypeScript / React / Tailwind CSS / Manifest V3 / Dexie.js（IndexedDB）/ Zod / Vitest / Playwright。
外部バックエンド、クラウドDB、外部ログ収集、テレメトリは追加しない。初期版では Google Drive API と OAuth を使わない（要件 10章）。

### 構成

pnpm workspace。拡張機能本体は `apps/extension/`。

```
apps/extension/
├── entrypoints/         # WXT エントリポイント（薄く保ち、処理は src/ に委譲）
│   ├── background.ts    # Service Worker
│   ├── content.ts       # Content Script（drive.google.com のみ）
│   ├── popup/  options/  auth/
├── src/
│   ├── adapters/google-drive/  # Drive Adapter: Drive 固有の DOM・イベント・文言差異をここに集約
│   ├── protection/      # Protection Engine: 副作用のない保護判定
│   ├── auth/            # Authentication Module: パスワード・WebAuthn・リカバリーコード
│   ├── authorization/   # Authorization Manager: 使い捨て認証許可
│   ├── accounts/        # Account Manager
│   ├── operations/      # 操作処理フロー・状態遷移
│   ├── storage/         # Storage Manager（chrome.storage.local・Dexie・スキーマ移行）
│   ├── logging/         # 共通 Logger
│   ├── diagnostics/     # Diagnostics Manager
│   ├── messaging/       # Content Script ⇔ Service Worker のメッセージ契約
│   ├── schemas/  errors/  config/  types/  utils/  i18n/
│   ├── components/      # React コンポーネント
│   └── assets/
└── tests/unit/          # src/ の構造を mirror
```

詳細は [docs/アーキテクチャ.md](docs/アーキテクチャ.md)。

### Key Rules

- ファイル名は kebab-case。`index.ts` バレルエクスポート禁止
- DOM 依存処理は `src/adapters/google-drive/` だけに置く。他のモジュールから DOM・`document` を直接触らない
- `src/protection/` は純粋関数で実装し、chrome API・ストレージ・時刻・乱数に直接依存しない（必要なら引数で受け取る）
- `src/` から `entrypoints/` に依存しない
- 外部入力（メッセージ、ストレージ、インポートファイル、DOM から得た値）は Zod で検証してから使う
- 判定できない・失敗した場合は削除を許可しない（Fail Closed）
- catch でエラーを握りつぶさない。主要処理の結果は共通 Logger で記録する。パスワード・リカバリーコード・認証情報をログに残さない
- ID は `crypto.randomUUID`、乱数は `crypto.getRandomValues` を使う
- 認証用秘密情報を Content Script に渡さない
- Google Drive API の書き込み・削除エンドポイントで操作を代行しない
- manifest の権限を増やす変更は要件 14.2 の最小権限に照らして PR で理由を説明する

### テスト

- 単体テスト（Vitest）: `apps/extension/tests/unit/` に `src/` の構造を mirror して置く
- chrome API と DOM はフィクスチャ・フェイクで与え、実ブラウザに依存しない
- E2E（Playwright）は導入後に別途定める

詳細は [docs/テストガイドライン.md](docs/テストガイドライン.md)。

### 品質チェック

`pnpm verify` は lint（ESLint + Prettier のチェック）→ typecheck（`wxt prepare` + `tsc`）→ unit test → depcruise を順に実行する。
コード変更後は必ず `pnpm verify` を実行し、拡張機能に関わる変更では `pnpm build` も確認する。
CI は `.github/workflows/ci.yml` で `pnpm verify` と `pnpm build` を実行し、ジョブ `CI ステータス確認` で集約する。

詳細は [docs/品質チェック・テスト規約.md](docs/品質チェック・テスト規約.md)。

### 詳細ルール

- docs/要件定義.md — 要件の正本
- docs/アーキテクチャ.md — モジュール構成・依存ルール・命名規約
- docs/テストガイドライン.md — テスト方針と書き方
- docs/品質チェック・テスト規約.md — verify・CI
- docs/スタイルガイド.md — UI・Tailwind CSS のスタイル
- docs/loop-engineering.md — Loop運用と安全境界
