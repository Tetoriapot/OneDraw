import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS,
  isValidSettings,
  LEGACY_STORAGE_KEYS,
  migrateStorage,
  readActiveSession,
  readHistory,
  readSettings,
  STORAGE_KEYS,
  writeStorageTransaction,
  writeStoredValue,
} from './storage';
import { createSession } from './session';

class MemoryStorage implements Storage {
  private readonly values = new Map<string, string>();

  get length(): number {
    return this.values.size;
  }

  clear(): void {
    this.values.clear();
  }

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  key(index: number): string | null {
    return [...this.values.keys()][index] ?? null;
  }

  removeItem(key: string): void {
    this.values.delete(key);
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }
}

const EXTENDED_SETTING_KEYS = [
  'vibrationEnabled',
  'tabTimerEnabled',
  'visualNotificationEnabled',
  'highVisibilityEnabled',
  'lowPressureEnabled',
  'quickStart',
] as const;

function extendedSettingDefaults(): Record<string, unknown> {
  return {
    vibrationEnabled: false,
    tabTimerEnabled: false,
    visualNotificationEnabled: false,
    highVisibilityEnabled: false,
    lowPressureEnabled: false,
    quickStart: { version: 1, lastUsed: null, favoritePhases: [] },
  };
}

function settingsBeforePreferenceExtension(): Record<string, unknown> {
  const settings: Record<string, unknown> = { ...DEFAULT_SETTINGS };
  EXTENDED_SETTING_KEYS.forEach((key) => delete settings[key]);
  return settings;
}

function settingsBeforeAudioExtension(): Record<string, unknown> {
  const settings = settingsBeforePreferenceExtension();
  delete settings.soundPreset;
  delete settings.ambientEnabled;
  delete settings.ambientSound;
  delete settings.ambientVolume;
  return settings;
}

