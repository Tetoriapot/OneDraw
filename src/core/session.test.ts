import { describe, expect, it } from 'vitest';
import type { HistoryEntry } from '../types';
import {
  addHistoryEntry,
  awaitResult,
  createHistoryEntry,
  createSession,
  extendSession,
  pauseSession,
  resumeSession,
} from './session';

describe('セッション状態遷移', () => {
  it('開始時に終了予定時刻と予定時間を設定する', () => {
    const session = createSession('  夏祭り  ', 60, 1_000, 'session-1');
    expect(session.topic).toBe('夏祭り');
    expect(session.targetEndAt).toBe(3_601_000);
    expect(session.initialPlannedMs).toBe(3_600_000);
  });

  it('一時停止時に残り時間を固定する', () => {
    const session = createSession('', 1, 1_000, 'session-1');
    const paused = pauseSession(session, 11_000);
    expect(paused.mode).toBe('paused');
    expect(paused.pausedRemainingMs).toBe(50_000);
    expect(paused.targetEndAt).toBeNull();
  });

  it('再開時に停止時間を除外し新しい終了時刻を作る', () => {
    const session = createSession('', 1, 1_000, 'session-1');
    const paused = pauseSession(session, 11_000);
    const resumed = resumeSession(paused, 31_000);
    expect(resumed.mode).toBe('running');
    expect(resumed.targetEndAt).toBe(81_000);
    expect(resumed.accumulatedPausedMs).toBe(20_000);
  });

  it('延長しても同じセッションIDを維持する', () => {
    const session = createSession('', 1, 1_000, 'session-1');
    const waiting = awaitResult(session, 61_000);
    const extended = extendSession(waiting, 10, 66_000);
    expect(extended.id).toBe('session-1');
    expect(extended.mode).toBe('running');
    expect(extended.targetEndAt).toBe(666_000);
    expect(extended.totalPlannedMs).toBe(660_000);
    expect(extended.extensionCount).toBe(1);
    expect(extended.accumulatedPausedMs).toBe(5_000);
  });

  it('終了結果の実作業時間から停止時間と結果待ち時間を除外する', () => {
    const session = createSession('', 1, 1_000, 'session-1');
    const paused = pauseSession(session, 11_000);
    const resumed = resumeSession(paused, 31_000);
    const waiting = awaitResult(resumed, 41_000, true);
    const entry = createHistoryEntry(waiting, 'completed', 46_000);
    expect(entry.actualFocusedMs).toBe(20_000);
    expect(entry.accumulatedPausedMs).toBe(25_000);
  });

  it('終了後メモを200文字以内のプレーンテキストとして履歴へ保存する', () => {
    const session = awaitResult(
      createSession('', 1, 1_000, 'memo-session'),
      61_000,
      true,
    );
    const memo = `<strong>${'あ'.repeat(210)}</strong>`;
    const entry = createHistoryEntry(session, 'partial', 62_000, memo);
    expect(entry.memo).toBe(memo.slice(0, 200));
    expect(entry.memo).toContain('<strong>');
    expect(entry.mode).toBe('simple');
  });

  it('延長後もメモ下書きを同じセッションへ保持する', () => {
    const waiting = {
      ...awaitResult(createSession('', 1, 1_000, 'draft'), 61_000),
      draftMemo: '次は服の影から',
    };
    expect(extendSession(waiting, 5, 62_000).draftMemo).toBe(
      '次は服の影から',
    );
  });
});

describe('履歴の一意性', () => {
  it('同じセッションIDを二重登録しない', () => {
    const session = awaitResult(
      createSession('', 1, 1_000, 'same-id'),
      61_000,
      true,
    );
    const entry = createHistoryEntry(session, 'completed', 62_000);
    const first = addHistoryEntry([], entry);
    const second = addHistoryEntry(first, entry);
    expect(second).toHaveLength(1);
  });

  it('履歴を新しい順の最大500件に保つ', () => {
    let history: HistoryEntry[] = [];
    for (let index = 0; index < 502; index += 1) {
      const session = awaitResult(
        createSession('', 1, index * 100_000, `id-${index}`),
        index * 100_000 + 60_000,
        true,
      );
      history = addHistoryEntry(
        history,
        createHistoryEntry(session, 'partial', index * 100_000 + 61_000),
      );
    }
    expect(history).toHaveLength(500);
    expect(history[0]?.id).toBe('id-501');
    expect(history.at(-1)?.id).toBe('id-2');
  });
});
