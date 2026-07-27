import type {
  ActiveSession,
  PhaseDraft,
  SessionPhase,
} from '../types';
import { createId } from './session';
import { getRemainingMs, MINUTE_MS } from './timer';

export const PHASE_PRESETS = {
  30: [
    { name: 'ラフ', minutes: 10 },
    { name: '線画', minutes: 10 },
    { name: '色・仕上げ', minutes: 10 },
  ],
  60: [
    { name: '構図', minutes: 5 },
    { name: 'ラフ', minutes: 15 },
    { name: '線画', minutes: 20 },
    { name: '色', minutes: 15 },
    { name: '仕上げ', minutes: 5 },
  ],
  90: [
    { name: '構図', minutes: 10 },
    { name: 'ラフ', minutes: 20 },
    { name: '線画', minutes: 25 },
    { name: '色', minutes: 25 },
    { name: '仕上げ', minutes: 10 },
  ],
} as const;

export type PhasePresetMinutes = keyof typeof PHASE_PRESETS;

export interface PhaseValidation {
  valid: boolean;
  totalMinutes: number;
  errors: Record<string, string>;
  summary: string;
}

export interface PhaseResolution {
  session: ActiveSession;
  transitionedPhaseCount: number;
  didFinish: boolean;
}

export interface PhaseAdditionResult {
  session: ActiveSession;
  added: boolean;
  reason: string | null;
  transitionedPhaseCount: number;
  didFinish: boolean;
}

export interface PhaseAdvanceResult {
  session: ActiveSession;
  advanced: boolean;
  carriedMs: number;
  transitionedPhaseCount: number;
  didFinish: boolean;
}

function clonePhases(phases: readonly SessionPhase[]): SessionPhase[] {
  return phases.map((phase) => ({ ...phase }));
}

export function createPhaseDrafts(
  preset: PhasePresetMinutes,
  idFactory: () => string = createId,
): PhaseDraft[] {
  return PHASE_PRESETS[preset].map((phase) => ({
    id: idFactory(),
    name: phase.name,
    durationMinutes: phase.minutes,
  }));
}

export function validatePhaseDrafts(
  drafts: readonly PhaseDraft[],
): PhaseValidation {
  const errors: Record<string, string> = {};
  let totalMinutes = 0;

  if (drafts.length < 2) {
    errors.form =
      '工程を2つ以上設定してください。1つだけなら通常タイマーが便利です。';
  } else if (drafts.length > 6) {
    errors.form = '工程は6つまで設定できます。';
  }

  drafts.forEach((draft) => {
    const trimmedName = draft.name.trim();
    if (trimmedName.length === 0) {
      errors[`${draft.id}:name`] = '工程名を入力してください。';
    } else if (trimmedName.length > 20) {
      errors[`${draft.id}:name`] = '工程名は20文字以内で入力してください。';
    }

    if (
      !Number.isInteger(draft.durationMinutes) ||
      draft.durationMinutes < 1 ||
      draft.durationMinutes > 180
    ) {
      errors[`${draft.id}:duration`] =
        '1分以上の整数を入力してください。';
    } else {
      totalMinutes += draft.durationMinutes;
    }
  });

  if (totalMinutes > 180) {
    errors.total = '合計時間は180分以内にしてください。';
  }
  if (totalMinutes < 1 && drafts.length >= 2) {
    errors.total = '合計時間を1分以上にしてください。';
  }

  const summary = Object.values(errors)[0] ?? '';
  return {
    valid: Object.keys(errors).length === 0,
    totalMinutes,
    errors,
    summary,
  };
}

export function createPhasedSession(
  topic: string,
  drafts: readonly PhaseDraft[],
  now = Date.now(),
  id = createId(),
): ActiveSession {
  const validation = validatePhaseDrafts(drafts);
  if (!validation.valid) {
    throw new Error(validation.summary || '工程設定が正しくありません。');
  }

  const phases: SessionPhase[] = drafts.map((draft, index) => ({
    id: draft.id,
    name: draft.name.trim(),
    plannedMs: draft.durationMinutes * MINUTE_MS,
    actualFocusedMs: 0,
    startedAt: index === 0 ? now : null,
    completedAt: null,
  }));
  const totalPlannedMs = validation.totalMinutes * MINUTE_MS;
  const firstPhase = phases[0];
  if (!firstPhase) throw new Error('工程を作成できませんでした。');

  return {
    version: 2,
    id,
    topic: topic.trim(),
    mode: 'running',
    timerMode: 'phased',
    startedAt: now,
    targetEndAt: now + totalPlannedMs,
    pausedRemainingMs: null,
    initialPlannedMs: totalPlannedMs,
    totalPlannedMs,
    accumulatedPausedMs: 0,
    pauseStartedAt: null,
    extensionCount: 0,
    completionSignalPlayed: false,
    phases,
    currentPhaseIndex: 0,
    phaseTargetEndAt: now + firstPhase.plannedMs,
    phasePausedRemainingMs: null,
    phaseStartedAt: now,
    draftMemo: '',
  };
}

