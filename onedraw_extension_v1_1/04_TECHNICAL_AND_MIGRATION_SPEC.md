# OneDraw v1.1 技術仕様・データ移行

## 1. 基本方針

実際の既存コードを確認し、現在の型と保存キーへ合わせて実装すること。この文書の型名は設計意図を示すもので、既存設計を無視して全面置換する指示ではない。

## 2. 推奨モジュール分割

既存構成に合わせつつ、責務として次を分離する。

```text
src/
  timer/
    timer-engine.ts          # 既存の全体タイマー
    phase-engine.ts          # 工程計算の純粋ロジック
    session-types.ts
  topics/
    topic-generator.ts       # 抽選・ロック・文字列組立
    topic-store.ts
  history/
    history-store.ts
    history-aggregate.ts     # 日別・期間集計
  storage/
    storage-adapter.ts
    migrations.ts
    backup.ts                # export/import/validation
  pwa/
    register-service-worker.ts
  ui/
    ...
public/
  data/topics.ja.json
  manifest.webmanifest
  icons/
```

無理にこのパスへ変更せず、既存の規模に合う最小構成にする。

## 3. データモデル例

### 3.1 工程

```ts
type SessionPhase = {
  id: string;
  name: string;
  plannedSeconds: number;
  actualWorkSeconds: number;
  startedAt: string | null;
  completedAt: string | null;
};
```

### 3.2 進行中セッション

```ts
type ActiveSessionV2 = {
  schemaVersion: 2;
  id: string;
  topic: string;
  mode: 'simple' | 'phased';
  status: 'running' | 'paused' | 'finished-awaiting-result';
  startedAt: string;
  targetEndAt: string | null;
  pausedAt: string | null;
  pausedRemainingMs: number | null;
  plannedSeconds: number;
  addedSeconds: number;
  currentPhaseIndex: number | null;
  phaseTargetEndAt: string | null;
  phasePausedRemainingMs: number | null;
  phases: SessionPhase[];
  draftMemo: string;
  completionHandled: boolean;
  updatedAt: string;
};
```

既存タイマーが別の表現なら、二重の真実を持たないよう統合する。

### 3.3 履歴

```ts
type HistoryEntryV2 = {
  schemaVersion: 2;
  id: string;
  topic: string;
  mode: 'simple' | 'phased';
  result: 'completed' | 'partial';
  startedAt: string;
  finishedAt: string;
  plannedSeconds: number;
  actualWorkSeconds: number;
  addedSeconds: number;
  memo: string;
  phases: SessionPhase[];
};
```

古い履歴の欠損項目は次の既定値で扱う。

- `mode`: `simple`
- `memo`: `''`
- `phases`: `[]`
- `addedSeconds`: `0`
- `schemaVersion`: 読込時に旧形式として判定

## 4. ストレージ設計

### 4.1 名前空間

既存キーを調査し、可能なら次のような名前空間へ整理する。

```text
onedraw:schemaVersion
onedraw:settings
onedraw:activeSession
onedraw:history
onedraw:topicGenerator
onedraw:migrationState
```

ただし、既存キーからの移行を必ず行い、旧キーを即座に消さない。

### 4.2 書込みの安全性

- JSON生成を先に成功させてからLocalStorageへ書く。
- 複数キーを更新する処理では、一時キーへ書込み、検証後に本キーへ反映する方式を検討する。
- インポート置換では、現在データのメモリ上バックアップを保持し、途中失敗時に戻す。
- `QuotaExceededError` を捕捉する。
- 保存失敗でも実行中セッションのメモリ状態は継続する。

## 5. 移行手順

### 5.1 初回起動

1. 現在のスキーマバージョンを読む。
2. バージョンがなければ旧形式として検査する。
3. 旧設定、旧履歴、旧activeSessionをパースする。
4. 各レコードをV2へ変換する。
5. 変換結果をメモリ上で検証する。
6. 一時キーへ保存する。
7. 一時キーを再読込し検証する。
8. 本キーへ反映する。
9. migrationStateへ完了を記録する。
10. 旧キーは少なくともその起動中は残す。削除する場合も、次回正常起動確認後とする。

