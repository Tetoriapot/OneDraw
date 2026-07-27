export const TOPIC_CATEGORY_IDS = [
  'subject',
  'emotion',
  'action',
  'setting',
  'motif',
] as const;

export type TopicCategoryId = (typeof TOPIC_CATEGORY_IDS)[number];

export interface TopicCategoryData {
  label: string;
  items: string[];
}

export interface TopicData {
  schemaVersion: 1;
  locale: 'ja';
  categories: Record<TopicCategoryId, TopicCategoryData>;
}

export interface TopicCategoryState {
  enabled: boolean;
  locked: boolean;
  value: string | null;
}

export interface TopicGeneratorState {
  version: 1;
  categories: Record<TopicCategoryId, TopicCategoryState>;
}

export type TopicGeneratorStatus =
  | 'updated'
  | 'no-enabled-categories'
  | 'all-locked'
  | 'category-disabled'
  | 'category-locked';

export interface TopicRerollResult {
  state: TopicGeneratorState;
  status: TopicGeneratorStatus;
  changedCategoryIds: TopicCategoryId[];
}

export interface TopicTextResult {
  text: string;
  includedCategoryIds: TopicCategoryId[];
  omittedCategoryIds: TopicCategoryId[];
}

export type TopicRandomSource = () => number;

export const DEFAULT_TOPIC_CATEGORY_ENABLED: Readonly<
  Record<TopicCategoryId, boolean>
> = Object.freeze({
  subject: true,
  emotion: true,
  action: true,
  setting: false,
  motif: false,
});

const MAX_LABEL_LENGTH = 40;
const MAX_ITEM_LENGTH = 100;
const MAX_ITEMS_PER_CATEGORY = 500;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasExactCategoryKeys(value: Record<string, unknown>): boolean {
  const keys = Object.keys(value);
  return (
    keys.length === TOPIC_CATEGORY_IDS.length &&
    TOPIC_CATEGORY_IDS.every((categoryId) =>
      Object.prototype.hasOwnProperty.call(value, categoryId),
    )
  );
}

function normalizedNonEmptyString(
  value: unknown,
  maximumLength: number,
): string | null {
  if (typeof value !== 'string') return null;
  const normalized = value.trim();
  if (normalized.length === 0 || normalized.length > maximumLength) return null;
  return normalized;
}

/**
 * Validates untrusted topic JSON and returns a detached, normalized copy.
 */
export function parseTopicData(value: unknown): TopicData | null {
  try {
    if (
      !isRecord(value) ||
      value.schemaVersion !== 1 ||
      value.locale !== 'ja' ||
      !isRecord(value.categories) ||
      !hasExactCategoryKeys(value.categories)
    ) {
      return null;
    }

    const categories = {} as Record<TopicCategoryId, TopicCategoryData>;

    for (const categoryId of TOPIC_CATEGORY_IDS) {
      const candidate = value.categories[categoryId];
      if (!isRecord(candidate) || !Array.isArray(candidate.items)) return null;

      const label = normalizedNonEmptyString(
        candidate.label,
        MAX_LABEL_LENGTH,
      );
      if (
        label === null ||
        candidate.items.length === 0 ||
        candidate.items.length > MAX_ITEMS_PER_CATEGORY
      ) {
        return null;
      }

      const normalizedItems: string[] = [];
      const seenItems = new Set<string>();
      for (const item of candidate.items) {
        const normalizedItem = normalizedNonEmptyString(item, MAX_ITEM_LENGTH);
        if (normalizedItem === null) return null;
        if (!seenItems.has(normalizedItem)) {
          seenItems.add(normalizedItem);
          normalizedItems.push(normalizedItem);
        }
      }
      if (normalizedItems.length === 0) return null;

      categories[categoryId] = {
        label,
        items: normalizedItems,
      };
    }

    return {
      schemaVersion: 1,
      locale: 'ja',
      categories,
    };
  } catch {
    return null;
  }
}

export function createDefaultTopicGeneratorState(): TopicGeneratorState {
  const categories = {} as Record<TopicCategoryId, TopicCategoryState>;
  for (const categoryId of TOPIC_CATEGORY_IDS) {
    categories[categoryId] = {
      enabled: DEFAULT_TOPIC_CATEGORY_ENABLED[categoryId],
      locked: false,
      value: null,
    };
  }
  return { version: 1, categories };
}

/**
 * Validates persisted generator state without requiring old results to remain
 * present in the latest bundled topic data.
 */
export function parseTopicGeneratorState(
  value: unknown,
): TopicGeneratorState | null {
  try {
    if (
      !isRecord(value) ||
      value.version !== 1 ||
      !isRecord(value.categories) ||
      !hasExactCategoryKeys(value.categories)
    ) {
      return null;
    }

    const categories = {} as Record<TopicCategoryId, TopicCategoryState>;
    for (const categoryId of TOPIC_CATEGORY_IDS) {
      const candidate = value.categories[categoryId];
      if (
        !isRecord(candidate) ||
        typeof candidate.enabled !== 'boolean' ||
        typeof candidate.locked !== 'boolean'
      ) {
        return null;
      }

      const storedValue =
        candidate.value === null
          ? null
          : normalizedNonEmptyString(candidate.value, MAX_ITEM_LENGTH);
      if (
        (candidate.value !== null && storedValue === null) ||
        (candidate.locked && storedValue === null)
      ) {
        return null;
      }

      categories[categoryId] = {
        enabled: candidate.enabled,
        locked: candidate.locked,
        value: storedValue,
      };
    }

    return { version: 1, categories };
  } catch {
    return null;
  }
}