export function getCurrentPhase(
  session: ActiveSession,
): SessionPhase | null {
  if (
    session.timerMode !== 'phased' ||
    session.currentPhaseIndex === null
  ) {
    return null;
  }
  return session.phases[session.currentPhaseIndex] ?? null;
}

function remainingCapacity(phase: SessionPhase | null): number {
  if (!phase) return 0;
  return Math.max(0, phase.plannedMs - phase.actualFocusedMs);
}

export function getPhaseRemainingMs(
  session: ActiveSession,
  now = Date.now(),
): number {
  const phase = getCurrentPhase(session);
  const capacity = remainingCapacity(phase);
  if (!phase) return 0;
  if (session.mode === 'paused') {
    return Math.min(
      capacity,
      Math.max(0, session.phasePausedRemainingMs ?? 0),
    );
  }
  if (session.mode === 'awaiting-result') return 0;
  return Math.min(
    capacity,
    Math.max(0, (session.phaseTargetEndAt ?? now) - now),
  );
}

export function getPhaseProgressPercent(
  session: ActiveSession,
  now = Date.now(),
): number {
  const phase = getCurrentPhase(session);
  if (!phase || phase.plannedMs <= 0) return 0;
  const elapsed = phase.plannedMs - getPhaseRemainingMs(session, now);
  return Math.min(100, Math.max(0, (elapsed / phase.plannedMs) * 100));
}

export function resolvePhasedSession(
  session: ActiveSession,
  now = Date.now(),
): PhaseResolution {
  if (
    session.timerMode !== 'phased' ||
    session.currentPhaseIndex === null ||
    session.mode !== 'running'
  ) {
    return {
      session,
      transitionedPhaseCount: 0,
      didFinish: getRemainingMs(session, now) <= 0,
    };
  }

  let currentPhaseIndex = session.currentPhaseIndex;
  let phaseTargetEndAt = session.phaseTargetEndAt ?? now;
  let phaseStartedAt = session.phaseStartedAt ?? now;
  let transitionedPhaseCount = 0;
  let didFinish = false;
  const phases = clonePhases(session.phases);

  while (now >= phaseTargetEndAt) {
    const current = phases[currentPhaseIndex];
    if (!current) {
      didFinish = true;
      break;
    }

    current.actualFocusedMs = current.plannedMs;
    current.startedAt ??= phaseStartedAt;
    current.completedAt = phaseTargetEndAt;

    if (currentPhaseIndex >= phases.length - 1) {
      didFinish = true;
      break;
    }

    currentPhaseIndex += 1;
    transitionedPhaseCount += 1;
    const next = phases[currentPhaseIndex];
    if (!next) {
      didFinish = true;
      break;
    }
    phaseStartedAt = phaseTargetEndAt;
    next.startedAt ??= phaseStartedAt;
    phaseTargetEndAt += remainingCapacity(next);
  }

  if (getRemainingMs(session, now) <= 0) didFinish = true;

  return {
    session: {
      ...session,
      phases,
      currentPhaseIndex,
      phaseTargetEndAt,
      phaseStartedAt,
    },
    transitionedPhaseCount,
    didFinish,
  };
}

export function pausePhasedSession(
  session: ActiveSession,
  now = Date.now(),
): ActiveSession {
  if (session.timerMode !== 'phased' || session.mode !== 'running') {
    return session;
  }
  const resolution = resolvePhasedSession(session, now);
  if (resolution.didFinish) return resolution.session;

  const phases = clonePhases(resolution.session.phases);
  const currentIndex = resolution.session.currentPhaseIndex;
  const current = currentIndex === null ? null : phases[currentIndex];
  const phaseRemainingMs = getPhaseRemainingMs(resolution.session, now);
  if (current) {
    current.actualFocusedMs = Math.min(
      current.plannedMs,
      current.actualFocusedMs +
        Math.max(0, remainingCapacity(current) - phaseRemainingMs),
    );
  }

  return {
    ...resolution.session,
    mode: 'paused',
    targetEndAt: null,
    pausedRemainingMs: getRemainingMs(resolution.session, now),
    pauseStartedAt: now,
    phases,
    phaseTargetEndAt: null,
    phasePausedRemainingMs: phaseRemainingMs,
    phaseStartedAt: null,
  };
}

