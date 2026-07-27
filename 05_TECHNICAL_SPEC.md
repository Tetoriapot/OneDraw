# 技術仕様書

## 1. 推奨構成

- Vite
- TypeScript
- Vanilla DOM API
- CSS Modulesは不要。通常CSSを役割別に分割してよい
- Vitest
- ESLint（可能なら）
- Prettier（任意）

UIフレームワークは使用しない。

## 2. 推奨フォルダ構成

```text
/
├─ public/
│  ├─ favicon.svg
│  └─ manifest.webmanifest     # PWA化する場合のみ
├─ src/
│  ├─ main.ts
│  ├─ app.ts
│  ├─ types.ts
│  ├─ core/
│  │  ├─ timer.ts
│  │  ├─ timer.test.ts
│  │  ├─ session.ts
│  │  ├─ session.test.ts
│  │  ├─ storage.ts
│  │  ├─ storage.test.ts
│  │  └─ audio.ts
│  ├─ ui/
│  │  ├─ startView.ts
│  │  ├─ focusView.ts
│  │  ├─ historyView.ts
│  │  ├─ settingsView.ts
│  │  └─ dialog.ts
│  └─ styles/
│     ├─ tokens.css
│     ├─ base.css
│     ├─ layout.css
│     └─ components.css
├─ index.html
├─ package.json
├─ tsconfig.json
├─ vite.config.ts
└─ README.md
```

構成は多少変更してよいが、タイマー計算、保存、画面描画を一つの巨大ファイルへ混在させないこと。

## 3. 状態モデル

### AppMode

```ts
type AppMode = 'idle' | 'running' | 'paused' | 'awaiting-result';
```

### Settings

```ts
interface Settings {
  version: 1;
  theme: 'dark' | 'light' | 'system';
  soundEnabled: boolean;
  soundVolume: number; // 0..1
  defaultDurationMinutes: number; // 1..180
  tryFullscreenOnStart: boolean;
}
```

### ActiveSession

```ts
interface ActiveSession {
  version: 1;
  id: string;
  topic: string;
  mode: 'running' | 'paused' | 'awaiting-result';
  startedAt: number;
  targetEndAt: number | null;
  pausedRemainingMs: number | null;
  initialPlannedMs: number;
  totalPlannedMs: number;
  accumulatedPausedMs: number;
  pauseStartedAt: number | null;
  extensionCount: number;
  completionSignalPlayed: boolean;
}
```

### HistoryEntry

```ts
interface HistoryEntry {
  version: 1;
  id: string;
  topic: string;
  startedAt: number;
  finishedAt: number;
  initialPlannedMs: number;
  totalPlannedMs: number;
  actualFocusedMs: number;
  accumulatedPausedMs: number;
  result: 'completed' | 'partial';
  extensionCount: number;
}
```

## 4. LocalStorageキー

例:

```text
onedraw.settings.v1
onedraw.activeSession.v1
onedraw.history.v1
```

- JSON.parseを直接信頼しない
- 型ガードまたはバリデーション関数を用意
- 不正データは該当キーだけ初期化
- ストレージ書込み失敗をcatchする
- 履歴は最大20件を維持

## 5. ID生成

- `crypto.randomUUID()` を使用
- 非対応時のみ時刻＋乱数のフォールバック

## 6. タイマー計算

### 実行中

```ts
remainingMs = Math.max(0, targetEndAt - Date.now());
```

### 一時停止

```ts
pausedRemainingMs = Math.max(0, targetEndAt - Date.now());
pauseStartedAt = Date.now();
targetEndAt = null;
```

### 再開

```ts
accumulatedPausedMs += Date.now() - pauseStartedAt;
targetEndAt = Date.now() + pausedRemainingMs;
```

### 実作業時間

基本式:

```ts
actualFocusedMs = finishedAt - startedAt - accumulatedPausedMs;
```

終了時に一時停止中だった場合は、現在の一時停止区間も加算してから計算する。

数値は0未満にならないようclampする。

## 7. 自動終了の一意性

同じ終了イベントが複数回呼ばれても副作用が一度だけになるよう設計する。

- stateが`running`の時だけ`awaiting-result`へ遷移
- `completionSignalPlayed`で音を一度だけにする
- 履歴保存時は、同じIDが履歴に存在しないか確認
- 保存後にactiveSessionを削除

## 8. 描画戦略

- 1秒以内の間隔でタイマー部分だけ更新
- 画面全体を毎回再構築しない
- 状態遷移時にビューを描画し直すのは可
- DOMへ挿入するお題は`textContent`を使用

## 9. テーマ

- `data-theme`を`html`要素へ付与
- system時は`prefers-color-scheme`を利用
- OSテーマ変更を監視して反映
- CSSカスタムプロパティで色を管理

## 10. 音

- Web Audio APIで短い2音程度のチャイムを生成してよい
- 音量設定をGainNodeへ反映
- 急に大音量にならない
- ループしない
- ユーザー操作後でなければ再生できない制約を考慮
- 失敗しても例外をUIへ伝播させない

## 11. Fullscreen

- `document.documentElement.requestFullscreen()`を使用
- 解除は`document.exitFullscreen()`
- Promise rejectionをcatch
- 全画面状態はブラウザのイベントから同期
- 全画面失敗をタイマー開始失敗として扱わない

## 12. Wake Lock

任意強化として実装する場合:

- `navigator.wakeLock?.request('screen')`
- 取得失敗は無視
- `visibilitychange`で再取得
- 終了時にrelease

## 13. セキュリティ・プライバシー

- 外部送信なし
- インラインHTMLとしてユーザー入力を描画しない
- `eval`、`new Function`を使用しない
- 不要な権限を要求しない
- 分析SDKを入れない
- READMEに「データは利用端末のLocalStorageに保存」と明記

## 14. PWA

MVP完成後、余力がある場合のみ追加してよい。

- manifest
- 最小限のservice worker
- オフラインで既に読み込んだアプリを開ける

ただしPWA対応のためにMVPの完成やテストを遅らせないこと。PWAを追加する場合も通知権限は要求しない。

## 15. テスト方針

### 単体テスト

- 純粋関数として時間計算をテスト
- fake timerに依存しすぎず、基準時刻を引数で渡せる設計
- storageはStorage互換の依存注入を検討

### 手動テスト

`06_ACCEPTANCE_TESTS.md`に従う。

## 16. ビルドと公開

- `npm run build`で静的ファイルを生成
- 相対パスやViteのbase設定に注意し、GitHub Pagesや一般的な静的サーバーへ置ける構成
- READMEにGitHub Pagesと通常サーバーへの基本的な公開方法を記載してよい