export function setTopicCategoryEnabled(
  state: TopicGeneratorState,
  categoryId: TopicCategoryId,
  enabled: boolean,
): TopicGeneratorState {
  if (state.categories[categoryId].enabled === enabled) return state;
  return replaceCategoryState(state, categoryId, {
    ...state.categories[categoryId],
    enabled,
  });
}

export function setTopicCategoryLocked(
  state: TopicGeneratorState,
  categoryId: TopicCategoryId,
  locked: boolean,
): TopicGeneratorState {
  const category = state.categories[categoryId];
  if ((locked && category.value === null) || category.locked === locked) {
    return state;
  }
  return replaceCategoryState(state, categoryId, {
    ...category,
    locked,
  });
}

export function getEnabledTopicCategoryIds(
  state: TopicGeneratorState,
): TopicCategoryId[] {
  return TOPIC_CATEGORY_IDS.filter(
    (categoryId) => state.categories[categoryId].enabled,
  );
}

export function rerollTopicCategory(
  data: TopicData,
  state: TopicGeneratorState,
  categoryId: TopicCategoryId,
  random: TopicRandomSource = Math.random,
): TopicRerollResult {
  const categoryState = state.categories[categoryId];
  if (!categoryState.enabled) {
    return unchangedResult(state, 'category-disabled');
  }
  if (categoryState.locked) {
    return unchangedResult(state, 'category-locked');
  }

  const otherSelectedValues = new Set(
    TOPIC_CATEGORY_IDS.filter(
      (otherId) =>
        otherId !== categoryId && state.categories[otherId].enabled,
    )
      .map((otherId) => state.categories[otherId].value)
      .filter((item): item is string => item !== null),
  );

  const items = data.categories[categoryId].items;
  let candidates = items.filter((item) => !otherSelectedValues.has(item));
  if (candidates.length === 0) candidates = items;

  const withoutPrevious = candidates.filter(
    (item) => item !== categoryState.value,
  );
  if (withoutPrevious.length > 0) candidates = withoutPrevious;

  const nextValue = candidates[randomIndex(candidates.length, random)];
  if (nextValue === undefined) return unchangedResult(state, 'updated');

  const nextState = replaceCategoryState(state, categoryId, {
    ...categoryState,
    value: nextValue,
  });

  return {
    state: nextState,
    status: 'updated',
    changedCategoryIds:
      nextValue === categoryState.value ? [] : [categoryId],
  };
}

export function rerollAllTopicCategories(
  data: TopicData,
  state: TopicGeneratorState,
  random: TopicRandomSource = Math.random,
): TopicRerollResult {
  const enabledCategoryIds = getEnabledTopicCategoryIds(state);
  if (enabledCategoryIds.length === 0) {
    return unchangedResult(state, 'no-enabled-categories');
  }

  const rerollableCategoryIds = enabledCategoryIds.filter(
    (categoryId) => !state.categories[categoryId].locked,
  );
  if (rerollableCategoryIds.length === 0) {
    return unchangedResult(state, 'all-locked');
  }

  let nextState = state;
  const changedCategoryIds: TopicCategoryId[] = [];
  for (const categoryId of rerollableCategoryIds) {
    const result = rerollTopicCategory(data, nextState, categoryId, random);
    nextState = result.state;
    changedCategoryIds.push(...result.changedCategoryIds);
  }

  return {
    state: nextState,
    status: 'updated',
    changedCategoryIds,
  };
}

/**
 * Builds the input value in canonical category order. If it is too long,
 * complete trailing category values are omitted; individual values are never
 * sliced.
 */
export function buildTopicText(
  state: TopicGeneratorState,
  maximumLength = 100,
): TopicTextResult {
  const safeMaximumLength = Math.max(0, Math.floor(maximumLength));
  const selected = TOPIC_CATEGORY_IDS.flatMap((categoryId) => {
    const category = state.categories[categoryId];
    return category.enabled && category.value !== null
      ? [{ categoryId, value: category.value }]
      : [];
  });

  const included = [...selected];
  const omittedCategoryIds: TopicCategoryId[] = [];
  while (
    included.length > 0 &&
    included.map(({ value }) => value).join('／').length > safeMaximumLength
  ) {
    const removed = included.pop();
    if (removed) omittedCategoryIds.unshift(removed.categoryId);
  }

  return {
    text: included.map(({ value }) => value).join('／'),
    includedCategoryIds: included.map(({ categoryId }) => categoryId),
    omittedCategoryIds,
  };
}

function replaceCategoryState(
  state: TopicGeneratorState,
  categoryId: TopicCategoryId,
  category: TopicCategoryState,
): TopicGeneratorState {
  return {
    ...state,
    categories: {
      ...state.categories,
      [categoryId]: category,
    },
  };
}

function unchangedResult(
  state: TopicGeneratorState,
  status: Exclude<TopicGeneratorStatus, 'updated'> | 'updated',
): TopicRerollResult {
  return {
    state,
    status,
    changedCategoryIds: [],
  };
}

function randomIndex(length: number, random: TopicRandomSource): number {
  if (length <= 1) return 0;
  const sample = random();
  const normalized = Number.isFinite(sample)
    ? Math.min(1 - Number.EPSILON, Math.max(0, sample))
    : 0;
  return Math.floor(normalized * length);
}
