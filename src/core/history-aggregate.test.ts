import { describe, expect, it } from 'vitest';
import type { HistoryEntry } from '../types';
import {
  aggregateByDay,
  buildMonthCalendar,
  calculateStats,
  formatCalmFocusedDuration,
  formatFocusedDuration,
  getEntriesForDate,
  toLocalDateKey,
} from './history-aggregate';

function entry(
  id: string,
  finishedAt: number,
  actualFocusedMs: number,
  result: 'completed' | 'partial' = 'completed',
): HistoryEntry {
  return {
    version: 2,
    id,
    topic: '',
    mode: 'simple',
    startedAt: Math.max(0, finishedAt - actualFocusedMs),
    finishedAt,
    initialPlannedMs: 60_000,
    totalPlannedMs: 60_000,
    actualFocusedMs,
    accumulatedPausedMs: 0,
    result,
    extensionCount: 0,
    memo: '',
    phases: [],
  };
}

describe('履歴の日付集計', () => {
  it('端末のローカル暦日をYYYY-MM-DDへ変換する', () => {
    expect(toLocalDateKey(new Date(2026, 6, 7, 23, 59))).toBe('2026-07-07');
    expect(toLocalDateKey(new Date(Number.NaN))).toBe('');
  });

  it('日別に件数、作業時間、結果を集計する', () => {
    const first = new Date(2026, 6, 7, 9).getTime();
    const second = new Date(2026, 6, 7, 21).getTime();
    const aggregates = aggregateByDay([
      entry('first', first, 30 * 60_000),
      entry('second', second, 45 * 60_000, 'partial'),
    ]);

    expect(aggregates.get('2026-07-07')).toEqual({
      dateKey: '2026-07-07',
      count: 2,
      totalFocusedMs: 75 * 60_000,
      completedCount: 1,
      partialCount: 1,
    });
  });

  it('壊れた履歴を除外して有効な履歴だけを残す', () => {
    const valid = entry('valid', new Date(2026, 6, 7, 12).getTime(), 60_000);
    const invalidDuration = {
      ...valid,
      id: 'invalid-duration',
      actualFocusedMs: Number.NaN,
    } as HistoryEntry;
    const invalidShape = {
      ...valid,
      id: 'invalid-shape',
      memo: 42,
    } as unknown as HistoryEntry;

    expect(
      aggregateByDay([invalidDuration, invalidShape, valid]).get('2026-07-07')
        ?.count,
    ).toBe(1);
  });

  it('指定日の履歴を新しい順で取得する', () => {
    const morning = entry(
      'morning',
      new Date(2026, 6, 7, 9).getTime(),
      60_000,
    );
    const evening = entry(
      'evening',
      new Date(2026, 6, 7, 20).getTime(),
      60_000,
    );
    const otherDay = entry(
      'other',
      new Date(2026, 6, 8, 9).getTime(),
      60_000,
    );

    expect(
      getEntriesForDate([morning, otherDay, evening], '2026-07-07').map(
        ({ id }) => id,
      ),
    ).toEqual(['evening', 'morning']);
    expect(getEntriesForDate([morning], 'invalid')).toEqual([]);
  });
});

describe('期間統計', () => {
  it('今日を含む7暦日と30暦日をローカル日付で集計する', () => {
    const now = new Date(2026, 6, 30, 12);
    const history = [
      entry('today', new Date(2026, 6, 30, 8).getTime(), 10 * 60_000),
      entry('seven-edge', new Date(2026, 6, 24, 0).getTime(), 20 * 60_000),
      entry('eight-days', new Date(2026, 6, 23, 23, 59).getTime(), 30 * 60_000),
      entry('thirty-edge', new Date(2026, 6, 1, 0).getTime(), 40 * 60_000),
      entry('outside', new Date(2026, 5, 30, 23, 59).getTime(), 50 * 60_000),
      entry('future', new Date(2026, 6, 31, 0).getTime(), 60 * 60_000),
    ];
    const stats = calculateStats(history, now);

    expect(stats.last7DaysFocusedMs).toBe(30 * 60_000);
    expect(stats.last30DaysFocusedMs).toBe(100 * 60_000);
    expect(stats.allTimeFocusedMs).toBe(210 * 60_000);
  });

  it('全期間の結果件数と完成率を計算する', () => {
    const time = new Date(2026, 6, 7).getTime();
    const stats = calculateStats([
      entry('one', time, 60_000),
      entry('two', time, 60_000),
      entry('three', time, 60_000, 'partial'),
    ]);

    expect(stats.completedCount).toBe(2);
    expect(stats.partialCount).toBe(1);
    expect(stats.completionRate).toBeCloseTo(66.6667, 3);
  });

  it('履歴がない場合は完成率をnullにする', () => {
    expect(calculateStats([]).completionRate).toBeNull();
  });

  it('1時間未満は分、1時間以上は時間と分で表示する', () => {
    expect(formatFocusedDuration(45 * 60_000)).toBe('45分');
    expect(formatFocusedDuration(135 * 60_000)).toBe('2時間15分');
    expect(formatFocusedDuration(2 * 60 * 60_000)).toBe('2時間');
    expect(formatFocusedDuration(Number.NaN)).toBe('0分');
  });

  it('プレッシャー軽減では1分未満を秒で表示しない', () => {
    expect(formatCalmFocusedDuration(0)).toBe('0分');
    expect(formatCalmFocusedDuration(30_000)).toBe('1分未満');
    expect(formatCalmFocusedDuration(60_000)).toBe('1分');
    expect(formatCalmFocusedDuration(90 * 60_000)).toBe('1時間30分');
    expect(formatCalmFocusedDuration(Number.NaN)).toBe('0分');
  });
});

describe('月カレンダー', () => {
  it('日曜始まりで当月外を含む42セルを返す', () => {
    const days = buildMonthCalendar(2026, 7, new Date(2026, 6, 27));

    expect(days).toHaveLength(42);
    expect(days[0]).toMatchObject({
      dateKey: '2026-06-28',
      isCurrentMonth: false,
    });
    expect(days[41]).toMatchObject({
      dateKey: '2026-08-08',
      isCurrentMonth: false,
    });
    expect(days.find(({ isToday }) => isToday)?.dateKey).toBe('2026-07-27');
  });

  it('うるう年2月の29日を当月セルとして含める', () => {
    const days = buildMonthCalendar(2024, 2);
    const currentMonthDays = days.filter(({ isCurrentMonth }) => isCurrentMonth);

    expect(currentMonthDays).toHaveLength(29);
    expect(currentMonthDays.at(-1)?.dateKey).toBe('2024-02-29');
  });

  it('月末から翌月へ移動しても日付が破綻しない', () => {
    const february = buildMonthCalendar(2025, 2);
    const march = buildMonthCalendar(2025, 3);

    expect(february.filter(({ isCurrentMonth }) => isCurrentMonth)).toHaveLength(28);
    expect(march.filter(({ isCurrentMonth }) => isCurrentMonth)).toHaveLength(31);
    expect(march[0]?.dateKey).toBe('2025-02-23');
  });

  it('不正な年月では安全に空配列を返す', () => {
    expect(buildMonthCalendar(2026, 0)).toEqual([]);
    expect(buildMonthCalendar(2026, 13)).toEqual([]);
  });
});
