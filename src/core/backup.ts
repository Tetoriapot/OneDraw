import type { HistoryEntry, Settings } from '../types';
import {
  HISTORY_LIMIT,
  isValidHistoryEntry,
  isValidSettings,
  normalizeHistory,
  normalizeSettings,
  STORAGE_KEYS,
  writeStorageTransaction,
} from './storage';
import {
  parseTopicGeneratorState,
  type TopicGeneratorState,
} from './topic-generator';

export const BACKUP_SCHEMA_VERSION = 2;
export const MAX_BACKUP_BYTES = 5 * 1024 * 1024;

export interface OneDrawBackup {
  app: 'OneDraw';
  schemaVersion: 2;
  exportedAt: string;
  data: {
    settings: Settings;
    history: HistoryEntry[];
    topicGenerator: TopicGeneratorState;
  };
}

export interface BackupParseResult {
  ok: boolean;
  backup: OneDrawBackup | null;
  error: string | null;
}

export interface BackupMergeResult {
  history: HistoryEntry[];
  addedCount: number;
  duplicateCount: number;
  conflictCount: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasDangerousKey(value: unknown): boolean {
  const pending: unknown[] = [value];
  let inspected = 0;

  while (pending.length > 0) {
    const candidate = pending.pop();
    inspected += 1;
    if (inspected > 100_000) return true;
    if (Array.isArray(candidate)) {
      if (candidate.length + inspected > 100_000) return true;
      for (const item of candidate) pending.push(item);
      continue;
    }
    if (!isRecord(candidate)) continue;
    for (const key of Object.keys(candidate)) {
      if (
        key === '__proto__' ||
        key === 'prototype' ||
        key === 'constructor'
      ) {
        return true;
      }
      pending.push(candidate[key]);
    }
  }
  return false;
}

function utf8Length(value: string): number {
  try {
    return new TextEncoder().encode(value).byteLength;
  } catch {
    return value.length * 3;
  }
}

export function createBackup(
  settings: Settings,
  history: readonly HistoryEntry[],
  topicGenerator: TopicGeneratorState,
  exportedAt = new Date(),
): OneDrawBackup {
  if (
    !isValidSettings(settings) ||
    !history.every(isValidHistoryEntry) ||
    !parseTopicGeneratorState(topicGenerator) ||
    Number.isNaN(exportedAt.getTime())
  ) {
    throw new Error('バックアップ対象のデータが正しくありません。');
  }

  return {
    app: 'OneDraw',
    schemaVersion: BACKUP_SCHEMA_VERSION,
    exportedAt: exportedAt.toISOString(),
    data: {
      settings: structuredClone(settings),
      history: normalizeHistory(history),
      topicGenerator: structuredClone(topicGenerator),
    },
  };
}

export function serializeBackup(backup: OneDrawBackup): string {
  return `${JSON.stringify(backup, null, 2)}\n`;
}

export function parseBackupText(
  text: string,
  suppliedBytes = utf8Length(text),
): BackupParseResult {
  const invalid = (
    error = 'このファイルはOneDrawのバックアップとして読み込めませんでした。',
  ): BackupParseResult => ({ ok: false, backup: null, error });

  if (
    typeof text !== 'string' ||
    suppliedBytes < 0 ||
    suppliedBytes > MAX_BACKUP_BYTES
  ) {
    return invalid();
  }

  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return invalid();
  }

  const normalizedSettings =
    isRecord(value) && isRecord(value.data)
      ? normalizeSettings(value.data.settings)
      : null;

  if (
    hasDangerousKey(value) ||
    !isRecord(value) ||
    value.app !== 'OneDraw' ||
    value.schemaVersion !== BACKUP_SCHEMA_VERSION ||
    typeof value.exportedAt !== 'string' ||
    Number.isNaN(Date.parse(value.exportedAt)) ||
    !isRecord(value.data) ||
    normalizedSettings === null ||
    !Array.isArray(value.data.history) ||
    value.data.history.length > HISTORY_LIMIT ||
    !value.data.history.every(isValidHistoryEntry)
  ) {
    return invalid();
  }

  const ids = new Set<string>();
  for (const entry of value.data.history) {
    if (ids.has(entry.id)) return invalid();
    ids.add(entry.id);
  }

  const topicGenerator = parseTopicGeneratorState(
    value.data.topicGenerator,
  );
  if (!topicGenerator) return invalid();

  const backup: OneDrawBackup = {
    app: 'OneDraw',
    schemaVersion: BACKUP_SCHEMA_VERSION,
    exportedAt: value.exportedAt,
    data: {
      settings: structuredClone(normalizedSettings),
      history: value.data.history.map((entry) => structuredClone(entry)),
      topicGenerator,
    },
  };
  return { ok: true, backup, error: null };
}

export function mergeBackupHistory(
  current: readonly HistoryEntry[],
  incoming: readonly HistoryEntry[],
): BackupMergeResult {
  const byId = new Map(current.map((entry) => [entry.id, entry]));
  const candidateAddedIds = new Set<string>();
  let duplicateCount = 0;
  let conflictCount = 0;

  incoming.forEach((entry) => {
    const existing = byId.get(entry.id);
    if (!existing) {
      byId.set(entry.id, entry);
      candidateAddedIds.add(entry.id);
      return;
    }
    if (JSON.stringify(existing) === JSON.stringify(entry)) {
      duplicateCount += 1;
    } else {
      conflictCount += 1;
    }
  });

  const history = normalizeHistory([...byId.values()]);
  const retainedIds = new Set(history.map((entry) => entry.id));
  const addedCount = [...candidateAddedIds].filter((id) =>
    retainedIds.has(id),
  ).length;
  return {
    history,
    addedCount,
    duplicateCount,
    conflictCount,
  };
}

export function replaceWithBackup(
  storage: Storage | null,
  backup: OneDrawBackup,
  onError?: () => void,
): boolean {
  return writeStorageTransaction(
    storage,
    [
      { key: STORAGE_KEYS.settings, value: backup.data.settings },
      { key: STORAGE_KEYS.history, value: backup.data.history },
      {
        key: STORAGE_KEYS.topicGenerator,
        value: backup.data.topicGenerator,
      },
      { key: STORAGE_KEYS.schemaVersion, value: BACKUP_SCHEMA_VERSION },
    ],
    onError,
  );
}
