import { describe, expect, it } from 'vitest';
import type { PhaseDraft } from '../types';
import { awaitResult, extendSession } from './session';
import {
  addFiveMinutesToCurrentPhase,
  advancePhaseWithCarry,
  createPhaseDrafts,
  createPhasedSession,
  extendPhasedSession,
  getPhaseRemainingMs,
  pausePhasedSession,
  PHASE_PRESETS,
  preparePhasedForFinish,
  resolvePhasedSession,
  resumePhasedSession,
  validatePhaseDrafts,
} from './phase-engine';

const MINUTE = 60_000;

function drafts60(): PhaseDraft[] {
  let index = 0;
  return createPhaseDrafts(60, () => `phase-${index++}`);
}

describe('工程プリセットと検証', () => {
  it.each([30, 60, 90] as const)(
    '%d分プリセットの合計が正しい',
    (minutes) => {
      const total = PHASE_PRESETS[minutes].reduce(
        (sum, phase) => sum + phase.minutes,
        0,
      );
      expect(total).toBe(minutes);
      expect(validatePhaseDrafts(createPhaseDrafts(minutes)).valid).toBe(true);
    },
  );

  it('工程名・整数時間・件数・合計上限を検証する', () => {
    expect(
      validatePhaseDrafts([
        { id: 'a', name: '', durationMinutes: 0 },
        { id: 'b', name: 'x'.repeat(21), durationMinutes: 181.5 },
      ]),
    ).toMatchObject({ valid: false, totalMinutes: 0 });
    expect(
      validatePhaseDrafts([
        { id: 'a', name: 'A', durationMinutes: 100 },
        { id: 'b', name: 'B', durationMinutes: 81 },
      ]).errors.total,
    ).toContain('180分');
  });
});

describe('工程タイマー状態解決', () => {
  it('開始直後の全体・現在工程時間が正しい', () => {
    const session = createPhasedSession('', drafts60(), 0, 'session');
    expect(session.targetEndAt).toBe(60 * MINUTE);
    expect(session.phaseTargetEndAt).toBe(5 * MINUTE);
    expect(getPhaseRemainingMs(session, 0)).toBe(5 * MINUTE);
    expect(session.currentPhaseIndex).toBe(0);
  });

  it('工程境界で一度だけ次工程へ進む', () => {
    const session = createPhasedSession('', drafts60(), 0, 'session');
    const first = resolvePhasedSession(session, 5 * MINUTE);
    expect(first.transitionedPhaseCount).toBe(1);
    expect(first.session.currentPhaseIndex).toBe(1);
    expect(first.session.phases[0]?.actualFocusedMs).toBe(5 * MINUTE);

    const repeated = resolvePhasedSession(first.session, 5 * MINUTE);
    expect(repeated.transitionedPhaseCount).toBe(0);
    expect(repeated.session.currentPhaseIndex).toBe(1);
  });

  it('背景復帰で複数工程を一度に越える', () => {
    const session = createPhasedSession('', drafts60(), 0, 'session');
    const resolution = resolvePhasedSession(session, 25 * MINUTE);
    expect(resolution.transitionedPhaseCount).toBe(2);
    expect(resolution.session.currentPhaseIndex).toBe(2);
    expect(getPhaseRemainingMs(resolution.session, 25 * MINUTE)).toBe(
      15 * MINUTE,
    );
  });

  it('一時停止と再開で全体・工程の残り時間を固定する', () => {
    const session = createPhasedSession('', drafts60(), 0, 'session');
    const paused = pausePhasedSession(session, 2 * MINUTE);
    expect(paused.mode).toBe('paused');
    expect(paused.pausedRemainingMs).toBe(58 * MINUTE);
    expect(paused.phasePausedRemainingMs).toBe(3 * MINUTE);
    expect(getPhaseRemainingMs(paused, 40 * MINUTE)).toBe(3 * MINUTE);

    const resumed = resumePhasedSession(paused, 10 * MINUTE);
    expect(resumed.targetEndAt).toBe(68 * MINUTE);
    expect(resumed.phaseTargetEndAt).toBe(13 * MINUTE);
    expect(resumed.accumulatedPausedMs).toBe(8 * MINUTE);
  });

  it('時計が巻き戻っても工程残り時間を設定値より増やさない', () => {
    const session = createPhasedSession('', drafts60(), 10 * MINUTE, 'session');
    expect(getPhaseRemainingMs(session, 0)).toBe(5 * MINUTE);
  });
});