describe('LocalStorage復元', () => {
  it('実行中のセッションを復元する', () => {
    const storage = new MemoryStorage();
    const session = createSession('クロッキー', 30, 1_000, 'restore-id');
    storage.setItem(STORAGE_KEYS.activeSession, JSON.stringify(session));
    expect(readActiveSession(storage)).toEqual(session);
  });

  it('一時停止中のセッションを復元する', () => {
    const storage = new MemoryStorage();
    const paused = {
      ...createSession('', 30, 1_000, 'paused-id'),
      mode: 'paused' as const,
      targetEndAt: null,
      pausedRemainingMs: 42_000,
      pauseStartedAt: 2_000,
    };
    storage.setItem(STORAGE_KEYS.activeSession, JSON.stringify(paused));
    expect(readActiveSession(storage)?.mode).toBe('paused');
    expect(readActiveSession(storage)?.pausedRemainingMs).toBe(42_000);
  });

  it('壊れたactiveSessionを安全に破棄する', () => {
    const storage = new MemoryStorage();
    storage.setItem(STORAGE_KEYS.activeSession, '{broken');
    expect(readActiveSession(storage)).toBeNull();
    expect(storage.getItem(STORAGE_KEYS.activeSession)).toBeNull();
  });

  it('状態と時間フィールドが矛盾するactiveSessionを破棄する', () => {
    const storage = new MemoryStorage();
    const inconsistent = {
      ...createSession('', 30, 1_000, 'invalid-paused-id'),
      mode: 'paused',
      targetEndAt: null,
      pausedRemainingMs: 42_000,
      pauseStartedAt: null,
    };
    storage.setItem(
      STORAGE_KEYS.activeSession,
      JSON.stringify(inconsistent),
    );
    expect(readActiveSession(storage)).toBeNull();
    expect(storage.getItem(STORAGE_KEYS.activeSession)).toBeNull();
  });

  it('不正な設定値を既定値へ戻す', () => {
    const storage = new MemoryStorage();
    storage.setItem(
      STORAGE_KEYS.settings,
      JSON.stringify({ ...DEFAULT_SETTINGS, soundVolume: 99 }),
    );
    expect(readSettings(storage)).toEqual(DEFAULT_SETTINGS);
  });

  it('既定quickStartを読出しごとに独立した状態で返す', () => {
    const first = readSettings(null);
    first.quickStart.favoritePhases.push({
      id: 'mutated',
      phases: [
        { name: 'ラフ', durationMinutes: 10 },
        { name: '線画', durationMinutes: 10 },
      ],
    });

    expect(readSettings(null).quickStart).toEqual({
      version: 1,
      lastUsed: null,
      favoritePhases: [],
    });
  });

  it('音声拡張前のV2設定を保ち、新しい項目だけ補完する', () => {
    const storage = new MemoryStorage();
    const previous = {
      ...settingsBeforeAudioExtension(),
      theme: 'light',
      soundEnabled: false,
      phaseSoundEnabled: false,
      soundVolume: 0.4,
      defaultDurationMinutes: 90,
      defaultTimerMode: 'phased',
      tryFullscreenOnStart: true,
    };
    storage.setItem(STORAGE_KEYS.settings, JSON.stringify(previous));

    expect(readSettings(storage)).toEqual({
      ...previous,
      soundPreset: 'soft',
      ambientEnabled: false,
      ambientSound: 'rain',
      ambientVolume: 0.3,
      ...extendedSettingDefaults(),
    });
  });

  it('現行V2設定の新6項目だけを既定値で補完する', () => {
    const storage = new MemoryStorage();
    const previous = {
      ...settingsBeforePreferenceExtension(),
      theme: 'light',
      soundEnabled: false,
      phaseSoundEnabled: false,
      soundVolume: 0.4,
      soundPreset: 'clear',
      ambientEnabled: true,
      ambientSound: 'waves',
      ambientVolume: 0.5,
      defaultDurationMinutes: 90,
      defaultTimerMode: 'phased',
      tryFullscreenOnStart: true,
    };
    storage.setItem(STORAGE_KEYS.settings, JSON.stringify(previous));

    expect(isValidSettings(previous)).toBe(false);
    expect(readSettings(storage)).toEqual({
      ...previous,
      ...extendedSettingDefaults(),
    });
  });

  it.each([
    [false, false],
    [false, true],
    [true, false],
    [true, true],
  ])(
    '高視認性%s・プレッシャー軽減%sの組合せを保持する',
    (highVisibilityEnabled, lowPressureEnabled) => {
      const storage = new MemoryStorage();
      const settings = {
        ...DEFAULT_SETTINGS,
        vibrationEnabled: true,
        tabTimerEnabled: true,
        visualNotificationEnabled: true,
        highVisibilityEnabled,
        lowPressureEnabled,
        quickStart: {
          version: 1 as const,
          lastUsed: { mode: 'simple' as const, durationMinutes: 25 },
          favoritePhases: [],
        },
      };
      storage.setItem(STORAGE_KEYS.settings, JSON.stringify(settings));

      expect(isValidSettings(settings)).toBe(true);
      expect(readSettings(storage)).toEqual(settings);
    },
  );

  it('壊れたquickStartだけを既定状態へ戻す', () => {
    const storage = new MemoryStorage();
    const broken = {
      ...DEFAULT_SETTINGS,
      theme: 'light',
      vibrationEnabled: true,
      lowPressureEnabled: true,
      quickStart: {
        version: 1,
        lastUsed: { mode: 'simple', durationMinutes: 999 },
        favoritePhases: [],
      },
    };
    storage.setItem(STORAGE_KEYS.settings, JSON.stringify(broken));

    expect(isValidSettings(broken)).toBe(false);
    expect(readSettings(storage)).toEqual({
      ...broken,
      quickStart: { version: 1, lastUsed: null, favoritePhases: [] },
    });
  });

  it.each([
    'vibrationEnabled',
    'tabTimerEnabled',
    'visualNotificationEnabled',
    'highVisibilityEnabled',
    'lowPressureEnabled',
  ] as const)('不正な%sだけをfalseへ戻す', (key) => {
    const storage = new MemoryStorage();
    const settings = {
      ...DEFAULT_SETTINGS,
      vibrationEnabled: true,
      tabTimerEnabled: true,
      visualNotificationEnabled: true,
      highVisibilityEnabled: true,
      lowPressureEnabled: true,
      [key]: 'invalid',
    };
    storage.setItem(STORAGE_KEYS.settings, JSON.stringify(settings));

    const restored = readSettings(storage);
    expect(restored[key]).toBe(false);
    EXTENDED_SETTING_KEYS.filter(
      (candidate) => candidate !== key && candidate !== 'quickStart',
    ).forEach((candidate) => expect(restored[candidate]).toBe(true));
    expect(restored.quickStart).toEqual(DEFAULT_SETTINGS.quickStart);
  });

  it('不正な効果音・環境音設定を既定値へ戻す', () => {
    const storage = new MemoryStorage();
    storage.setItem(
      STORAGE_KEYS.settings,
      JSON.stringify({
        ...DEFAULT_SETTINGS,
        soundPreset: 'unknown',
        ambientVolume: 2,
      }),
    );
    expect(readSettings(storage)).toEqual(DEFAULT_SETTINGS);
  });

  it.each(['wind', 'pink-noise', 'brown-noise'] as const)(
    '追加した環境音 %s を保存設定から復元する',
    (ambientSound) => {
      const storage = new MemoryStorage();
      const settings = {
        ...DEFAULT_SETTINGS,
        ambientEnabled: true,
        ambientSound,
        ambientVolume: 0.5,
      };
      storage.setItem(STORAGE_KEYS.settings, JSON.stringify(settings));

      expect(readSettings(storage)).toEqual(settings);
    },
  );

  it('壊れた履歴から有効な項目だけを読み込む', () => {
    const storage = new MemoryStorage();
    const validEntry = {
      version: 1,
      id: 'valid',
      topic: '',
      startedAt: 1_000,
      finishedAt: 61_000,
      initialPlannedMs: 60_000,
      totalPlannedMs: 60_000,
      actualFocusedMs: 60_000,
      accumulatedPausedMs: 0,
      result: 'completed',
      extensionCount: 0,
    };
    storage.setItem(
      STORAGE_KEYS.history,
      JSON.stringify([validEntry, { id: 'invalid' }, validEntry]),
    );
    expect(readHistory(storage)).toHaveLength(1);
    expect(readHistory(storage)[0]?.id).toBe('valid');
  });

  it('保存失敗を例外にせず通知する', () => {
    let notified = false;
    const failingStorage = {
      setItem: () => {
        throw new Error('quota');
      },
    } as unknown as Storage;
    expect(
      writeStoredValue(failingStorage, 'key', { value: true }, () => {
        notified = true;
      }),
    ).toBe(false);
    expect(notified).toBe(true);
  });
});