export function resumePhasedSession(
  session: ActiveSession,
  now = Date.now(),
): ActiveSession {
  if (session.timerMode !== 'phased' || session.mode !== 'paused') {
    return session;
  }

  let currentPhaseIndex = session.currentPhaseIndex ?? 0;
  let phaseRemainingMs = Math.max(0, session.phasePausedRemainingMs ?? 0);
  const phases = clonePhases(session.phases);

  while (
    phaseRemainingMs <= 0 &&
    currentPhaseIndex < phases.length - 1
  ) {
    const current = phases[currentPhaseIndex];
    if (current) {
      current.actualFocusedMs = current.plannedMs;
      current.completedAt ??= session.pauseStartedAt ?? now;
    }
    currentPhaseIndex += 1;
    const next = phases[currentPhaseIndex];
    if (!next) break;
    next.startedAt ??= now;
    phaseRemainingMs = remainingCapacity(next);
  }

  const remainingMs = Math.max(0, session.pausedRemainingMs ?? 0);
  const currentPauseMs =
    session.pauseStartedAt === null ? 0 : Math.max(0, now - session.pauseStartedAt);

  return {
    ...session,
    mode: 'running',
    targetEndAt: now + remainingMs,
    pausedRemainingMs: null,
    accumulatedPausedMs: session.accumulatedPausedMs + currentPauseMs,
    pauseStartedAt: null,
    phases,
    currentPhaseIndex,
    phaseTargetEndAt: now + phaseRemainingMs,
    phasePausedRemainingMs: null,
    phaseStartedAt: now,
  };
}

export function addFiveMinutesToCurrentPhase(
  session: ActiveSession,
  now = Date.now(),
): PhaseAdditionResult {
  if (
    session.timerMode !== 'phased' ||
    (session.mode !== 'running' && session.mode !== 'paused') ||
    session.currentPhaseIndex === null
  ) {
    return {
      session,
      added: false,
      reason: '工程タイマーの作業中だけ追加できます。',
      transitionedPhaseCount: 0,
      didFinish: false,
    };
  }

  const resolution =
    session.mode === 'running'
      ? resolvePhasedSession(session, now)
      : {
          session,
          transitionedPhaseCount: 0,
          didFinish: false,
        };
  const currentSession = resolution.session;
  if (resolution.didFinish || getRemainingMs(currentSession, now) <= 0) {
    return {
      session: currentSession,
      added: false,
      reason: '時間が終了したため追加できません。',
      transitionedPhaseCount: resolution.transitionedPhaseCount,
      didFinish: true,
    };
  }

  if (
    currentSession.totalPlannedMs + 5 * MINUTE_MS >
    180 * MINUTE_MS
  ) {
    return {
      session: currentSession,
      added: false,
      reason: '合計時間は180分以内にしてください。',
      transitionedPhaseCount: resolution.transitionedPhaseCount,
      didFinish: false,
    };
  }

  const phases = clonePhases(currentSession.phases);
  const currentIndex = currentSession.currentPhaseIndex;
  const current =
    currentIndex === null ? null : phases[currentIndex];
  if (!current) {
    return {
      session: currentSession,
      added: false,
      reason: '現在の工程を確認できませんでした。',
      transitionedPhaseCount: resolution.transitionedPhaseCount,
      didFinish: false,
    };
  }
  current.plannedMs += 5 * MINUTE_MS;

  return {
    session: {
      ...currentSession,
      phases,
      totalPlannedMs: currentSession.totalPlannedMs + 5 * MINUTE_MS,
      targetEndAt:
        currentSession.targetEndAt === null
          ? null
          : currentSession.targetEndAt + 5 * MINUTE_MS,
      pausedRemainingMs:
        currentSession.pausedRemainingMs === null
          ? null
          : currentSession.pausedRemainingMs + 5 * MINUTE_MS,
      phaseTargetEndAt:
        currentSession.phaseTargetEndAt === null
          ? null
          : currentSession.phaseTargetEndAt + 5 * MINUTE_MS,
      phasePausedRemainingMs:
        currentSession.phasePausedRemainingMs === null
          ? null
          : currentSession.phasePausedRemainingMs + 5 * MINUTE_MS,
    },
    added: true,
    reason: null,
    transitionedPhaseCount: resolution.transitionedPhaseCount,
    didFinish: false,
  };
}

