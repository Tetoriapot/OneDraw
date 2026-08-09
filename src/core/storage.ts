import {
  AMBIENT_SOUND_VALUES,
  type AmbientSound,
  type ActiveSession,
  type HistoryEntry,
  type LegacyActiveSessionV1,
  type LegacyHistoryEntryV1,
  type LegacySettingsV1,
  type SessionPhase,
  type Settings,
  type SoundPreset,
  type Theme,
  type TimerMode,
} from '../types';
import {
  createDefaultQuickStartState,
  normalizeQuickStartState,
} from './quick-start';

export const LEGACY_STORAGE_KEYS = {
  settings: 'onedraw.settings.v1',
  activeSession: 'onedraw.activeSession.v1',
  history: 'onedraw.history.v1',
} as const;

export const STORAGE_KEYS = {
  schemaVersion: 'onedraw.schemaVersion',
  settings: 'onedraw.settings.v2',
  activeSession: 'onedraw.activeSession.v2',
  history: 'onedraw.history.v2',
  topicGenerator: 'onedraw.topicGenerator.v1',
  migrationState: 'onedraw.migrationState.v2',
} as const;

export const HISTORY_LIMIT = 500;

export const DEFAULT_SETTINGS: Settings = {
  version: 2,
  theme: 'dark',
  soundEnabled: true,
  phaseSoundEnabled: true,
  soundVolume: 0.6,
  soundPreset: 'soft',
  ambientEnabled: false,
  ambientSound: 'rain',
  ambientVolume: 0.3,
  defaultDurationMinutes: 60,
  defaultTimerMode: 'simple',
  tryFullscreenOnStart: false,
  vibrationEnabled: false,
  tabTimerEnabled: false,
  visualNotificationEnabled: false,
  highVisibilityEnabled: false,
  lowPressureEnabled: false,
  quickStart: createDefaultQuickStartState(),
};

function createDefaultSettings(): Settings {
  return {
    ...DEFAULT_SETTINGS,
    quickStart: createDefaultQuickStartState(),
  };
}

type ErrorCallback = () => void;

export interface StorageWrite {
  key: string;
  value: unknown;
}

export interface MigrationResult {
  attempted: boolean;
  succeeded: boolean;
  migratedHistoryCount: number;
  migratedActiveSession: boolean;
}