describe('工程操作', () => {
  it('現在工程への5分追加で工程・全体・終了時刻を延ばす', () => {
    const session = createPhasedSession('', drafts60(), 0, 'session');
    const result = addFiveMinutesToCurrentPhase(session, 2 * MINUTE);
    expect(result.added).toBe(true);
    expect(result.session.totalPlannedMs).toBe(65 * MINUTE);
    expect(result.session.targetEndAt).toBe(65 * MINUTE);
    expect(result.session.phaseTargetEndAt).toBe(10 * MINUTE);
    expect(result.session.phases[0]?.plannedMs).toBe(10 * MINUTE);
  });

  it('工程境界後の5分追加は解決後の現在工程へ加える', () => {
    const session = createPhasedSession('', drafts60(), 0, 'session');
    const result = addFiveMinutesToCurrentPhase(
      session,
      5 * MINUTE + 1,
    );
    expect(result.added).toBe(true);
    expect(result.transitionedPhaseCount).toBe(1);
    expect(result.session.currentPhaseIndex).toBe(1);
    expect(result.session.phases[0]?.plannedMs).toBe(5 * MINUTE);
    expect(result.session.phases[1]?.plannedMs).toBe(20 * MINUTE);
  });

  it('合計180分を超える5分追加を拒否する', () => {
    const drafts = [
      { id: 'a', name: 'A', durationMinutes: 90 },
      { id: 'b', name: 'B', durationMinutes: 90 },
    ];
    const session = createPhasedSession('', drafts, 0, 'session');
    const result = addFiveMinutesToCurrentPhase(session, 0);
    expect(result.added).toBe(false);
    expect(result.session).toStrictEqual(session);
  });

  it('次工程へ進むと残り時間を繰り越し全体終了を維持する', () => {
    const session = createPhasedSession('', drafts60(), 0, 'session');
    const result = advancePhaseWithCarry(session, 2 * MINUTE);
    expect(result.advanced).toBe(true);
    expect(result.carriedMs).toBe(3 * MINUTE);
    expect(result.session.currentPhaseIndex).toBe(1);
    expect(result.session.phases[0]?.plannedMs).toBe(2 * MINUTE);
    expect(result.session.phases[1]?.plannedMs).toBe(18 * MINUTE);
    expect(result.session.phaseTargetEndAt).toBe(20 * MINUTE);
    expect(result.session.targetEndAt).toBe(60 * MINUTE);
  });

  it('確認中に自動遷移した場合は次の工程を重ねて飛ばさない', () => {
    const session = createPhasedSession('', drafts60(), 0, 'session');
    const result = advancePhaseWithCarry(session, 5 * MINUTE + 1);
    expect(result.advanced).toBe(false);
    expect(result.transitionedPhaseCount).toBe(1);
    expect(result.session.currentPhaseIndex).toBe(1);
  });

  it('最終工程では次工程へ進まない', () => {
    const session = createPhasedSession('', drafts60(), 0, 'session');
    const atLast = resolvePhasedSession(session, 55 * MINUTE).session;
    expect(atLast.currentPhaseIndex).toBe(4);
    expect(advancePhaseWithCarry(atLast, 56 * MINUTE).advanced).toBe(false);
  });

  it('最終終了を再判定しても工程遷移を重複しない', () => {
    const session = createPhasedSession('', drafts60(), 0, 'session');
    const finished = resolvePhasedSession(session, 60 * MINUTE);
    expect(finished.didFinish).toBe(true);
    const repeated = resolvePhasedSession(finished.session, 61 * MINUTE);
    expect(repeated.didFinish).toBe(true);
    expect(repeated.transitionedPhaseCount).toBe(0);
  });

  it('連続延長では延長工程を増殖させない', () => {
    const session = createPhasedSession('', drafts60(), 0, 'session');
    const finished = preparePhasedForFinish(session, 60 * MINUTE);
    const waiting = awaitResult(finished, 60 * MINUTE);
    const first = extendPhasedSession(
      extendSession(waiting, 5, 61 * MINUTE),
      5,
      61 * MINUTE,
    );
    const secondFinished = preparePhasedForFinish(first, 66 * MINUTE);
    const secondWaiting = awaitResult(secondFinished, 66 * MINUTE);
    const second = extendPhasedSession(
      extendSession(secondWaiting, 10, 67 * MINUTE),
      10,
      67 * MINUTE,
    );
    expect(second.phases.filter((phase) => phase.name === '延長')).toHaveLength(
      1,
    );
    expect(second.phases.at(-1)?.plannedMs).toBe(15 * MINUTE);
  });
});
