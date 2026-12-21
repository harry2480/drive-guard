# Google Drive Guard

Google Drive で、登録したファイル・フォルダに関わる削除操作を検知し、実行前に追加認証（削除専用パスワード等）を求める Chrome 拡張機能です。
外部サーバーを使わず、ブラウザ内だけで動作します。

> 開発中です。利用者向けのインストール手順・制約・プライバシーポリシーは公開時に整備します。

## ドキュメント

- [要件定義](docs/要件定義.md) — 要件の正本
- [アーキテクチャ設計規約](docs/アーキテクチャ.md)
- [テストガイドライン](docs/テストガイドライン.md)
- [品質チェック規約](docs/品質チェック・テスト規約.md)
- [スタイルガイド](docs/スタイルガイド.md)
- [Loop Engineering](docs/loop-engineering.md)

## 開発

```sh
pnpm install
pnpm dev      # 開発モード
pnpm build    # .output/chrome-mv3 にビルド
pnpm verify   # lint → typecheck → unit test → depcruise
```

## ライセンス

[MIT License](LICENSE)
