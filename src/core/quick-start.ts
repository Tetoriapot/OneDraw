import type {
  FavoritePhaseRecipe,
  PhaseDraft,
  PhasedTimerRecipe,
  QuickStartState,
  SimpleTimerRecipe,
  TimerMode,
  TimerRecipe,
  TimerRecipePhase,
} from '../types';
import { createId } from './session';

export const QUICK_START_FAVORITE_LIMIT = 5;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasExactKeys(
  value: Record<string, unknown>,
  expected: readonly string[],
): boolean {
  const keys = Object.keys(value);
  return (
    keys.length === expected.length &&
    keys.every((key) => expected.includes(key))
  );
}

function isValidMinutes(value: unknown): value is number {
  return (
    Number.isInteger(value) &&
    (value as number) >= 1 &&
    (value as number) <= 180
  );
}

function normalizeRecipePhase(value: unknown): TimerRecipePhase | null {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, ['name', 'durationMinutes']) ||
    typeof value.name !== 'string' ||
    !isValidMinutes(value.durationMinutes)
  ) {
    return null;
  }

  const name = value.name.trim();
  if (name.length < 1 || name.length > 20) return null;
  return { name, durationMinutes: value.durationMinutes };
}

function normalizePhases(value: unknown): TimerRecipePhase[] | null {
  if (!Array.isArray(value) || value.length < 2 || value.length > 6) {
    return null;
  }

  const phases: TimerRecipePhase[] = [];
  let totalMinutes = 0;
  for (const candidate of value) {
    const phase = normalizeRecipePhase(candidate);
    if (!phase) return null;
    phases.push(phase);
    totalMinutes += phase.durationMinutes;
  }
  return totalMinutes <= 180 ? phases : null;
}

function phaseSignature(phases: readonly TimerRecipePhase[]): string {
  return JSON.stringify(
    phases.map((phase) => [phase.name, phase.durationMinutes]),
  );
}

function normalizeFavorite(value: unknown): FavoritePhaseRecipe | null {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, ['id', 'phases']) ||
    typeof value.id !== 'string'
  ) {
    return null;
  }

  const id = value.id.trim();
  const phases = normalizePhases(value.phases);
  if (id.length === 0 || !phases) return null;
  return { id, phases };
}

export function createDefaultQuickStartState(): QuickStartState {
  return {
    version: 1,
    lastUsed: null,
    favoritePhases: [],
  };
}

export function normalizeTimerRecipe(value: unknown): TimerRecipe | null {
  if (!isRecord(value)) return null;

  if (value.mode === 'simple') {
    if (
      !hasExactKeys(value, ['mode', 'durationMinutes']) ||
      !isValidMinutes(value.durationMinutes)
    ) {
      return null;
    }
    return { mode: 'simple', durationMinutes: value.durationMinutes };
  }

  if (value.mode === 'phased') {
    if (!hasExactKeys(value, ['mode', 'phases'])) return null;
    const phases = normalizePhases(value.phases);
    return phases ? { mode: 'phased', phases } : null;
  }

  return null;
}

export function normalizeQuickStartState(
  value: unknown,
): QuickStartState | null {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, ['version', 'lastUsed', 'favoritePhases']) ||
    value.version !== 1 ||
    !Array.isArray(value.favoritePhases) ||
    value.favoritePhases.length > QUICK_START_FAVORITE_LIMIT
  ) {
    return null;
  }

  const lastUsed =
    value.lastUsed === null ? null : normalizeTimerRecipe(value.lastUsed);
  if (value.lastUsed !== null && !lastUsed) return null;

  const favoritePhases: FavoritePhaseRecipe[] = [];
  const ids = new Set<string>();
  const signatures = new Set<string>();
  for (const candidate of value.favoritePhases) {
    const favorite = normalizeFavorite(candidate);
    if (!favorite) return null;
    const signature = phaseSignature(favorite.phases);
    if (ids.has(favorite.id) || signatures.has(signature)) return null;
    ids.add(favorite.id);
    signatures.add(signature);
    favoritePhases.push(favorite);
  }

  return { version: 1, lastUsed, favoritePhases };
}

