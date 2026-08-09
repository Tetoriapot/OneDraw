import type { ActiveSession } from '../types';

export const MINUTE_MS = 60_000;

export function getRemainingMs(session: ActiveSession, now = Date.now()): number {
  if (session.mode === 'paused') {
    return Math.min(
      session.totalPlannedMs,
      Math.max(0, session.pausedRemainingMs ?? 0),
    );
  }

  if (session.mode === 'awaiting-result') {
    return 0;
  }

  return Math.min(
    session.totalPlannedMs,
    Math.max(0, (session.targetEndAt ?? now) - now),
  );
}

export function hasExpired(session: ActiveSession, now = Date.now()): boolean {
  return (
    (session.mode === 'running' || session.mode === 'paused') &&
    getRemainingMs(session, now) <= 0
  );
}

export function getProgressPercent(session: ActiveSession, now = Date.now()): number {
  if (session.totalPlannedMs <= 0) return 0;
  const elapsed = session.totalPlannedMs - getRemainingMs(session, now);
  return Math.min(100, Math.max(0, (elapsed / session.totalPlannedMs) * 100));
}

export function formatRemainingTime(milliseconds: number): string {
  const totalSeconds = Math.max(0, Math.ceil(milliseconds / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export function formatCalmRemainingTime(milliseconds: number): string {
  if (!Number.isFinite(milliseconds) || milliseconds <= 0) return '終了';
  if (milliseconds < MINUTE_MS) return '残り1分未満';
  return `残り約${Math.ceil(milliseconds / MINUTE_MS)}分`;
}

export function formatEndTime(timestamp: number | null): string {
  if (timestamp === null || !Number.isFinite(timestamp)) return '一時停止中';

  try {
    const date = new Date(timestamp);
    return `${new Intl.DateTimeFormat('ja-JP', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(date)}終了予定`;
  } catch {
    return '終了予定時刻を計算中';
  }
}
