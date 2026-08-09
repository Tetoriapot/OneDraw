import { describe, expect, it } from 'vitest';
import type { ActiveSession } from '../types';
import {
  formatCalmRemainingTime,
  formatRemainingTime,
  getProgressPercent,
  getRemainingMs,
  hasExpired,
} from './timer';

const runningSession: ActiveSession = {
  version: 2,
  id: 'timer-test',
  topic: '',
  mode: 'running',
  timerMode: 'simple',
  startedAt: 1_000,
  targetEndAt: 61_000,
  pausedRemainingMs: null,
  initialPlannedMs: 60_000,
  totalPlannedMs: 60_000,
  accumulatedPausedMs: 0,
  pauseStartedAt: null,
  extensionCount: 0,
  completionSignalPlayed: false,
  phases: [],
  currentPhaseIndex: null,
  phaseTargetEndAt: null,
  phasePausedRemainingMs: null,
  phaseStartedAt: null,
  draftMemo: '',
};

describe('タイマー計算', () => {
  it('targetEndAtと現在時刻の差から残り時間を計算する', () => {
    expect(getRemainingMs(runningSession, 11_000)).toBe(50_000);
  });

  it('残り時間を0未満にしない', () => {
    expect(getRemainingMs(runningSession, 70_000)).toBe(0);
    expect(hasExpired(runningSession, 70_000)).toBe(true);
  });

  it('端末時計が巻き戻っても予定時間を超えて増やさない', () => {
    expect(getRemainingMs(runningSession, 0)).toBe(60_000);
  });

  it('一時停止中は保存された残り時間を返す', () => {
    const paused: ActiveSession = {
      ...runningSession,
      mode: 'paused',
      targetEndAt: null,
      pausedRemainingMs: 42_000,
      pauseStartedAt: 19_000,
    };
    expect(getRemainingMs(paused, 999_000)).toBe(42_000);
  });

  it('0秒で一時停止になったセッションも終了扱いにする', () => {
    const pausedAtZero: ActiveSession = {
      ...runningSession,
      mode: 'paused',
      targetEndAt: null,
      pausedRemainingMs: 0,
      pauseStartedAt: 61_000,
    };
    expect(hasExpired(pausedAtZero, 61_000)).toBe(true);
    expect(
      hasExpired({ ...pausedAtZero, mode: 'awaiting-result' }, 61_000),
    ).toBe(false);
  });

  it('経過時間に合わせて進捗率を計算する', () => {
    expect(getProgressPercent(runningSession, 31_000)).toBe(50);
  });

  it('100分以上を含む残り時間をMM:SS形式にする', () => {
    expect(formatRemainingTime(125 * 60_000 + 9_000)).toBe('125:09');
    expect(formatRemainingTime(-1)).toBe('00:00');
  });

  it('プレッシャー軽減表示では終了済みと非有限値を安全に扱う', () => {
    expect(formatCalmRemainingTime(0)).toBe('終了');
    expect(formatCalmRemainingTime(-1)).toBe('終了');
    expect(formatCalmRemainingTime(Number.NaN)).toBe('終了');
    expect(formatCalmRemainingTime(Number.POSITIVE_INFINITY)).toBe('終了');
    expect(formatCalmRemainingTime(Number.NEGATIVE_INFINITY)).toBe('終了');
  });

  it('プレッシャー軽減表示では1分未満を秒数なしで表す', () => {
    expect(formatCalmRemainingTime(1)).toBe('残り1分未満');
    expect(formatCalmRemainingTime(59_999)).toBe('残り1分未満');
  });

  it('プレッシャー軽減表示では1分以上を分単位で切り上げる', () => {
    expect(formatCalmRemainingTime(60_000)).toBe('残り約1分');
    expect(formatCalmRemainingTime(60_001)).toBe('残り約2分');
    expect(formatCalmRemainingTime(125 * 60_000 + 1)).toBe('残り約126分');
  });
});