export function advancePhaseWithCarry(
  session: ActiveSession,
  now = Date.now(),
): PhaseAdvanceResult {
  if (
    session.timerMode !== 'phased' ||
    session.mode !== 'running' ||
    session.currentPhaseIndex === null ||
    session.currentPhaseIndex >= session.phases.length - 1
  ) {
    return {
      session,
      advanced: false,
      carriedMs: 0,
      transitionedPhaseCount: 0,
      didFinish: false,
    };
  }

  const resolution = resolvePhasedSession(session, now);
  if (
    resolution.didFinish ||
    resolution.transitionedPhaseCount > 0 ||
    resolution.session.currentPhaseIndex === null ||
    resolution.session.currentPhaseIndex >=
      resolution.session.phases.length - 1
  ) {
    return {
      session: resolution.session,
      advanced: false,
      carriedMs: 0,
      transitionedPhaseCount: resolution.transitionedPhaseCount,
      didFinish: resolution.didFinish,
    };
  }

  const phases = clonePhases(resolution.session.phases);
  const currentIndex = resolution.session.currentPhaseIndex;
  const current = phases[currentIndex];
  const next = phases[currentIndex + 1];
  if (!current || !next) {
    return {
      session: resolution.session,
      advanced: false,
      carriedMs: 0,
      transitionedPhaseCount: resolution.transitionedPhaseCount,
      didFinish: false,
    };
  }

  const carriedMs = getPhaseRemainingMs(resolution.session, now);
  const consumedMs = Math.max(0, remainingCapacity(current) - carriedMs);
  current.actualFocusedMs = Math.min(
    current.plannedMs,
    current.actualFocusedMs + consumedMs,
  );
  current.plannedMs = current.actualFocusedMs;
  current.completedAt = now;
  next.plannedMs += carriedMs;
  next.startedAt ??= now;

  return {
    session: {
      ...resolution.session,
      phases,
      currentPhaseIndex: currentIndex + 1,
      phaseTargetEndAt: now + remainingCapacity(next),
      phaseStartedAt: now,
    },
    advanced: true,
    carriedMs,
    transitionedPhaseCount: 0,
    didFinish: false,
  };
}

export function preparePhasedForFinish(
  session: ActiveSession,
  now = Date.now(),
): ActiveSession {
  if (
    session.timerMode !== 'phased' ||
    session.currentPhaseIndex === null
  ) {
    return session;
  }

  const resolution =
    session.mode === 'running'
      ? resolvePhasedSession(session, now)
      : {
          session,
          transitionedPhaseCount: 0,
          didFinish: false,
        };
  const prepared = resolution.session;
  const phases = clonePhases(prepared.phases);
  const current =
    prepared.currentPhaseIndex === null
      ? null
      : phases[prepared.currentPhaseIndex];

  if (current && current.completedAt === null) {
    if (prepared.mode === 'running') {
      const remaining = getPhaseRemainingMs(prepared, now);
      current.actualFocusedMs = Math.min(
        current.plannedMs,
        current.actualFocusedMs +
          Math.max(0, remainingCapacity(current) - remaining),
      );
    }
    current.completedAt = now;
  }

  return { ...prepared, phases };
}

export function extendPhasedSession(
  session: ActiveSession,
  extensionMinutes: 5 | 10 | 15,
  now = Date.now(),
): ActiveSession {
  if (session.timerMode !== 'phased' || session.mode !== 'running') {
    return session;
  }
  const extensionMs = extensionMinutes * MINUTE_MS;
  const phases = clonePhases(session.phases);
  const last = phases.at(-1);

  if (last?.name === '延長') {
    last.plannedMs += extensionMs;
    last.completedAt = null;
    last.startedAt = now;
  } else {
    phases.push({
      id: createId(),
      name: '延長',
      plannedMs: extensionMs,
      actualFocusedMs: 0,
      startedAt: now,
      completedAt: null,
    });
  }

  return {
    ...session,
    phases,
    currentPhaseIndex: phases.length - 1,
    phaseTargetEndAt: now + extensionMs,
    phasePausedRemainingMs: null,
    phaseStartedAt: now,
  };
}
