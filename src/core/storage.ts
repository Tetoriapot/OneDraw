import type { ActiveSession, HistoryEntry, Settings, Theme } from '../types';

export const STORAGE_KEYS = {
  settings: 'onedraw.settings.v1',
  activeSession: 'onedraw.activeSession.v1',
  history: 'onedraw.history.v1',
} as const;

export const DEFAULT_SETTINGS: Settings = {
  version: 1,
  theme: 'dark',
  soundEnabled: true,
  soundVolume: 0.6,
  defaultDurationMinutes: 60,
  tryFullscreenOnStart: false,
};

type ErrorCallback = () => void;

function parseStoredValue(storage: Storage | null, key: string): unknown {
  if (!storage) return null;
  try {
    const value = storage.getItem(key);
    return value === null ? null : JSON.parse(value);
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isTimestamp(value: unknown): value is number {
  return isFiniteNumber(value) && value >= 0;
}

function isNullableTimestamp(value: unknown): value is number | null {
  return value === null || isTimestamp(value);
}

function isTheme(value: unknown): value is Theme {
  return value === 'dark' || value === 'light' || value === 'system';
}

export function isValidSettings(value: unknown): value is Settings {
  if (!isRecord(value)) return false;
  return (
    value.version === 1 &&
    isTheme(value.theme) &&
    typeof value.soundEnabled === 'boolean' &&
    isFiniteNumber(value.soundVolume) &&
    value.soundVolume >= 0 &&
    value.soundVolume <= 1 &&
    Number.isInteger(value.defaultDurationMinutes) &&
    (value.defaultDurationMinutes as number) >= 1 &&
    (value.defaultDurationMinutes as number) <= 180 &&
    typeof value.tryFullscreenOnStart === 'boolean'
  );
}

export function isValidActiveSession(value: unknown): value is ActiveSession {
  if (!isRecord(value)) return false;
  const validMode =
    value.mode === 'running' ||
    value.mode === 'paused' ||
    value.mode === 'awaiting-result';
  const validModeState =
    (value.mode === 'running' &&
      isTimestamp(value.targetEndAt) &&
      value.pausedRemainingMs === null &&
      value.pauseStartedAt === null) ||
    (value.mode === 'paused' &&
      value.targetEndAt === null &&
      isFiniteNumber(value.pausedRemainingMs) &&
      value.pausedRemainingMs >= 0 &&
      isTimestamp(value.pauseStartedAt)) ||
    (value.mode === 'awaiting-result' &&
      value.targetEndAt === null &&
      value.pausedRemainingMs === 0 &&
      isTimestamp(value.pauseStartedAt));

  return (
    value.version === 1 &&
    typeof value.id === 'string' &&
    value.id.length > 0 &&
    typeof value.topic === 'string' &&
    value.topic.length <= 100 &&
    validMode &&
    isTimestamp(value.startedAt) &&
    isNullableTimestamp(value.targetEndAt) &&
    isNullableTimestamp(value.pausedRemainingMs) &&
    isFiniteNumber(value.initialPlannedMs) &&
    value.initialPlannedMs > 0 &&
    isFiniteNumber(value.totalPlannedMs) &&
    value.totalPlannedMs >= value.initialPlannedMs &&
    isFiniteNumber(value.accumulatedPausedMs) &&
    value.accumulatedPausedMs >= 0 &&
    isNullableTimestamp(value.pauseStartedAt) &&
    Number.isInteger(value.extensionCount) &&
    (value.extensionCount as number) >= 0 &&
    typeof value.completionSignalPlayed === 'boolean' &&
    validModeState
  );
}

export function isValidHistoryEntry(value: unknown): value is HistoryEntry {
  if (!isRecord(value)) return false;
  return (
    value.version === 1 &&
    typeof value.id === 'string' &&
    value.id.length > 0 &&
    typeof value.topic === 'string' &&
    value.topic.length <= 100 &&
    isTimestamp(value.startedAt) &&
    isTimestamp(value.finishedAt) &&
    value.finishedAt >= value.startedAt &&
    isFiniteNumber(value.initialPlannedMs) &&
    value.initialPlannedMs > 0 &&
    isFiniteNumber(value.totalPlannedMs) &&
    value.totalPlannedMs >= value.initialPlannedMs &&
    isFiniteNumber(value.actualFocusedMs) &&
    value.actualFocusedMs >= 0 &&
    isFiniteNumber(value.accumulatedPausedMs) &&
    value.accumulatedPausedMs >= 0 &&
    (value.result === 'completed' || value.result === 'partial') &&
    Number.isInteger(value.extensionCount) &&
    (value.extensionCount as number) >= 0
  );
}

export function readSettings(storage: Storage | null): Settings {
  const value = parseStoredValue(storage, STORAGE_KEYS.settings);
  return isValidSettings(value) ? value : { ...DEFAULT_SETTINGS };
}

export function readActiveSession(storage: Storage | null): ActiveSession | null {
  if (!storage) return null;

  try {
    const stored = storage.getItem(STORAGE_KEYS.activeSession);
    if (stored === null) return null;
    const value: unknown = JSON.parse(stored);
    if (isValidActiveSession(value)) return value;
  } catch {
    // 壊れた値は下で当該キーだけ破棄する。
  }

  try {
    storage.removeItem(STORAGE_KEYS.activeSession);
  } catch {
    // 読み込み側では復元を諦め、保存エラー通知はアプリ側へ任せる。
  }
  return null;
}

export function readHistory(storage: Storage | null): HistoryEntry[] {
  const value = parseStoredValue(storage, STORAGE_KEYS.history);
  if (!Array.isArray(value)) return [];

  const unique = new Map<string, HistoryEntry>();
  value.filter(isValidHistoryEntry).forEach((entry) => {
    const existing = unique.get(entry.id);
    if (!existing || existing.finishedAt < entry.finishedAt) unique.set(entry.id, entry);
  });

  return [...unique.values()].sort((a, b) => b.finishedAt - a.finishedAt).slice(0, 20);
}

export function writeStoredValue(
  storage: Storage | null,
  key: string,
  value: unknown,
  onError?: ErrorCallback,
): boolean {
  if (!storage) {
    onError?.();
    return false;
  }
  try {
    storage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    onError?.();
    return false;
  }
}

export function removeStoredValue(
  storage: Storage | null,
  key: string,
  onError?: ErrorCallback,
): boolean {
  if (!storage) {
    onError?.();
    return false;
  }
  try {
    storage.removeItem(key);
    return true;
  } catch {
    onError?.();
    return false;
  }
}
