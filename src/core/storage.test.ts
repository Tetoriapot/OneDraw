import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS,
  readActiveSession,
  readHistory,
  readSettings,
  STORAGE_KEYS,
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
