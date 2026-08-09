import { describe, expect, it } from 'vitest';
import type { HistoryEntry } from '../types';
import {
  createBackup,
  MAX_BACKUP_BYTES,
  mergeBackupHistory,
  parseBackupText,
  replaceWithBackup,
  serializeBackup,
} from './backup';
import { DEFAULT_SETTINGS, STORAGE_KEYS } from './storage';
import { createDefaultTopicGeneratorState } from './topic-generator';

class MemoryStorage implements Storage {
  protected readonly values = new Map<string, string>();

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

function entry(id: string, topic = id): HistoryEntry {
  return {
    version: 2,
    id,
    topic,
    mode: 'simple',
    startedAt: 1_000,
    finishedAt: 61_000,
    initialPlannedMs: 60_000,
    totalPlannedMs: 60_000,
    actualFocusedMs: 60_000,
    accumulatedPausedMs: 0,
    result: 'completed',
    extensionCount: 0,
    memo: '',
    phases: [],
  };
}

describe('バックアップ形式', () => {
  it('app・schemaVersion・日時・履歴・設定・お題設定を出力する', () => {
    const backup = createBackup(
      DEFAULT_SETTINGS,
      [entry('one')],
      createDefaultTopicGeneratorState(),
      new Date('2026-07-27T12:00:00.000Z'),
    );
    expect(backup).toMatchObject({
      app: 'OneDraw',
      schemaVersion: 2,
      exportedAt: '2026-07-27T12:00:00.000Z',
      data: {
        settings: DEFAULT_SETTINGS,
        history: [{ id: 'one' }],
      },
    });
    expect('activeSession' in backup.data).toBe(false);
    expect(serializeBackup(backup)).toContain('\n  "app": "OneDraw"');
  });

  it('正常なUTF-8 JSONを検証して読み込む', () => {
    const backup = createBackup(
      DEFAULT_SETTINGS,
      [entry('日本語', '夏祭り')],
      createDefaultTopicGeneratorState(),
    );
    const parsed = parseBackupText(serializeBackup(backup));
    expect(parsed.ok).toBe(true);
    expect(parsed.backup?.data.history[0]?.topic).toBe('夏祭り');
  });

  it('音声拡張前のV2バックアップを読み、新しい設定だけ補完する', () => {
    const backup = createBackup(
      { ...DEFAULT_SETTINGS, theme: 'light', defaultDurationMinutes: 90 },
      [entry('legacy-audio')],
      createDefaultTopicGeneratorState(),
    );
    const legacy = structuredClone(backup) as unknown as {
      data: { settings: Record<string, unknown> };
    };
    delete legacy.data.settings.soundPreset;
    delete legacy.data.settings.ambientEnabled;
    delete legacy.data.settings.ambientSound;
    delete legacy.data.settings.ambientVolume;

    const parsed = parseBackupText(JSON.stringify(legacy));
    expect(parsed.ok).toBe(true);
    expect(parsed.backup?.data.settings).toMatchObject({
      theme: 'light',
      defaultDurationMinutes: 90,
      soundPreset: 'soft',
      ambientEnabled: false,
      ambientSound: 'rain',
      ambientVolume: 0.3,
    });
  });

  it('クイック開始・通知・表示設定追加前のV2バックアップを補完する', () => {
    const backup = createBackup(
      { ...DEFAULT_SETTINGS, theme: 'light', soundVolume: 0.4 },
      [entry('legacy-focus-aids')],
      createDefaultTopicGeneratorState(),
    );
    const legacy = structuredClone(backup) as unknown as {
      data: { settings: Record<string, unknown> };
    };
    [
      'vibrationEnabled',
      'tabTimerEnabled',
      'visualNotificationEnabled',
      'highVisibilityEnabled',
      'lowPressureEnabled',
      'quickStart',
    ].forEach((key) => delete legacy.data.settings[key]);

    const parsed = parseBackupText(JSON.stringify(legacy));
    expect(parsed.ok).toBe(true);
    expect(parsed.backup?.data.settings).toMatchObject({
      theme: 'light',
      soundVolume: 0.4,
      vibrationEnabled: false,
      tabTimerEnabled: false,
      visualNotificationEnabled: false,
      highVisibilityEnabled: false,
      lowPressureEnabled: false,
      quickStart: {
        version: 1,
        lastUsed: null,
        favoritePhases: [],
      },
    });
  });

  it('不正な効果音・環境音設定を含むバックアップを拒否する', () => {
    const backup = createBackup(
      DEFAULT_SETTINGS,
      [entry('invalid-audio')],
      createDefaultTopicGeneratorState(),
    );
    const invalid = structuredClone(backup) as unknown as {
      data: { settings: Record<string, unknown> };
    };
    invalid.data.settings.soundPreset = 'unknown';
    invalid.data.settings.ambientVolume = 9;

    expect(parseBackupText(JSON.stringify(invalid)).ok).toBe(false);
  });

  it.each([
    ['壊れたJSON', '{broken'],
    [
      'OneDraw以外',
      JSON.stringify({ app: 'Other', schemaVersion: 2, data: {} }),
    ],
    [
      '未知の将来schema',
      JSON.stringify({ app: 'OneDraw', schemaVersion: 99, data: {} }),
    ],
  ])('%sを拒否する', (_name, text) => {
    expect(parseBackupText(text).ok).toBe(false);
  });

  it('5MBを超えるファイルを内容へ触れず拒否する', () => {
    expect(parseBackupText('{}', MAX_BACKUP_BYTES + 1).ok).toBe(false);
  });

  it('prototype pollutionにつながるキーを拒否する', () => {
    const backup = createBackup(
      DEFAULT_SETTINGS,
      [],
      createDefaultTopicGeneratorState(),
    );
    const text = serializeBackup(backup).replace(
      '"data": {',
      '"data": {"__proto__": {"polluted": true},',
    );
    expect(parseBackupText(text).ok).toBe(false);
    expect(
      ({} as Record<string, unknown>).polluted,
    ).toBeUndefined();
  });

  it('極端に深いJSONでも例外を外へ漏らさない', () => {
    const text = `${'{"nested":'.repeat(20_000)}0${'}'.repeat(
      20_000,
    )}`;
    expect(() => parseBackupText(text)).not.toThrow();
    expect(parseBackupText(text).ok).toBe(false);
  });

  it('要素数の多いJSON配列でも例外を外へ漏らさない', () => {
    const text = JSON.stringify(Array.from({ length: 200_000 }, () => 0));
    expect(() => parseBackupText(text)).not.toThrow();
    expect(parseBackupText(text).ok).toBe(false);
  });

  it('Dateとして表現できない履歴日時を拒否する', () => {
    const backup = createBackup(
      DEFAULT_SETTINGS,
      [entry('future')],
      createDefaultTopicGeneratorState(),
    );
    const invalid = structuredClone(backup) as unknown as {
      data: { history: Array<{ finishedAt: number }> };
    };
    invalid.data.history[0]!.finishedAt = Number.MAX_VALUE;
    expect(parseBackupText(JSON.stringify(invalid)).ok).toBe(false);
  });
});

describe('バックアップの追加と置換', () => {
  it('追加時は同一IDを除外し競合では現在値を守る', () => {
    const current = [entry('same', '現在'), entry('current')];
    const incoming = [
      entry('same', 'バックアップ'),
      entry('current'),
      entry('new'),
    ];
    const merged = mergeBackupHistory(current, incoming);
    expect(merged.addedCount).toBe(1);
    expect(merged.duplicateCount).toBe(1);
    expect(merged.conflictCount).toBe(1);
    expect(merged.history.find((item) => item.id === 'same')?.topic).toBe(
      '現在',
    );
    expect(merged.history.filter((item) => item.id === 'new')).toHaveLength(1);
  });

  it('500件上限で保持されなかった記録を追加件数に含めない', () => {
    const current = Array.from({ length: 500 }, (_, index) =>
      entry(`current-${index}`),
    );
    const merged = mergeBackupHistory(current, [entry('too-old')]);
    expect(merged.history).toHaveLength(500);
    expect(merged.history.some((item) => item.id === 'too-old')).toBe(false);
    expect(merged.addedCount).toBe(0);
  });

  it('置換はactiveSessionへ触れず3領域だけを更新する', () => {
    const storage = new MemoryStorage();
    storage.setItem(STORAGE_KEYS.activeSession, '{"keep":true}');
    const backup = createBackup(
      {
        ...DEFAULT_SETTINGS,
        theme: 'light',
        soundPreset: 'sparkle',
        ambientEnabled: true,
        ambientSound: 'brown-noise',
        ambientVolume: 0.7,
      },
      [entry('new')],
      createDefaultTopicGeneratorState(),
    );
    expect(replaceWithBackup(storage, backup)).toBe(true);
    expect(storage.getItem(STORAGE_KEYS.activeSession)).toBe('{"keep":true}');
    expect(JSON.parse(storage.getItem(STORAGE_KEYS.settings) ?? '{}')).toMatchObject({
      theme: 'light',
      soundPreset: 'sparkle',
      ambientEnabled: true,
      ambientSound: 'brown-noise',
      ambientVolume: 0.7,
    });
    expect(JSON.parse(storage.getItem(STORAGE_KEYS.history) ?? '[]')).toHaveLength(
      1,
    );
  });

  it('置換途中で失敗した場合は現在データをロールバックする', () => {
    const base = new MemoryStorage();
    base.setItem(STORAGE_KEYS.settings, JSON.stringify(DEFAULT_SETTINGS));
    base.setItem(STORAGE_KEYS.history, JSON.stringify([entry('old')]));
    base.setItem(
      STORAGE_KEYS.topicGenerator,
      JSON.stringify(createDefaultTopicGeneratorState()),
    );
    let fail = true;
    const storage = {
      get length() {
        return base.length;
      },
      clear: () => base.clear(),
      getItem: (key: string) => base.getItem(key),
      key: (index: number) => base.key(index),
      removeItem: (key: string) => base.removeItem(key),
      setItem: (key: string, value: string) => {
        if (key === STORAGE_KEYS.history && fail) {
          fail = false;
          throw new Error('quota');
        }
        base.setItem(key, value);
      },
    } satisfies Storage;
    const backup = createBackup(
      { ...DEFAULT_SETTINGS, theme: 'light' },
      [entry('new')],
      createDefaultTopicGeneratorState(),
    );

    expect(replaceWithBackup(storage, backup)).toBe(false);
    expect(
      JSON.parse(base.getItem(STORAGE_KEYS.settings) ?? '{}').theme,
    ).toBe('dark');
    expect(
      JSON.parse(base.getItem(STORAGE_KEYS.history) ?? '[]')[0].id,
    ).toBe('old');
  });
});
