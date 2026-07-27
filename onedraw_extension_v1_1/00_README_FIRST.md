# OneDraw 拡張機能パック v1.1

この資料は、すでにMVPが動作している **OneDraw** に第2段階の機能を追加するためのCodex向け指示書です。

## 重要

- **新規プロジェクトを作らず、既存リポジトリへ追加実装すること。**
- 既存のタイマー、履歴、設定、テーマ、再読み込み復元を壊さないこと。
- MVPの既存テストをすべて通したうえで、拡張テストを追加すること。
- 保存済みのLocalStorageデータを消さないこと。
- まず `01_CODEX_EXTENSION_MASTER_PROMPT.md` を読むこと。

## 読む順番

1. `01_CODEX_EXTENSION_MASTER_PROMPT.md`
2. `02_PRODUCT_EXTENSION_PLAN.md`
3. `03_FEATURE_REQUIREMENTS.md`
4. `04_TECHNICAL_AND_MIGRATION_SPEC.md`
5. `05_UI_UX_SPEC.md`
6. `06_ACCEPTANCE_TESTS_EXTENSION.md`
7. `07_COPY_AND_CONTENT_GUIDE.md`
8. `08_UI_REFERENCE.html`
9. `09_TOPIC_DATA_SEED.json`

## 今回追加するもの

1. ローカル完結のランダムお題メーカー
2. 工程配分タイマー
3. 終了後メモ
4. 作業カレンダーと統計
5. 履歴・設定のJSONバックアップ／復元
6. PWA・オフライン対応の仕上げ

## 今回追加しないもの

- アカウント、ログイン
- クラウド同期
- SNS投稿や共有URL
- AI生成、外部API
- 画像アップロード、作品ギャラリー
- BGM、動画、ストリーミング音源
- ランキング、フォロー、交流機能
- 広告、課金

## Codexへの渡し方

既存のOneDrawリポジトリ直下へこのフォルダを置き、次の短い指示を送ってください。

> `onedraw_extension_v1_1` 内の資料を番号順に読み、既存MVPを壊さずv1.1拡張を実装してください。最初に現状調査と回帰テストを行い、`01_CODEX_EXTENSION_MASTER_PROMPT.md` の手順・優先順位・完了報告形式に従ってください。企画書だけで終わらず、動作するコード、テスト、README更新まで完了してください。