export function createSimpleTimerRecipe(
  durationMinutes: number,
): SimpleTimerRecipe | null {
  const recipe = normalizeTimerRecipe({ mode: 'simple', durationMinutes });
  return recipe?.mode === 'simple' ? recipe : null;
}

export function createPhasedTimerRecipe(
  drafts: readonly PhaseDraft[],
): PhasedTimerRecipe | null {
  if (!Array.isArray(drafts)) return null;
  const recipe = normalizeTimerRecipe({
    mode: 'phased',
    phases: drafts.map(({ name, durationMinutes }) => ({
      name,
      durationMinutes,
    })),
  });
  return recipe?.mode === 'phased' ? recipe : null;
}

export function createTimerRecipe(
  mode: TimerMode,
  durationMinutes: number,
  phaseDrafts: readonly PhaseDraft[] = [],
): TimerRecipe | null {
  return mode === 'simple'
    ? createSimpleTimerRecipe(durationMinutes)
    : createPhasedTimerRecipe(phaseDrafts);
}

function createDrafts(
  phases: readonly TimerRecipePhase[],
  idFactory: () => string,
): PhaseDraft[] | null {
  const drafts: PhaseDraft[] = [];
  const ids = new Set<string>();
  for (const phase of phases) {
    let id: string;
    try {
      id = idFactory().trim();
    } catch {
      return null;
    }
    if (id.length === 0 || ids.has(id)) return null;
    ids.add(id);
    drafts.push({
      id,
      name: phase.name,
      durationMinutes: phase.durationMinutes,
    });
  }
  return drafts;
}

export function phaseDraftsFromRecipe(
  recipe: TimerRecipe,
  idFactory: () => string = createId,
): PhaseDraft[] | null {
  const normalized = normalizeTimerRecipe(recipe);
  if (!normalized || normalized.mode !== 'phased') return null;
  return createDrafts(normalized.phases, idFactory);
}

export function createRepeatedPhaseDrafts(
  minutes: number,
  count: number,
  idFactory: () => string = createId,
): PhaseDraft[] | null {
  if (
    !isValidMinutes(minutes) ||
    !Number.isInteger(count) ||
    count < 2 ||
    count > 6 ||
    minutes * count > 180
  ) {
    return null;
  }
  const recipe = normalizeTimerRecipe({
    mode: 'phased',
    phases: Array.from({ length: count }, (_, index) => ({
      name: `${index + 1}セット目`,
      durationMinutes: minutes,
    })),
  });
  return recipe?.mode === 'phased'
    ? createDrafts(recipe.phases, idFactory)
    : null;
}

export function addFavoritePhaseRecipe(
  state: QuickStartState,
  recipe: TimerRecipe,
  idFactory: () => string = createId,
): QuickStartState {
  const normalizedState = normalizeQuickStartState(state);
  const normalizedRecipe = normalizeTimerRecipe(recipe);
  if (
    !normalizedState ||
    !normalizedRecipe ||
    normalizedRecipe.mode !== 'phased' ||
    normalizedState.favoritePhases.length >= QUICK_START_FAVORITE_LIMIT
  ) {
    return state;
  }

  const signature = phaseSignature(normalizedRecipe.phases);
  if (
    normalizedState.favoritePhases.some(
      (favorite) => phaseSignature(favorite.phases) === signature,
    )
  ) {
    return state;
  }

  let id: string;
  try {
    id = idFactory().trim();
  } catch {
    return state;
  }
  if (
    id.length === 0 ||
    normalizedState.favoritePhases.some((favorite) => favorite.id === id)
  ) {
    return state;
  }

  return {
    ...normalizedState,
    favoritePhases: [
      ...normalizedState.favoritePhases,
      { id, phases: normalizedRecipe.phases.map((phase) => ({ ...phase })) },
    ],
  };
}

export function removeFavoritePhaseRecipe(
  state: QuickStartState,
  id: string,
): QuickStartState {
  const normalizedState = normalizeQuickStartState(state);
  if (!normalizedState || typeof id !== 'string') return state;
  const targetId = id.trim();
  if (!normalizedState.favoritePhases.some((favorite) => favorite.id === targetId)) {
    return state;
  }
  return {
    ...normalizedState,
    favoritePhases: normalizedState.favoritePhases.filter(
      (favorite) => favorite.id !== targetId,
    ),
  };
}
