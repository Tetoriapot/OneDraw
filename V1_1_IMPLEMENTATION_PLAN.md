# OneDraw v1.1 実装計画

## 1. 変更前の現状

- 技術構成は Vite 7 + TypeScript + Vanilla DOM/CSS。UIフレームワークや外部APIは使用していない。
- `src/app.ts` が画面遷移、DOMイベント、LocalStorage、Web Audio、Fullscreen、Wake Lockを連携する。
- `src/core/timer.ts` は `targetEndAt - Date.now()` で残り時間を算出し、`src/core/session.ts` は開始・一時停止・再開・終了待ち・延長・履歴化を純粋関数で扱う。
- `src/core/storage.ts` は保存値を読込時に検証し、`src/ui/views.ts` と `src/ui/dialog.ts` が画面テンプレートとフォーカストラップ付きダイアログを提供する。
- 現行テストは `timer.test.ts` 6件、`session.test.ts` 7件、`storage.test.ts` 7件の合計20件。

## 2. 変更前テスト結果

2026-07-27 21:34 JST に `npm run test` 相当の既存Vitestスイートを実行した。

- Test Files: 3 passed / 3
- Tests: 20 passed / 20
- timer: 6 passed
- session: 7 passed
- storage: 7 passed

## 3. 現在の保存形式

現行MVPは次の3キーへJSONを保存する。

- `onedraw.settings.v1`
- `onedraw.activeSession.v1`
- `onedraw.history.v1`

日時と時間は数値のミリ秒で保存する。進行中セッションの `mode` はタイマー種別ではなく、`running` / `paused` / `awaiting-result` の状態を表す。履歴は読込時と追加時の両方で20件へ切り詰められる。

## 4. 実装方針

- 既存の `mode` は状態名として維持し、通常／工程の種別は `timerMode` として追加する。
- 内部の時刻・時間単位は既存と同じ数値ミリ秒を維持し、二重の状態源を作らない。
- V2は別のバージョン付きキーへ保存し、アプリの既存readerを呼ぶ前に移行を実施する。
- 旧キーは移行成功後も残し、移行途中の失敗や再実行で旧データを消さない。
- 履歴の保存上限500件と、画面の初期表示20件を分離する。
- 工程計算、お題抽選、日付集計、バックアップ検証、PWA登録をDOMから分離して単体テスト可能にする。
- 通常タイマーの開始導線と既存の一時停止・再開・延長・終了・復元ロジックを維持する。

## 5. 変更・追加予定

主な変更対象:

- `src/types.ts`
- `src/core/storage.ts`
- `src/core/session.ts`
- `src/core/audio.ts`
- `src/app.ts`
- `src/ui/views.ts`
- `src/ui/dialog.ts`
- `src/styles.css`
- `index.html`
- `package.json`
- `scripts/prepare-sites.mjs`
- `scripts/validate-sites.mjs`
- `README.md`

主な追加モジュール:

- `src/core/phase-engine.ts`: 工程プリセット、検証、時間解決、+5分、繰り越し、延長工程
- `src/core/topic-generator.ts`: お題JSON検証、ON/OFF、ロック、再抽選、100文字以内の組立
- `src/core/history-aggregate.ts`: ローカル日付、日別・7日・30日・全期間集計、カレンダー
- `src/core/backup.ts`: エクスポート形式、インポート検証、追加・置換
- `src/pwa/register-service-worker.ts`: Service Worker登録、更新待ち、インストール導線
- `public/data/topics.ja.json`
- `public/manifest.webmanifest`
- `scripts/generate-service-worker.mjs`
- `CHANGELOG.md`

各純粋モジュールには対応するVitestを追加する。

## 6. データ移行

1. V2キーを非破壊で検査する。
2. V2がなければ旧3キーをraw JSONとして読み、旧設定・履歴・進行中セッションを正規化する。
3. 旧履歴は `timerMode: "simple"`、`memo: ""`、`phases: []` として扱う。
4. 旧activeSessionは通常タイマーとして、running・paused・終了待ちの時刻と残り時間を維持する。
5. 変換結果を一時キーへ保存し、再読込・再検証できた場合だけV2本キーへ反映する。
6. 完了マーカーを最後に保存し、旧キーは削除しない。
7. V2データが存在する再実行ではIDを維持し、履歴を重複させない。
8. 壊れたJSON、未知バージョン、書込み失敗では旧データを変更せず、安全な既定値または有効レコードだけで起動する。

## 7. 想定リスクと回避策

- **activeSession消失**: V1 readerは未知値を削除するため、移行をreaderより先に行い、V2は別キーに保存する。
- **履歴消失**: 保存上限を500件へ変更し、20件制限は表示側だけにする。
- **工程境界の重複処理**: 時刻差から現在工程を一度で解決し、工程インデックス更新を冪等にする。複数境界の通知音は最大1回とする。
- **通常タイマー回帰**: 既存の純粋関数とUI経路を再利用し、工程機能は `timerMode === "phased"` の場合だけ分岐する。
- **インポート途中失敗**: 全データをメモリ上で検証し、一時キーと旧値スナップショットを使って全成功時だけ反映する。
- **ユーザー文字列の実行**: お題、メモ、JSON値は `textContent` / `value` で描画し、`innerHTML`へ渡さない。
- **PWA更新中の作業消失**: Service Workerは自動でページを再読み込みせず、更新適用は明示操作または次回起動まで待つ。
- **Sites配信との不整合**: manifest、同梱JSON、アイコン、生成済みService WorkerをViteビルド後・Sites成果物生成前に検証する。

## 8. 完了確認

- 既存MVPテストとv1.1追加テスト
- `npm run typecheck`
- `npm run build`
- V1保存fixtureからの移行と再実行
- 不正インポート時のロールバック
- 320px、375px、768px、1440pxと200%拡大
- 通常／工程タイマー、お題、メモ、履歴詳細、カレンダー、バックアップ
- 一度読み込んだ後のオフライン起動と、お題JSON・通常／工程タイマー
- 限定公開の既存Sites URLへの更新
