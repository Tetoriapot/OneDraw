import { formatRemainingTime, MINUTE_MS } from './timer';

export type SessionSignal =
  | {
      kind: 'phase';
      phaseName: string;
      transitionedPhaseCount: number;
    }
  | {
      kind: 'completion';
    };

export type VibrateFunction = (pattern: VibratePattern) => boolean;

function normalizeRemainingMs(remainingMs: number): number {
  return Number.isFinite(remainingMs) ? Math.max(0, remainingMs) : 0;
}

export function formatTabTimerTitle(
  remainingMs: number,
  lowPressure: boolean,
): string {
  const normalized = normalizeRemainingMs(remainingMs);
  if (lowPressure) {
    const approximateMinutes = Math.ceil(normalized / MINUTE_MS);
    return `残り約${approximateMinutes}分 — OneDraw`;
  }

  return `${formatRemainingTime(normalized)} — OneDraw`;
}

export function tryVibrate(
  enabled: boolean,
  pattern: VibratePattern,
  vibrateFn?: VibrateFunction,
): boolean {
  if (!enabled) return false;

  const vibrate = vibrateFn ?? getNavigatorVibrate();
  if (!vibrate) return false;

  try {
    return vibrate(pattern) === true;
  } catch {
    return false;
  }
}

export function getSessionSignalMessage(signal: SessionSignal): string {
  if (signal.kind === 'completion') return '時間になりました';

  const transitionedPhaseCount =
    Number.isFinite(signal.transitionedPhaseCount) &&
    signal.transitionedPhaseCount > 1
      ? Math.floor(signal.transitionedPhaseCount)
      : 1;

  if (transitionedPhaseCount === 1) {
    return `次の工程：${signal.phaseName}`;
  }

  return `${transitionedPhaseCount}工程進み、現在は「${signal.phaseName}」です`;
}

function getNavigatorVibrate(): VibrateFunction | undefined {
  if (
    typeof navigator === 'undefined' ||
    typeof navigator.vibrate !== 'function'
  ) {
    return undefined;
  }

  return navigator.vibrate.bind(navigator);
}
