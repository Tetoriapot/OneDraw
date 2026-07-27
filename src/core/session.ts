import type { ActiveSession, HistoryEntry, ResultKind } from '../types';
import { getRemainingMs, MINUTE_MS } from './timer';

export function createSession(
  topic: string,
  durationMinutes: number,
  now = Date.now(),
  id = createId(),
): ActiveSession {
  const plannedMs = durationMinutes * MINUTE_MS;
  return {
    version: 2,
    id,
    topic: topic.trim(),
    mode: 'running',
    timerMode: 'simple',
    startedAt: now,
    targetEndAt: now + plannedMs,
    pausedRemainingMs: null,
    initialPlannedMs: plannedMs,
    totalPlannedMs: plannedMs,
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
}

export function pauseSession(session: ActiveSession, now = Date.now()): ActiveSession {
  if (session.mode !== 'running' || session.timerMode !== 'simple') return session;

  return {
    ...session,
    mode: 'paused',
    pausedRemainingMs: getRemainingMs(session, now),
    targetEndAt: null,
    pauseStartedAt: now,
  };
}

export function resumeSession(session: ActiveSession, now = Date.now()): ActiveSession {
  if (session.mode !== 'paused' || session.timerMode !== 'simple') return session;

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
  };
}

export function awaitResult(
  session: ActiveSession,
  now = Date.now(),
  signalHandled = false,
): ActiveSession {
  if (session.mode === 'awaiting-result') return session;

  const waitingStartedAt =
    session.mode === 'running' && session.targetEndAt !== null
      ? Math.min(now, session.targetEndAt)
      : session.pauseStartedAt ?? now;

  return {
    ...session,
    mode: 'awaiting-result',
    targetEndAt: null,
    pausedRemainingMs: 0,
    pauseStartedAt: waitingStartedAt,
    completionSignalPlayed: signalHandled,
    phaseTargetEndAt: null,
    phasePausedRemainingMs: session.timerMode === 'phased' ? 0 : null,
    phaseStartedAt: null,
  };
}

export function markCompletionSignalHandled(session: ActiveSession): ActiveSession {
  return { ...session, completionSignalPlayed: true };
}

export function extendSession(
  session: ActiveSession,
  extensionMinutes: 5 | 10 | 15,
  now = Date.now(),
): ActiveSession {
  if (session.mode !== 'awaiting-result') return session;

  const extensionMs = extensionMinutes * MINUTE_MS;
  const waitingMs =
    session.pauseStartedAt === null ? 0 : Math.max(0, now - session.pauseStartedAt);

  return {
    ...session,
    mode: 'running',
    targetEndAt: now + extensionMs,
    pausedRemainingMs: null,
    totalPlannedMs: session.totalPlannedMs + extensionMs,
    accumulatedPausedMs: session.accumulatedPausedMs + waitingMs,
    pauseStartedAt: null,
    extensionCount: session.extensionCount + 1,
    completionSignalPlayed: false,
  };
}

export function createHistoryEntry(
  session: ActiveSession,
  result: ResultKind,
  now = Date.now(),
  memo = session.draftMemo,
): HistoryEntry {
  const currentPauseMs =
    session.pauseStartedAt === null ? 0 : Math.max(0, now - session.pauseStartedAt);
  const accumulatedPausedMs = session.accumulatedPausedMs + currentPauseMs;

  return {
    version: 2,
    id: session.id,
    topic: session.topic,
    mode: session.timerMode,
    startedAt: session.startedAt,
    finishedAt: now,
    initialPlannedMs: session.initialPlannedMs,
    totalPlannedMs: session.totalPlannedMs,
    actualFocusedMs: Math.max(0, now - session.startedAt - accumulatedPausedMs),
    accumulatedPausedMs,
    result,
    extensionCount: session.extensionCount,
    memo: memo.slice(0, 200),
    phases: session.phases.map((phase) => ({ ...phase })),
  };
}

export function addHistoryEntry(
  history: HistoryEntry[],
  entry: HistoryEntry,
): HistoryEntry[] {
  if (history.some((item) => item.id === entry.id)) return history;
  return [entry, ...history].sort((a, b) => b.finishedAt - a.finishedAt).slice(0, 500);
}

export function createId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }
}
