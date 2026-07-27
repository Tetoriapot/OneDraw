export type Theme = 'dark' | 'light' | 'system';
export type SessionMode = 'running' | 'paused' | 'awaiting-result';
export type ResultKind = 'completed' | 'partial';
export type AppView = 'start' | 'focus' | 'history' | 'settings';

export interface Settings {
  version: 1;
  theme: Theme;
  soundEnabled: boolean;
  soundVolume: number;
  defaultDurationMinutes: number;
  tryFullscreenOnStart: boolean;
}

export interface ActiveSession {
  version: 1;
  id: string;
  topic: string;
  mode: SessionMode;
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

export interface HistoryEntry {
  version: 1;
  id: string;
  topic: string;
  startedAt: number;
  finishedAt: number;
  initialPlannedMs: number;
  totalPlannedMs: number;
  actualFocusedMs: number;
  accumulatedPausedMs: number;
  result: ResultKind;
  extensionCount: number;
}
