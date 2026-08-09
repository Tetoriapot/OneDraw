import type { HistoryEntry } from '../types';

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

export interface DayAggregate {
  dateKey: string;
  count: number;
  totalFocusedMs: number;
  completedCount: number;
  partialCount: number;
}

export interface StatsSummary {
  last7DaysFocusedMs: number;
  last30DaysFocusedMs: number;
  allTimeFocusedMs: number;
  completedCount: number;
  partialCount: number;
  completionRate: number | null;
}

export interface CalendarDay {
  dateKey: string;
  year: number;
  month: number;
  day: number;
  isCurrentMonth: boolean;
  isToday: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isValidTimestamp(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= 0 &&
    !Number.isNaN(new Date(value).getTime())
  );
}

function isNullableTimestamp(value: unknown): value is number | null {
  return value === null || isValidTimestamp(value);
}

function isFiniteNonNegative(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function isValidPhase(value: unknown): boolean {
  if (!isRecord(value)) return false;
  if (
    typeof value.id !== 'string' ||
    value.id.length === 0 ||
    typeof value.name !== 'string' ||
    value.name.trim().length < 1 ||
    value.name.trim().length > 20 ||
    !isFiniteNonNegative(value.plannedMs) ||
    !isFiniteNonNegative(value.actualFocusedMs) ||
    !isNullableTimestamp(value.startedAt) ||
    !isNullableTimestamp(value.completedAt)
  ) {
    return false;
  }

  return (
    value.startedAt === null ||
    value.completedAt === null ||
    value.completedAt >= value.startedAt
  );
}

function isAggregatableEntry(value: unknown): value is HistoryEntry {
  if (!isRecord(value)) return false;

  return (
    value.version === 2 &&
    typeof value.id === 'string' &&
    value.id.length > 0 &&
    typeof value.topic === 'string' &&
    value.topic.length <= 100 &&
    (value.mode === 'simple' || value.mode === 'phased') &&
    isValidTimestamp(value.startedAt) &&
    isValidTimestamp(value.finishedAt) &&
    value.finishedAt >= value.startedAt &&
    isFiniteNonNegative(value.initialPlannedMs) &&
    value.initialPlannedMs > 0 &&
    isFiniteNonNegative(value.totalPlannedMs) &&
    value.totalPlannedMs >= value.initialPlannedMs &&
    isFiniteNonNegative(value.actualFocusedMs) &&
    isFiniteNonNegative(value.accumulatedPausedMs) &&
    (value.result === 'completed' || value.result === 'partial') &&
    Number.isInteger(value.extensionCount) &&
    (value.extensionCount as number) >= 0 &&
    typeof value.memo === 'string' &&
    value.memo.length <= 200 &&
    Array.isArray(value.phases) &&
    value.phases.every(isValidPhase)
  );
}

function validEntries(history: readonly HistoryEntry[]): HistoryEntry[] {
  return history.filter((entry) => isAggregatableEntry(entry));
}

/**
 * Returns a YYYY-MM-DD key using the Date's local calendar fields.
 * An invalid Date safely returns an empty key.
 */
export function toLocalDateKey(date: Date): string {
  if (Number.isNaN(date.getTime())) return '';

  const year = String(date.getFullYear()).padStart(4, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function aggregateByDay(
  history: readonly HistoryEntry[],
): Map<string, DayAggregate> {
  const aggregates = new Map<string, DayAggregate>();

  for (const entry of validEntries(history)) {
    const dateKey = toLocalDateKey(new Date(entry.finishedAt));
    if (!dateKey) continue;

    const aggregate = aggregates.get(dateKey) ?? {
      dateKey,
      count: 0,
      totalFocusedMs: 0,
      completedCount: 0,
      partialCount: 0,
    };
    aggregate.count += 1;
    aggregate.totalFocusedMs += entry.actualFocusedMs;
    if (entry.result === 'completed') aggregate.completedCount += 1;
    else aggregate.partialCount += 1;
    aggregates.set(dateKey, aggregate);
  }

  return new Map([...aggregates.entries()].sort(([left], [right]) =>
    left.localeCompare(right),
  ));
}

export function getEntriesForDate(
  history: readonly HistoryEntry[],
  dateKey: string,
): HistoryEntry[] {
  if (!/^\d{4,}-\d{2}-\d{2}$/.test(dateKey)) return [];

  return validEntries(history)
    .filter(
      (entry) => toLocalDateKey(new Date(entry.finishedAt)) === dateKey,
    )
    .sort((left, right) => right.finishedAt - left.finishedAt);
}

function localDayStart(date: Date, daysBeforeToday: number): number {
  const start = new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate(),
  );
  start.setDate(start.getDate() - daysBeforeToday);
  return start.getTime();
}

export function calculateStats(
  history: readonly HistoryEntry[],
  now = new Date(),
): StatsSummary {
  const entries = validEntries(history);
  const nowIsValid = !Number.isNaN(now.getTime());
  const sevenDayStart = nowIsValid
    ? localDayStart(now, 6)
    : Number.POSITIVE_INFINITY;
  const thirtyDayStart = nowIsValid
    ? localDayStart(now, 29)
    : Number.POSITIVE_INFINITY;
  const tomorrowStart = nowIsValid
    ? localDayStart(now, -1)
    : Number.NEGATIVE_INFINITY;

  let last7DaysFocusedMs = 0;
  let last30DaysFocusedMs = 0;
  let allTimeFocusedMs = 0;
  let completedCount = 0;
  let partialCount = 0;

  for (const entry of entries) {
    allTimeFocusedMs += entry.actualFocusedMs;
    if (entry.result === 'completed') completedCount += 1;
    else partialCount += 1;

    // Period statistics include today, but not future calendar days.
    if (entry.finishedAt >= thirtyDayStart && entry.finishedAt < tomorrowStart) {
      last30DaysFocusedMs += entry.actualFocusedMs;
      if (entry.finishedAt >= sevenDayStart) {
        last7DaysFocusedMs += entry.actualFocusedMs;
      }
    }
  }

  const resultCount = completedCount + partialCount;
  return {
    last7DaysFocusedMs,
    last30DaysFocusedMs,
    allTimeFocusedMs,
    completedCount,
    partialCount,
    completionRate:
      resultCount === 0 ? null : (completedCount / resultCount) * 100,
  };
}

export function formatFocusedDuration(milliseconds: number): string {
  const safeMilliseconds =
    Number.isFinite(milliseconds) && milliseconds > 0 ? milliseconds : 0;
  const roundedMinutes = Math.round(safeMilliseconds / MINUTE_MS);

  if (safeMilliseconds < HOUR_MS) return `${roundedMinutes}分`;

  const hours = Math.floor(roundedMinutes / 60);
  const minutes = roundedMinutes % 60;
  return minutes === 0 ? `${hours}時間` : `${hours}時間${minutes}分`;
}

export function formatCalmFocusedDuration(milliseconds: number): string {
  if (!Number.isFinite(milliseconds) || milliseconds <= 0) return '0分';
  if (milliseconds < MINUTE_MS) return '1分未満';
  return formatFocusedDuration(milliseconds);
}

/**
 * Builds a fixed six-week calendar. `month` is one-based (1 = January).
 */
export function buildMonthCalendar(
  year: number,
  month: number,
  today = new Date(),
): CalendarDay[] {
  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    month < 1 ||
    month > 12
  ) {
    return [];
  }

  const firstOfMonth = new Date(year, month - 1, 1);
  if (Number.isNaN(firstOfMonth.getTime())) return [];

  const gridStart = new Date(year, month - 1, 1 - firstOfMonth.getDay());
  const todayKey = toLocalDateKey(today);

  return Array.from({ length: 42 }, (_, index) => {
    const date = new Date(
      gridStart.getFullYear(),
      gridStart.getMonth(),
      gridStart.getDate() + index,
    );
    const dateKey = toLocalDateKey(date);
    return {
      dateKey,
      year: date.getFullYear(),
      month: date.getMonth() + 1,
      day: date.getDate(),
      isCurrentMonth:
        date.getFullYear() === year && date.getMonth() === month - 1,
      isToday: dateKey !== '' && dateKey === todayKey,
    };
  });
}