function readRaw(storage: Storage | null, key: string): string | null {
  if (!storage) return null;
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

function parseRaw(raw: string | null): unknown {
  if (raw === null) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function parseStoredValue(storage: Storage | null, key: string): unknown {
  return parseRaw(readRaw(storage, key));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isTimestamp(value: unknown): value is number {
  return (
    isFiniteNumber(value) &&
    value >= 0 &&
    value <= 8_640_000_000_000_000
  );
}

function isNullableTimestamp(value: unknown): value is number | null {
  return value === null || isTimestamp(value);
}

function isTheme(value: unknown): value is Theme {
  return value === 'dark' || value === 'light' || value === 'system';
}

function isTimerMode(value: unknown): value is TimerMode {
  return value === 'simple' || value === 'phased';
}

function isSoundPreset(value: unknown): value is SoundPreset {
  return value === 'soft' || value === 'clear' || value === 'sparkle';
}

function isAmbientSound(value: unknown): value is AmbientSound {
  return (
    typeof value === 'string' &&
    AMBIENT_SOUND_VALUES.includes(value as AmbientSound)
  );
}

function isSessionMode(value: unknown): value is ActiveSession['mode'] {
  return (
    value === 'running' ||
    value === 'paused' ||
    value === 'awaiting-result'
  );
}

function isValidLegacySettings(value: unknown): value is LegacySettingsV1 {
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

type SettingsV2Base = Pick<
  Settings,
  | 'version'
  | 'theme'
  | 'soundEnabled'
  | 'phaseSoundEnabled'
  | 'soundVolume'
  | 'defaultDurationMinutes'
  | 'defaultTimerMode'
  | 'tryFullscreenOnStart'
>;

function isValidSettingsV2Base(value: unknown): value is SettingsV2Base {
  if (!isRecord(value)) return false;
  return (
    value.version === 2 &&
    isTheme(value.theme) &&
    typeof value.soundEnabled === 'boolean' &&
    typeof value.phaseSoundEnabled === 'boolean' &&
    isFiniteNumber(value.soundVolume) &&
    value.soundVolume >= 0 &&
    value.soundVolume <= 1 &&
    Number.isInteger(value.defaultDurationMinutes) &&
    (value.defaultDurationMinutes as number) >= 1 &&
    (value.defaultDurationMinutes as number) <= 180 &&
    isTimerMode(value.defaultTimerMode) &&
    typeof value.tryFullscreenOnStart === 'boolean'
  );
}

export function isValidSettings(value: unknown): value is Settings {
  if (!isValidSettingsV2Base(value) || !isRecord(value)) return false;
  const record = value as SettingsV2Base & Record<string, unknown>;
  return (
    isSoundPreset(record.soundPreset) &&
    typeof record.ambientEnabled === 'boolean' &&
    isAmbientSound(record.ambientSound) &&
    isFiniteNumber(record.ambientVolume) &&
    record.ambientVolume >= 0 &&
    record.ambientVolume <= 1 &&
    typeof record.vibrationEnabled === 'boolean' &&
    typeof record.tabTimerEnabled === 'boolean' &&
    typeof record.visualNotificationEnabled === 'boolean' &&
    typeof record.highVisibilityEnabled === 'boolean' &&
    typeof record.lowPressureEnabled === 'boolean' &&
    normalizeQuickStartState(record.quickStart) !== null
  );
}

type AudioSettings = Pick<
  Settings,
  'soundPreset' | 'ambientEnabled' | 'ambientSound' | 'ambientVolume'
>;

const AUDIO_SETTING_KEYS = [
  'soundPreset',
  'ambientEnabled',
  'ambientSound',
  'ambientVolume',
] as const;

function normalizeAudioSettings(
  record: Record<string, unknown>,
): AudioSettings | null {
  if (AUDIO_SETTING_KEYS.every((key) => !(key in record))) {
    return {
      soundPreset: DEFAULT_SETTINGS.soundPreset,
      ambientEnabled: DEFAULT_SETTINGS.ambientEnabled,
      ambientSound: DEFAULT_SETTINGS.ambientSound,
      ambientVolume: DEFAULT_SETTINGS.ambientVolume,
    };
  }
  if (
    !isSoundPreset(record.soundPreset) ||
    typeof record.ambientEnabled !== 'boolean' ||
    !isAmbientSound(record.ambientSound) ||
    !isFiniteNumber(record.ambientVolume) ||
    record.ambientVolume < 0 ||
    record.ambientVolume > 1
  ) {
    return null;
  }
  return {
    soundPreset: record.soundPreset,
    ambientEnabled: record.ambientEnabled,
    ambientSound: record.ambientSound,
    ambientVolume: record.ambientVolume,
  };
}

function normalizeExtendedSettings(
  base: SettingsV2Base,
  record: Record<string, unknown>,
  audio: AudioSettings,
): Settings {
  return {
    ...base,
    ...audio,
    vibrationEnabled:
      typeof record.vibrationEnabled === 'boolean'
        ? record.vibrationEnabled
        : false,
    tabTimerEnabled:
      typeof record.tabTimerEnabled === 'boolean'
        ? record.tabTimerEnabled
        : false,
    visualNotificationEnabled:
      typeof record.visualNotificationEnabled === 'boolean'
        ? record.visualNotificationEnabled
        : false,
    highVisibilityEnabled:
      typeof record.highVisibilityEnabled === 'boolean'
        ? record.highVisibilityEnabled
        : false,
    lowPressureEnabled:
      typeof record.lowPressureEnabled === 'boolean'
        ? record.lowPressureEnabled
        : false,
    quickStart:
      normalizeQuickStartState(record.quickStart) ??
      createDefaultQuickStartState(),
  };
}

export function normalizeSettings(value: unknown): Settings | null {
  if (isValidSettingsV2Base(value) && isRecord(value)) {
    const audio = normalizeAudioSettings(value);
    return audio ? normalizeExtendedSettings(value, value, audio) : null;
  }
  if (!isValidLegacySettings(value)) return null;
  const base: SettingsV2Base = {
    version: 2,
    theme: value.theme,
    soundEnabled: value.soundEnabled,
    phaseSoundEnabled: true,
    soundVolume: value.soundVolume,
    defaultDurationMinutes: value.defaultDurationMinutes,
    defaultTimerMode: 'simple',
    tryFullscreenOnStart: value.tryFullscreenOnStart,
  };
  return {
    ...normalizeExtendedSettings(base, { ...value }, {
      soundPreset: DEFAULT_SETTINGS.soundPreset,
      ambientEnabled: DEFAULT_SETTINGS.ambientEnabled,
      ambientSound: DEFAULT_SETTINGS.ambientSound,
      ambientVolume: DEFAULT_SETTINGS.ambientVolume,
    }),
  };
}

function isValidPhase(value: unknown): value is SessionPhase {
  if (!isRecord(value)) return false;
  return (
    typeof value.id === 'string' &&
    value.id.length > 0 &&
    value.id.length <= 100 &&
    typeof value.name === 'string' &&
    value.name.trim().length > 0 &&
    value.name.trim().length <= 20 &&
    isFiniteNumber(value.plannedMs) &&
    value.plannedMs >= 0 &&
    value.plannedMs <= 86_400_000 &&
    isFiniteNumber(value.actualFocusedMs) &&
    value.actualFocusedMs >= 0 &&
    value.actualFocusedMs <= 604_800_000 &&
    isNullableTimestamp(value.startedAt) &&
    isNullableTimestamp(value.completedAt)
  );
}

function hasValidBaseSessionFields(value: Record<string, unknown>): boolean {
  return (
    typeof value.id === 'string' &&
    value.id.length > 0 &&
    typeof value.topic === 'string' &&
    value.topic.length <= 100 &&
    isSessionMode(value.mode) &&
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
    typeof value.completionSignalPlayed === 'boolean'
  );
}

function hasValidSessionTiming(value: Record<string, unknown>): boolean {
  return (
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
      isTimestamp(value.pauseStartedAt))
  );
}

function isValidLegacyActiveSession(
  value: unknown,
): value is LegacyActiveSessionV1 {
  return (
    isRecord(value) &&
    value.version === 1 &&
    hasValidBaseSessionFields(value) &&
    hasValidSessionTiming(value)
  );
}

export function isValidActiveSession(value: unknown): value is ActiveSession {
  if (
    !isRecord(value) ||
    value.version !== 2 ||
    !hasValidBaseSessionFields(value) ||
    !hasValidSessionTiming(value) ||
    !isTimerMode(value.timerMode) ||
    !Array.isArray(value.phases) ||
    !value.phases.every(isValidPhase) ||
    !isNullableTimestamp(value.phaseTargetEndAt) ||
    !isNullableTimestamp(value.phasePausedRemainingMs) ||
    !isNullableTimestamp(value.phaseStartedAt) ||
    typeof value.draftMemo !== 'string' ||
    value.draftMemo.length > 200
  ) {
    return false;
  }

  if (value.timerMode === 'simple') {
    return (
      value.phases.length === 0 &&
      value.currentPhaseIndex === null &&
      value.phaseTargetEndAt === null &&
      value.phasePausedRemainingMs === null &&
      value.phaseStartedAt === null
    );
  }

  if (
    value.phases.length < 2 ||
    value.phases.length > 12 ||
    !Number.isInteger(value.currentPhaseIndex) ||
    (value.currentPhaseIndex as number) < 0 ||
    (value.currentPhaseIndex as number) >= value.phases.length
  ) {
    return false;
  }

  return (
    (value.mode === 'running' &&
      isTimestamp(value.phaseTargetEndAt) &&
      value.phasePausedRemainingMs === null &&
      isTimestamp(value.phaseStartedAt)) ||
    (value.mode === 'paused' &&
      value.phaseTargetEndAt === null &&
      isFiniteNumber(value.phasePausedRemainingMs) &&
      value.phasePausedRemainingMs >= 0 &&
      value.phaseStartedAt === null) ||
    (value.mode === 'awaiting-result' &&
      value.phaseTargetEndAt === null &&
      value.phasePausedRemainingMs === 0 &&
      value.phaseStartedAt === null)
  );
}

export function normalizeActiveSession(
  value: unknown,
): ActiveSession | null {
  if (isValidActiveSession(value)) return value;
  if (!isValidLegacyActiveSession(value)) return null;
  return {
    ...value,
    version: 2,
    timerMode: 'simple',
    phases: [],
    currentPhaseIndex: null,
    phaseTargetEndAt: null,
    phasePausedRemainingMs: null,
    phaseStartedAt: null,
    draftMemo: '',
  };
}

function isValidLegacyHistoryEntry(
  value: unknown,
): value is LegacyHistoryEntryV1 {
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

export function isValidHistoryEntry(value: unknown): value is HistoryEntry {
  if (!isRecord(value)) return false;
  return (
    value.version === 2 &&
    typeof value.id === 'string' &&
    value.id.length > 0 &&
    typeof value.topic === 'string' &&
    value.topic.length <= 100 &&
    isTimerMode(value.mode) &&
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
    (value.extensionCount as number) >= 0 &&
    typeof value.memo === 'string' &&
    value.memo.length <= 200 &&
    Array.isArray(value.phases) &&
    value.phases.length <= 12 &&
    value.phases.every(isValidPhase)
  );
}

export function normalizeHistoryEntry(
  value: unknown,
): HistoryEntry | null {
  if (isValidHistoryEntry(value)) return value;
  if (!isValidLegacyHistoryEntry(value)) return null;
  return {
    ...value,
    version: 2,
    mode: 'simple',
    memo: '',
    phases: [],
  };
}

export function normalizeHistory(value: unknown): HistoryEntry[] {
  if (!Array.isArray(value)) return [];
  const unique = new Map<string, HistoryEntry>();
  value.forEach((candidate) => {
    const entry = normalizeHistoryEntry(candidate);
    if (!entry) return;
    const existing = unique.get(entry.id);
    if (!existing || existing.finishedAt < entry.finishedAt) {
      unique.set(entry.id, entry);
    }
  });
  return [...unique.values()]
    .sort((a, b) => b.finishedAt - a.finishedAt)
    .slice(0, HISTORY_LIMIT);
}

export function migrateStorage(storage: Storage | null): MigrationResult {
  const failed: MigrationResult = {
    attempted: false,
    succeeded: false,
    migratedHistoryCount: 0,
    migratedActiveSession: false,
  };
  if (!storage) return failed;

  const currentSettingsRaw = parseStoredValue(
    storage,
    STORAGE_KEYS.settings,
  );
  const currentSettings = normalizeSettings(currentSettingsRaw);
  const currentSettingsNeedsWrite =
    currentSettings !== null && !isValidSettings(currentSettingsRaw);
  const currentHistoryRaw = parseStoredValue(storage, STORAGE_KEYS.history);
  const currentHistory = Array.isArray(currentHistoryRaw)
    ? normalizeHistory(currentHistoryRaw)
    : null;
  const currentActiveRaw = parseStoredValue(storage, STORAGE_KEYS.activeSession);
  const currentActive =
    currentActiveRaw === null ? null : normalizeActiveSession(currentActiveRaw);
  const schemaVersion = parseStoredValue(storage, STORAGE_KEYS.schemaVersion);
  const migrationState = parseStoredValue(
    storage,
    STORAGE_KEYS.migrationState,
  );
  const hasCompletedMarker =
    isRecord(migrationState) &&
    migrationState.schemaVersion === 2 &&
    migrationState.completed === true &&
    typeof migrationState.completedAt === 'string' &&
    !Number.isNaN(Date.parse(migrationState.completedAt));

  if (isFiniteNumber(schemaVersion) && schemaVersion > 2) {
    return {
      attempted: false,
      succeeded: true,
      migratedHistoryCount: currentHistory?.length ?? 0,
      migratedActiveSession: currentActive !== null,
    };
  }

  if (currentSettings !== null && currentHistory !== null) {
    const markerWrites: StorageWrite[] = [];
    if (currentSettingsNeedsWrite) {
      markerWrites.push({
        key: STORAGE_KEYS.settings,
        value: currentSettings,
      });
    }
    if (schemaVersion !== 2) {
      markerWrites.push({ key: STORAGE_KEYS.schemaVersion, value: 2 });
    }
    if (!hasCompletedMarker) {
      markerWrites.push({
        key: STORAGE_KEYS.migrationState,
        value: {
          schemaVersion: 2,
          completed: true,
          completedAt: new Date().toISOString(),
        },
      });
    }
    const succeeded =
      markerWrites.length === 0 ||
      writeStorageTransaction(storage, markerWrites);
    return {
      attempted: markerWrites.length > 0,
      succeeded,
      migratedHistoryCount: succeeded ? currentHistory.length : 0,
      migratedActiveSession: succeeded && currentActive !== null,
    };
  }

  const settings =
    currentSettings ??
    normalizeSettings(parseStoredValue(storage, LEGACY_STORAGE_KEYS.settings)) ??
    createDefaultSettings();
  const history =
    currentHistory ??
    normalizeHistory(parseStoredValue(storage, LEGACY_STORAGE_KEYS.history));
  const activeSession =
    currentActive ??
    normalizeActiveSession(
      parseStoredValue(storage, LEGACY_STORAGE_KEYS.activeSession),
    );

  const writes: StorageWrite[] = [
    { key: STORAGE_KEYS.settings, value: settings },
    { key: STORAGE_KEYS.history, value: history },
    { key: STORAGE_KEYS.schemaVersion, value: 2 },
    {
      key: STORAGE_KEYS.migrationState,
      value: {
        schemaVersion: 2,
        completed: true,
        completedAt: new Date().toISOString(),
      },
    },
  ];
  if (activeSession) {
    writes.splice(2, 0, {
      key: STORAGE_KEYS.activeSession,
      value: activeSession,
    });
  }

  const succeeded = writeStorageTransaction(storage, writes);
  return {
    attempted: true,
    succeeded,
    migratedHistoryCount: succeeded ? history.length : 0,
    migratedActiveSession: succeeded && activeSession !== null,
  };
}

export function readSettings(storage: Storage | null): Settings {
  const current = normalizeSettings(
    parseStoredValue(storage, STORAGE_KEYS.settings),
  );
  if (current) return current;
  return (
    normalizeSettings(
      parseStoredValue(storage, LEGACY_STORAGE_KEYS.settings),
    ) ?? createDefaultSettings()
  );
}

export function readActiveSession(
  storage: Storage | null,
): ActiveSession | null {
  if (!storage) return null;
  const currentRaw = readRaw(storage, STORAGE_KEYS.activeSession);
  if (currentRaw !== null) {
    const current = normalizeActiveSession(parseRaw(currentRaw));
    if (current) return current;

    const parsed = parseRaw(currentRaw);
    const isUnknownFuture =
      isRecord(parsed) &&
      isFiniteNumber(parsed.version) &&
      parsed.version > 2;
    if (!isUnknownFuture) {
      try {
        storage.removeItem(STORAGE_KEYS.activeSession);
      } catch {
        // 復元不能な現行セッションだけを安全に無視する。
      }
    }
  }

  const schemaVersion = parseStoredValue(
    storage,
    STORAGE_KEYS.schemaVersion,
  );
  if (isFiniteNumber(schemaVersion) && schemaVersion >= 2) {
    return null;
  }

  return normalizeActiveSession(
    parseStoredValue(storage, LEGACY_STORAGE_KEYS.activeSession),
  );
}

export function readHistory(storage: Storage | null): HistoryEntry[] {
  const currentRaw = parseStoredValue(storage, STORAGE_KEYS.history);
  if (Array.isArray(currentRaw)) return normalizeHistory(currentRaw);
  return normalizeHistory(
    parseStoredValue(storage, LEGACY_STORAGE_KEYS.history),
  );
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
    const serialized = JSON.stringify(value);
    storage.setItem(key, serialized);
    return true;
  } catch {
    onError?.();
    return false;
  }
}

export function writeStorageTransaction(
  storage: Storage | null,
  writes: readonly StorageWrite[],
  onError?: ErrorCallback,
): boolean {
  if (!storage) {
    onError?.();
    return false;
  }

  let serialized: Array<{ key: string; value: string }>;
  try {
    const keys = new Set<string>();
    serialized = writes.map(({ key, value }) => {
      if (keys.has(key)) throw new Error('duplicate transaction key');
      keys.add(key);
      return { key, value: JSON.stringify(value) };
    });
  } catch {
    onError?.();
    return false;
  }

  const transactionId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const staged = serialized.map((entry, index) => ({
    key: `onedraw.tmp.${transactionId}.${index}`,
    value: entry.value,
  }));
  const snapshots = new Map<string, string | null>();

  try {
    staged.forEach((entry) => storage.setItem(entry.key, entry.value));
    staged.forEach((entry) => {
      if (storage.getItem(entry.key) !== entry.value) {
        throw new Error('staged value could not be verified');
      }
    });
    serialized.forEach((entry) => {
      snapshots.set(entry.key, storage.getItem(entry.key));
    });
    serialized.forEach((entry) => storage.setItem(entry.key, entry.value));
    serialized.forEach((entry) => {
      if (storage.getItem(entry.key) !== entry.value) {
        throw new Error('committed value could not be verified');
      }
    });
    return true;
  } catch {
    snapshots.forEach((value, key) => {
      try {
        if (value === null) storage.removeItem(key);
        else storage.setItem(key, value);
      } catch {
        // 保存領域そのものが利用不能な場合も、例外を外へ漏らさない。
      }
    });
    onError?.();
    return false;
  } finally {
    staged.forEach((entry) => {
      try {
        storage.removeItem(entry.key);
      } catch {
        // 一時キーの掃除失敗は本体状態を変更しない。
      }
    });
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

export function clearAllOneDrawData(
  storage: Storage | null,
  onError?: ErrorCallback,
): boolean {
  if (!storage) {
    onError?.();
    return false;
  }
  try {
    const keys = [
      ...Object.values(STORAGE_KEYS),
      ...Object.values(LEGACY_STORAGE_KEYS),
    ];
    keys.forEach((key) => storage.removeItem(key));
    const temporaryKeys: string[] = [];
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      if (key?.startsWith('onedraw.tmp.')) temporaryKeys.push(key);
    }
    temporaryKeys.forEach((key) => storage.removeItem(key));
    return true;
  } catch {
    onError?.();
    return false;
  }
}
