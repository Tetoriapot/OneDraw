export type Theme = 'dark' | 'light' | 'system';
export type SessionMode = 'running' | 'paused' | 'awaiting-result';
export type ResultKind = 'completed' | 'partial';
export type AppView = 'start' | 'focus' | 'history' | 'settings';
export type TimerMode = 'simple' | 'phased';
export type SoundPreset = 'soft' | 'clear' | 'sparkle';
export const AMBIENT_SOUND_VALUES = [
  'rain',
  'waves',
  'stream',
  'wind',
  'pink-noise',
  'brown-noise',
] as const;
export type AmbientSound = (typeof AMBIENT_SOUND_VALUES)[number];

export interface PhaseDraft {
  id: string;
  name: string;
  durationMinutes: number;
}

export interface TimerRecipePhase {
  name: string;
  durationMinutes: number;
}

export interface SimpleTimerRecipe {
  mode: 'simple';
  durationMinutes: number;
}

export interface PhasedTimerRecipe {
  mode: 'phased';
  phases: TimerRecipePhase[];
}

export type TimerRecipe = SimpleTimerRecipe | PhasedTimerRecipe;

export interface FavoritePhaseRecipe {
  id: string;
  phases: TimerRecipePhase[];
}

export interface QuickStartState {
  version: 1;
  lastUsed: TimerRecipe | null;
  favoritePhases: FavoritePhaseRecipe[];
}

export interface SessionPhase {
  id: string;
  name: string;
  plannedMs: number;
  actualFocusedMs: number;
  startedAt: number | null;
  completedAt: number | null;
}

export interface Settings {
  version: 2;
  theme: Theme;
  soundEnabled: boolean;
  phaseSoundEnabled: boolean;
  soundVolume: number;
  soundPreset: SoundPreset;
  ambientEnabled: boolean;
  ambientSound: AmbientSound;
  ambientVolume: number;
  defaultDurationMinutes: number;
  defaultTimerMode: TimerMode;
  tryFullscreenOnStart: boolean;
  vibrationEnabled: boolean;
  tabTimerEnabled: boolean;
  visualNotificationEnabled: boolean;
  highVisibilityEnabled: boolean;
  lowPressureEnabled: boolean;
  quickStart: QuickStartState;
}

export interface ActiveSession {
  version: 2;
  id: string;
  topic: string;
  mode: SessionMode;
  timerMode: TimerMode;
  startedAt: number;
  targetEndAt: number | null;
  pausedRemainingMs: number | null;
  initialPlannedMs: number;
  totalPlannedMs: number;
  accumulatedPausedMs: number;
  pauseStartedAt: number | null;
  extensionCount: number;
  completionSignalPlayed: boolean;
  phases: SessionPhase[];
  currentPhaseIndex: number | null;
  phaseTargetEndAt: number | null;
  phasePausedRemainingMs: number | null;
  phaseStartedAt: number | null;
  draftMemo: string;
}

export interface HistoryEntry {
  version: 2;
  id: string;
  topic: string;
  mode: TimerMode;
  startedAt: number;
  finishedAt: number;
  initialPlannedMs: number;
  totalPlannedMs: number;
  actualFocusedMs: number;
  accumulatedPausedMs: number;
  result: ResultKind;
  extensionCount: number;
  memo: string;
  phases: SessionPhase[];
}

export interface LegacySettingsV1 {
  version: 1;
  theme: Theme;
  soundEnabled: boolean;
  soundVolume: number;
  defaultDurationMinutes: number;
  tryFullscreenOnStart: boolean;
}

export interface LegacyActiveSessionV1 {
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

export interface LegacyHistoryEntryV1 {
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