describe('V1からV2への非破壊移行', () => {
  it('旧設定・履歴・進行中セッションを通常タイマーとして移行する', () => {
    const storage = new MemoryStorage();
    const legacySettings = {
      version: 1,
      theme: 'light',
      soundEnabled: false,
      soundVolume: 0.4,
      defaultDurationMinutes: 30,
      tryFullscreenOnStart: true,
    };
    const legacySession = {
      version: 1,
      id: 'legacy-session',
      topic: '旧セッション',
      mode: 'running',
      startedAt: 1_000,
      targetEndAt: 61_000,
      pausedRemainingMs: null,
      initialPlannedMs: 60_000,
      totalPlannedMs: 60_000,
      accumulatedPausedMs: 0,
      pauseStartedAt: null,
      extensionCount: 0,
      completionSignalPlayed: false,
    };
    const legacyHistory = [
      {
        version: 1,
        id: 'legacy-history',
        topic: '旧履歴',
        startedAt: 1_000,
        finishedAt: 61_000,
        initialPlannedMs: 60_000,
        totalPlannedMs: 60_000,
        actualFocusedMs: 60_000,
        accumulatedPausedMs: 0,
        result: 'completed',
        extensionCount: 0,
      },
    ];
    storage.setItem(
      LEGACY_STORAGE_KEYS.settings,
      JSON.stringify(legacySettings),
    );
    storage.setItem(
      LEGACY_STORAGE_KEYS.activeSession,
      JSON.stringify(legacySession),
    );
    storage.setItem(
      LEGACY_STORAGE_KEYS.history,
      JSON.stringify(legacyHistory),
    );

    const result = migrateStorage(storage);
    expect(result).toMatchObject({
      attempted: true,
      succeeded: true,
      migratedHistoryCount: 1,
      migratedActiveSession: true,
    });
    expect(readSettings(storage)).toMatchObject({
      version: 2,
      theme: 'light',
      phaseSoundEnabled: true,
      defaultTimerMode: 'simple',
      soundPreset: 'soft',
      ambientEnabled: false,
      ambientSound: 'rain',
      ambientVolume: 0.3,
      ...extendedSettingDefaults(),
    });
    expect(readActiveSession(storage)).toMatchObject({
      version: 2,
      id: 'legacy-session',
      timerMode: 'simple',
    });
    expect(readHistory(storage)[0]).toMatchObject({
      version: 2,
      id: 'legacy-history',
      mode: 'simple',
      memo: '',
      phases: [],
    });
    expect(storage.getItem(LEGACY_STORAGE_KEYS.settings)).toBe(
      JSON.stringify(legacySettings),
    );
    expect(storage.getItem(LEGACY_STORAGE_KEYS.activeSession)).toBe(
      JSON.stringify(legacySession),
    );
    expect(storage.getItem(LEGACY_STORAGE_KEYS.history)).toBe(
      JSON.stringify(legacyHistory),
    );
  });

  it('移行を再実行しても履歴を重複させない', () => {
    const storage = new MemoryStorage();
    storage.setItem(
      LEGACY_STORAGE_KEYS.history,
      JSON.stringify([
        {
          version: 1,
          id: 'same',
          topic: '',
          startedAt: 1_000,
          finishedAt: 61_000,
          initialPlannedMs: 60_000,
          totalPlannedMs: 60_000,
          actualFocusedMs: 60_000,
          accumulatedPausedMs: 0,
          result: 'partial',
          extensionCount: 0,
        },
      ]),
    );
    expect(migrateStorage(storage).succeeded).toBe(true);
    expect(migrateStorage(storage).succeeded).toBe(true);
    expect(readHistory(storage)).toHaveLength(1);
  });

  it('V2で終了済みなら残した旧activeSessionを復活させない', () => {
    const storage = new MemoryStorage();
    const legacy = {
      version: 1,
      id: 'stale',
      topic: '',
      mode: 'running',
      startedAt: 1_000,
      targetEndAt: 61_000,
      pausedRemainingMs: null,
      initialPlannedMs: 60_000,
      totalPlannedMs: 60_000,
      accumulatedPausedMs: 0,
      pauseStartedAt: null,
      extensionCount: 0,
      completionSignalPlayed: false,
    };
    storage.setItem(
      LEGACY_STORAGE_KEYS.activeSession,
      JSON.stringify(legacy),
    );
    expect(migrateStorage(storage).succeeded).toBe(true);
    storage.removeItem(STORAGE_KEYS.activeSession);
    expect(readActiveSession(storage)).toBeNull();
    expect(storage.getItem(LEGACY_STORAGE_KEYS.activeSession)).not.toBeNull();
  });

  it('V2データの完了マーカー欠損を補修して旧activeを復活させない', () => {
    const storage = new MemoryStorage();
    storage.setItem(
      STORAGE_KEYS.settings,
      JSON.stringify(DEFAULT_SETTINGS),
    );
    storage.setItem(STORAGE_KEYS.history, '[]');
    storage.setItem(
      LEGACY_STORAGE_KEYS.activeSession,
      JSON.stringify({
        version: 1,
        id: 'stale',
        topic: '',
        mode: 'running',
        startedAt: 1_000,
        targetEndAt: 61_000,
        pausedRemainingMs: null,
        initialPlannedMs: 60_000,
        totalPlannedMs: 60_000,
        accumulatedPausedMs: 0,
        pauseStartedAt: null,
        extensionCount: 0,
        completionSignalPlayed: false,
      }),
    );

    expect(migrateStorage(storage)).toMatchObject({
      attempted: true,
      succeeded: true,
      migratedActiveSession: false,
    });
    expect(JSON.parse(storage.getItem(STORAGE_KEYS.schemaVersion) ?? '0')).toBe(
      2,
    );
    expect(readActiveSession(storage)).toBeNull();
  });

  it('音声拡張前のV2設定だけを書き換え、履歴と進行中セッションを保つ', () => {
    const storage = new MemoryStorage();
    const previousSettings = {
      ...settingsBeforeAudioExtension(),
      theme: 'light',
      defaultDurationMinutes: 30,
    };
    const session = createSession('保存中', 30, 1_000, 'keep-session');
    storage.setItem(
      STORAGE_KEYS.settings,
      JSON.stringify(previousSettings),
    );
    storage.setItem(STORAGE_KEYS.history, '[]');
    storage.setItem(STORAGE_KEYS.activeSession, JSON.stringify(session));
    storage.setItem(STORAGE_KEYS.schemaVersion, '2');
    storage.setItem(
      STORAGE_KEYS.migrationState,
      JSON.stringify({
        schemaVersion: 2,
        completed: true,
        completedAt: '2026-08-02T00:00:00.000Z',
      }),
    );

    expect(migrateStorage(storage)).toMatchObject({
      attempted: true,
      succeeded: true,
      migratedActiveSession: true,
    });
    expect(JSON.parse(storage.getItem(STORAGE_KEYS.settings) ?? '{}')).toEqual({
      ...previousSettings,
      soundPreset: 'soft',
      ambientEnabled: false,
      ambientSound: 'rain',
      ambientVolume: 0.3,
      ...extendedSettingDefaults(),
    });
    expect(storage.getItem(STORAGE_KEYS.activeSession)).toBe(
      JSON.stringify(session),
    );
    expect(storage.getItem(STORAGE_KEYS.history)).toBe('[]');

    expect(migrateStorage(storage)).toMatchObject({
      attempted: false,
      succeeded: true,
      migratedActiveSession: true,
    });
  });

  it('現行V2の新6項目を一度だけ書き戻す', () => {
    const storage = new MemoryStorage();
    const previousSettings = {
      ...settingsBeforePreferenceExtension(),
      theme: 'light',
      soundPreset: 'clear',
      ambientEnabled: true,
      ambientSound: 'stream',
      ambientVolume: 0.5,
    };
    const session = createSession('補完中', 30, 1_000, 'extend-settings');
    storage.setItem(
      STORAGE_KEYS.settings,
      JSON.stringify(previousSettings),
    );
    storage.setItem(STORAGE_KEYS.history, '[]');
    storage.setItem(STORAGE_KEYS.activeSession, JSON.stringify(session));
    storage.setItem(STORAGE_KEYS.schemaVersion, '2');
    storage.setItem(
      STORAGE_KEYS.migrationState,
      JSON.stringify({
        schemaVersion: 2,
        completed: true,
        completedAt: '2026-08-02T00:00:00.000Z',
      }),
    );

    expect(migrateStorage(storage)).toMatchObject({
      attempted: true,
      succeeded: true,
      migratedActiveSession: true,
    });
    expect(JSON.parse(storage.getItem(STORAGE_KEYS.settings) ?? '{}')).toEqual({
      ...previousSettings,
      ...extendedSettingDefaults(),
    });
    expect(storage.getItem(STORAGE_KEYS.activeSession)).toBe(
      JSON.stringify(session),
    );
    expect(storage.getItem(STORAGE_KEYS.history)).toBe('[]');

    expect(migrateStorage(storage)).toMatchObject({
      attempted: false,
      succeeded: true,
      migratedActiveSession: true,
    });
  });

  it('音声設定の補完書込みに失敗しても旧設定・履歴・進行中セッションを保つ', () => {
    const base = new MemoryStorage();
    const previousSettings = settingsBeforeAudioExtension();
    const session = createSession('保持', 30, 1_000, 'keep-on-failure');
    base.setItem(STORAGE_KEYS.settings, JSON.stringify(previousSettings));
    base.setItem(STORAGE_KEYS.history, '[]');
    base.setItem(STORAGE_KEYS.activeSession, JSON.stringify(session));
    base.setItem(STORAGE_KEYS.schemaVersion, '2');
    base.setItem(
      STORAGE_KEYS.migrationState,
      JSON.stringify({
        schemaVersion: 2,
        completed: true,
        completedAt: '2026-08-02T00:00:00.000Z',
      }),
    );
    const storage = {
      get length() {
        return base.length;
      },
      clear: () => base.clear(),
      getItem: (key: string) => base.getItem(key),
      key: (index: number) => base.key(index),
      removeItem: (key: string) => base.removeItem(key),
      setItem: (key: string, value: string) => {
        if (key === STORAGE_KEYS.settings) throw new Error('quota');
        base.setItem(key, value);
      },
    } satisfies Storage;

    expect(migrateStorage(storage)).toMatchObject({
      attempted: true,
      succeeded: false,
    });
    expect(base.getItem(STORAGE_KEYS.settings)).toBe(
      JSON.stringify(previousSettings),
    );
    expect(base.getItem(STORAGE_KEYS.activeSession)).toBe(
      JSON.stringify(session),
    );
    expect(base.getItem(STORAGE_KEYS.history)).toBe('[]');
  });

  it('新6項目の補完書込み失敗時も既存V2データを保つ', () => {
    const base = new MemoryStorage();
    const previousSettings = settingsBeforePreferenceExtension();
    const session = createSession('保持', 30, 1_000, 'keep-new-settings');
    base.setItem(STORAGE_KEYS.settings, JSON.stringify(previousSettings));
    base.setItem(STORAGE_KEYS.history, '[]');
    base.setItem(STORAGE_KEYS.activeSession, JSON.stringify(session));
    base.setItem(STORAGE_KEYS.schemaVersion, '2');
    base.setItem(
      STORAGE_KEYS.migrationState,
      JSON.stringify({
        schemaVersion: 2,
        completed: true,
        completedAt: '2026-08-02T00:00:00.000Z',
      }),
    );
    const storage = {
      get length() {
        return base.length;
      },
      clear: () => base.clear(),
      getItem: (key: string) => base.getItem(key),
      key: (index: number) => base.key(index),
      removeItem: (key: string) => base.removeItem(key),
      setItem: (key: string, value: string) => {
        if (key === STORAGE_KEYS.settings) throw new Error('quota');
        base.setItem(key, value);
      },
    } satisfies Storage;

    expect(migrateStorage(storage)).toMatchObject({
      attempted: true,
      succeeded: false,
    });
    expect(base.getItem(STORAGE_KEYS.settings)).toBe(
      JSON.stringify(previousSettings),
    );
    expect(base.getItem(STORAGE_KEYS.activeSession)).toBe(
      JSON.stringify(session),
    );
    expect(base.getItem(STORAGE_KEYS.history)).toBe('[]');
  });

  it('移行書込み失敗時に旧データと既存V2データを保つ', () => {
    const base = new MemoryStorage();
    base.setItem(LEGACY_STORAGE_KEYS.history, JSON.stringify([]));
    const storage = {
      get length() {
        return base.length;
      },
      clear: () => base.clear(),
      getItem: (key: string) => base.getItem(key),
      key: (index: number) => base.key(index),
      removeItem: (key: string) => base.removeItem(key),
      setItem: (key: string, value: string) => {
        if (key === STORAGE_KEYS.history) throw new Error('quota');
        base.setItem(key, value);
      },
    } satisfies Storage;

    expect(migrateStorage(storage).succeeded).toBe(false);
    expect(base.getItem(LEGACY_STORAGE_KEYS.history)).toBe('[]');
    expect(base.getItem(STORAGE_KEYS.settings)).toBeNull();
    expect(base.getItem(STORAGE_KEYS.history)).toBeNull();
  });

  it('複数キー置換の途中失敗で以前の値へロールバックする', () => {
    const base = new MemoryStorage();
    base.setItem('one', JSON.stringify({ old: 1 }));
    base.setItem('two', JSON.stringify({ old: 2 }));
    let shouldFail = true;
    const storage = {
      get length() {
        return base.length;
      },
      clear: () => base.clear(),
      getItem: (key: string) => base.getItem(key),
      key: (index: number) => base.key(index),
      removeItem: (key: string) => base.removeItem(key),
      setItem: (key: string, value: string) => {
        if (key === 'two' && shouldFail) {
          shouldFail = false;
          throw new Error('quota');
        }
        base.setItem(key, value);
      },
    } satisfies Storage;

    expect(
      writeStorageTransaction(storage, [
        { key: 'one', value: { next: 1 } },
        { key: 'two', value: { next: 2 } },
      ]),
    ).toBe(false);
    expect(base.getItem('one')).toBe(JSON.stringify({ old: 1 }));
    expect(base.getItem('two')).toBe(JSON.stringify({ old: 2 }));
  });
});
