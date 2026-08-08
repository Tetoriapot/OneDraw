# OneDraw v1.1 受け入れ確認記録

確認日: 2026-07-27（JST）

## 変更前ベースライン

実装着手前に、既存MVPのテストと保存形式を確認した。

- Test Files: 3 passed / 3
- Tests: 20 passed / 20
- `timer.test.ts`: 6
- `session.test.ts`: 7
- `storage.test.ts`: 7
- 既存キー: `onedraw.settings.v1` / `onedraw.activeSession.v1` / `onedraw.history.v1`

詳細は `V1_1_IMPLEMENTATION_PLAN.md` に記録している。

## 最終自動検証

- TypeScript: `tsc --noEmit` 成功
- Vitest: 7 files / 91 tests passed
  - timer: 7
  - session: 9
  - storage / migration: 13
  - phase engine: 17
  - topic generator: 19
  - history aggregate: 12
  - backup: 14
- Vite production build: 16 modules transformed
- PWA生成: 8資産を含むバージョン付きService Workerを生成
- Sites Worker検証: home、PWA shell、お題JSON、OG画像、favicon、404、リンク済み5資産が成功

追加テストには、次の境界条件を含む。

- V1設定・履歴・running activeSessionの非破壊移行
- 移行の再実行、完了マーカー欠損補修、旧activeSessionの再出現防止
- 移行・バックアップ置換の途中失敗時ロールバック
- 端末時計巻き戻し時の残り時間上限
- 工程境界直後の5分追加と、確認ダイアログ中の自動遷移による二重工程送り防止
- 連続延長時の「延長」工程重複防止
- 5MB超過、不正スキーマ、重複ID、危険キー、深いJSON、大量配列、Date化不能日時の拒否
- 履歴500件上限、ローカル日付、7日／30日／全期間、42セルカレンダー
- お題カテゴリON／OFF、ロック、個別／一括再抽選、直前値回避、100文字上限

## 実ブラウザ確認

ローカルのproduction previewを、アプリ内ブラウザで操作した。

### 通常タイマー

- 1分で開始
- 一時停止後に再読み込みし、お題・一時停止状態・残り時間が同じ値で復元
- 再開後に手動終了
- メモへHTML風文字列を入力し、HTMLとして実行されず文字列のまま履歴へ表示
- 「途中まで」として保存

### お題メーカー

- 初期カテゴリが主役・感情・行動／状況の3件
- 主役を固定した一括再抽選で、主役を維持して他カテゴリだけ更新
- 選んだお題を開始画面へ反映してもタイマーが自動開始しない
- 使用カテゴリ0件で理由文を表示し、「もう一度」「このお題を使う」を無効化
- ダイアログを開いた直後、先頭の操作要素へフォーカス

### 工程タイマー

- 30分プリセットが3工程・合計30分
- 開始時に全体30:00、現在工程10:00を表示
- 現在工程への5分追加で、全体と現在工程の両方が5分増加
- 次工程への手動移動で未使用時間を繰り越し、全体終了時刻を維持
- 一時停止後に再読み込みし、工程番号、工程名、全体残り時間、工程残り時間を復元
- 再開後に手動終了し、工程メモを付けて「完成した」として保存

### 履歴・設定

- 通常／工程の2記録、結果集計、履歴カードを表示
- 工程詳細で工程内訳とメモを表示し、メモ編集を保存
- 月間カレンダーに当日2件と日別一覧を表示
- 375px幅でも「今日」を文字で表示
- 初期タイマーモード変更が再読み込み後の開始画面へ反映

### レスポンシブとブラウザ警告

- 320 / 375 / 768 / 1440pxで横方向の文書オーバーフローなし
- 各幅で表示中の主要ボタン・入力・リンクに44px未満の操作領域なし
- ブラウザconsoleの error / warning は0件

## PWA・限定公開に関する確認

- manifestの相対 `start_url` / `scope`、192px / 512px PNG、MIMEを検証
- 限定公開認証用にmanifestへ `crossorigin="use-credentials"` を設定
- Service Workerは同一オリジンの静的資産だけを対象とし、認証応答とOG画像を事前キャッシュしない
- ルートはnetwork-firstで、通信例外時だけ取得済みシェルへフォールバック
- 更新は自動適用せず、設定画面の明示操作で適用。進行中セッションがある間は適用しない
- 古いキャッシュ削除はOneDraw固有prefixへ限定

OSのネットワークを切断する実機操作は自動化環境では行わず、生成済みService WorkerとSites Workerの応答・キャッシュ条件をビルド検証で確認した。

## 音声設定拡張の追加確認 — 2026-08-02

変更前の基準として7 files / 91 tests passedを確認してから実装した。

- TypeScript: `tsc --noEmit` 成功
- Vitest: 9 files / 104 tests passed
  - 既存のtimer、session、phase engine、topic generator、history aggregateは全件維持
  - storage / migration: 17
  - backup: 16
  - audio: 4
  - settings / focus view: 3
- Vite production build: 16 modules transformed
- PWA生成: 8資産を含むバージョン付きService Workerを生成
- Sites Worker検証: home、PWA shell、お題JSON、OG画像、favicon、404、リンク済み5資産が成功

追加テストには次を含む。

- 音声設定追加前のV2設定を読み、テーマ、既存音量、初期時間、初期タイマーモードを保持して新項目だけ補完
- 補完移行の再実行で再書き込みしないこと、補完書き込み失敗時の旧設定・履歴・進行中セッション保持
- 旧V2バックアップの補完読み込み、不正な音声設定の拒否、置換時の新音声設定復元
- 3種類の完了音・工程音が異なるパターンを持つこと
- 3種類の環境音が異なる生成設定を持つこと、同じ環境音の二重起動防止、種類変更・停止時の旧音源停止
- Web Audioがない環境でも音声処理の例外を外へ漏らさないこと
- 設定画面の効果音・環境音選択、試聴操作、環境音OFF時の関連操作無効化

環境音は既定OFFとし、タイマー実行中だけ再生する。再読み込み直後はブラウザの自動再生制限に従い、最初のポインターまたはキーボード操作後に再開する。

## 環境音追加と作業中音量調整の確認 — 2026-08-08

変更前の基準として9 files / 104 tests passedを確認してから実装した。

- TypeScript: `tsc --noEmit` 成功
- Vitest: 9 files / 108 tests passed
- Vite production build: 17 modules transformed
- PWA生成: 新しいJavaScriptを含む8資産でキャッシュ識別子を更新
- Sites Worker検証: home、PWA shell、お題JSON、OG画像、favicon、404、リンク済み5資産が成功

追加確認には次を含む。

- 既存の雨音／波音／せせらぎを維持し、風音／ピンクノイズ／ブラウンノイズを加えた6種類すべてに固有の生成設定があること
- 追加した3種類を既存の `onedraw.settings.v2` から復元できること
- 新しい環境音をJSONバックアップの置換で復元でき、進行中セッションへ触れないこと
- 集中画面に現在値とパーセント表示を備えた環境音量スライダーがあり、環境音OFF時は無効になること
- 設定画面と集中画面が同じ `ambientVolume` を利用し、集中画面では再描画せず再生音量へ即時反映すること
- 外部音声ファイルを追加せず端末内生成を維持し、既存のService Worker更新方式で新しい成果物へ切り替わること

保存スキーマとキーは変更せず、既存の環境音ID、既定値、通常タイマー、工程タイマー、履歴、進行中セッションを維持した。
