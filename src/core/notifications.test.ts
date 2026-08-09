import { describe, expect, it, vi } from 'vitest';
import {
  formatTabTimerTitle,
  getSessionSignalMessage,
  tryVibrate,
} from './notifications';

describe('タブのタイマー表示', () => {
  it('通常表示では秒まで含む残り時間を表示する', () => {
    expect(formatTabTimerTitle(125 * 60_000 + 9_000, false)).toBe(
      '125:09 — OneDraw',
    );
    expect(formatTabTimerTitle(60_001, false)).toBe('01:01 — OneDraw');
  });

  it('低プレッシャー表示では残り分数を切り上げて表示する', () => {
    expect(formatTabTimerTitle(60_000, true)).toBe(
      '残り約1分 — OneDraw',
    );
    expect(formatTabTimerTitle(60_001, true)).toBe(
      '残り約2分 — OneDraw',
    );
  });

  it('負数と非有限値を0として安全に扱う', () => {
    expect(formatTabTimerTitle(-1, false)).toBe('00:00 — OneDraw');
    expect(formatTabTimerTitle(Number.NaN, true)).toBe(
      '残り約0分 — OneDraw',
    );
    expect(formatTabTimerTitle(Number.POSITIVE_INFINITY, false)).toBe(
      '00:00 — OneDraw',
    );
  });
});

describe('振動の安全な呼び出し', () => {
  it('無効時は振動関数を呼ばない', () => {
    const vibrate = vi.fn(() => true);
    expect(tryVibrate(false, [100, 50, 100], vibrate)).toBe(false);
    expect(vibrate).not.toHaveBeenCalled();
  });

  it('振動関数の結果をbooleanで返す', () => {
    const succeeds = vi.fn(() => true);
    const declines = vi.fn(() => false);

    expect(tryVibrate(true, [80], succeeds)).toBe(true);
    expect(succeeds).toHaveBeenCalledOnce();
    expect(succeeds).toHaveBeenCalledWith([80]);
    expect(tryVibrate(true, 120, declines)).toBe(false);
    expect(declines).toHaveBeenCalledWith(120);
  });

  it('非対応環境と例外を安全に無視する', () => {
    expect(tryVibrate(true, 100)).toBe(false);
    expect(
      tryVibrate(true, 100, () => {
        throw new Error('vibration unavailable');
      }),
    ).toBe(false);
  });
});

describe('セッション通知文', () => {
  it('1工程の切替を簡潔に表示する', () => {
    expect(
      getSessionSignalMessage({
        kind: 'phase',
        phaseName: '線画',
        transitionedPhaseCount: 1,
      }),
    ).toBe('次の工程：線画');
  });

  it('複数工程を越えた場合は現在工程と件数を表示する', () => {
    expect(
      getSessionSignalMessage({
        kind: 'phase',
        phaseName: '色',
        transitionedPhaseCount: 3,
      }),
    ).toBe('3工程進み、現在は「色」です');
  });

  it('完了を表示する', () => {
    expect(getSessionSignalMessage({ kind: 'completion' })).toBe(
      '時間になりました',
    );
  });
});