### 5.2 冪等性

- 変換後の履歴IDは元IDを維持する。
- 元IDがなければ、日時・お題・予定時間などから安定IDを作るか、一度だけUUIDを付与して移行完了を記録する。
- 同じ移行を再実行しても履歴件数が増えない。
- migrationStateが壊れていても、V2データの有無と内容を確認して安全側へ倒す。

### 5.3 進行中セッション

旧activeSessionは `mode: simple` として移行する。

- running：旧targetEndAtを維持
- paused：旧残り時間を維持
- すでに終了：終了待ち状態へする
- 不明状態：破棄せず、可能なら安全な終了確認を出す。復元不能なら履歴へ自動登録しない

## 6. 工程計算

### 6.1 純粋関数化

DOMやLocalStorageに依存しない関数を用意する。

```ts
getPhaseAtTime(session, now): PhaseResolution
addTimeToCurrentPhase(session, seconds, now): ActiveSessionV2
advancePhaseWithCarry(session, now): ActiveSessionV2
pauseSession(session, now): ActiveSessionV2
resumeSession(session, now): ActiveSessionV2
resolveSessionState(session, now): SessionResolution
```

### 6.2 背景復帰

`resolveSessionState` は次を返せるようにする。

```ts
type SessionResolution = {
  session: ActiveSessionV2;
  transitionedPhaseCount: number;
  didFinish: boolean;
};
```

UI側は `transitionedPhaseCount > 0` でも工程音を最大1回だけ鳴らす。

### 6.3 時刻変更

端末時計が大きく巻き戻された場合でも負数や無限時間を出さない。

- 残り時間は0以上、上限はセッション設定上限＋追加分以内にクランプ
- 不自然な時計変更を検知してもクラッシュしない
- v1.1では警告表示は必須でない

## 7. 集計

日付キーは端末ローカル時刻で生成する。

```ts
function toLocalDateKey(date: Date): string; // YYYY-MM-DD
```

UTC日付の文字列切り出しだけで日付を決めない。

集計関数：

```ts
aggregateByDay(history): Map<string, DayAggregate>
calculateStats(history, now): StatsSummary
getEntriesForDate(history, dateKey): HistoryEntryV2[]
```

不正レコードは集計から除外し、アプリ全体を停止させない。

## 8. バックアップ検証

手書きの型キャストだけで受け入れず、ランタイム検証を実装する。新規の大きな依存ライブラリを入れず、型ガードでもよい。

検証項目：

- ルートがオブジェクト
- `app === 'OneDraw'`
- 対応スキーマバージョン
- `data.history` が配列
- 各履歴の必須項目と数値範囲
- 文字列長
- ID重複
- 日付がパース可能
- 件数上限。極端に大きいファイルは拒否する
- ファイルサイズ上限を設定する。目安5MB

未知の将来バージョンは勝手に読み替えず拒否し、現在データを守る。

## 9. PWAキャッシュ

- app shellをcache-firstまたはstale-while-revalidateで扱う。
- HTMLは更新を取り込みやすい戦略にする。
- activeSessionやLocalStorageはService Workerで扱わない。
- API通信はないため、不要なfetch interceptionを増やさない。
- 開発環境ではService Workerがデバッグを邪魔しない構成にする。
- base pathを考慮する。

## 10. セキュリティ・プライバシー

- `innerHTML` へユーザー入力を入れない。
- お題JSONも信頼しすぎず文字列として描画する。
- インポートJSONからプロトタイプ汚染につながるキーをそのままマージしない。
- ファイル内容を外部送信しない。
- エクスポートにブラウザ情報や端末識別情報を含めない。
- CSPを追加する場合、PWAとWeb Audioを壊さない範囲で設定する。

## 11. 性能

- 履歴500件で開始画面やタイマー更新が重くならない。
- カレンダー集計は画面表示時または履歴変更時に行い、1秒ごとのタイマー更新で再集計しない。
- 履歴一覧は段階表示する。
- お題JSONは小規模に保ち、初期表示を妨げない。必要時遅延読込でもよい。
