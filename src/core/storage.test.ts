import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS,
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
