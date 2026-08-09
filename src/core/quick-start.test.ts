import { describe, expect, it } from 'vitest';
import type {
  PhaseDraft,
  PhasedTimerRecipe,
  QuickStartState,
} from '../types';
import {
  addFavoritePhaseRecipe,
  createDefaultQuickStartState,
  createPhasedTimerRecipe,
  createRepeatedPhaseDrafts,
  createSimpleTimerRecipe,
  createTimerRecipe,
  normalizeQuickStartState,
  normalizeTimerRecipe,
  phaseDraftsFromRecipe,
  QUICK_START_FAVORITE_LIMIT,
  removeFavoritePhaseRecipe,
} from './quick-start';

function sequentialIds(prefix = 'id'): () => string {
  let index = 0;
  return () => `${prefix}-${++index}`;
}

function phaseRecipe(
  suffix = '',
  firstMinutes = 5,
): PhasedTimerRecipe {
  return {
    mode: 'phased',
    phases: [
      { name: `ラフ${suffix}`, durationMinutes: firstMinutes },
      { name: `仕上げ${suffix}`, durationMinutes: 10 },
    ],
  };
}

describe('クイック開始の既定状態と正規化', () => {
  it('変更可能な値を共有しない既定状態を毎回作る', () => {
    const first = createDefaultQuickStartState();
    const second = createDefaultQuickStartState();

    expect(first).toEqual({ version: 1, lastUsed: null, favoritePhases: [] });
    expect(first).not.toBe(second);
    expect(first.favoritePhases).not.toBe(second.favoritePhases);
  });

  it.each([1, 5, 10, 15, 180])(
    '通常レシピの%d分を受け入れる',
    (durationMinutes) => {
      expect(
        normalizeTimerRecipe({ mode: 'simple', durationMinutes }),
      ).toEqual({ mode: 'simple', durationMinutes });
    },
  );

  it.each([0, 181, 1.5, Number.NaN, Number.POSITIVE_INFINITY])(
    '通常レシピの不正な時間%sを拒否する',
    (durationMinutes) => {
      expect(
        normalizeTimerRecipe({ mode: 'simple', durationMinutes }),
      ).toBeNull();
    },
  );

  it('未知フィールドを含むレシピを厳格に拒否する', () => {
    expect(
      normalizeTimerRecipe({
        mode: 'simple',
        durationMinutes: 5,
        topic: '引き継がない',
      }),
    ).toBeNull();
    expect(
      normalizeTimerRecipe({
        mode: 'phased',
        phases: [
          { name: 'ラフ', durationMinutes: 5, id: 'old-id' },
          { name: '仕上げ', durationMinutes: 5 },
        ],
      }),
    ).toBeNull();
  });

  it('工程名をトリムして有効な工程レシピを複製する', () => {
    const source = {
      mode: 'phased',
      phases: [
        { name: '  ラフ  ', durationMinutes: 5 },
        { name: '仕上げ', durationMinutes: 10 },
      ],
    };
    const normalized = normalizeTimerRecipe(source);

    expect(normalized).toEqual(phaseRecipe());
    expect(normalized).not.toBe(source);
    if (normalized?.mode === 'phased') {
      expect(normalized.phases).not.toBe(source.phases);
    }
    expect(source.phases[0]?.name).toBe('  ラフ  ');
  });

  it('工程の件数・名前・時間・合計上限を検証する', () => {
    expect(
      normalizeTimerRecipe({
        mode: 'phased',
        phases: [{ name: '1つだけ', durationMinutes: 5 }],
      }),
    ).toBeNull();
    expect(
      normalizeTimerRecipe({
        mode: 'phased',
        phases: Array.from({ length: 7 }, (_, index) => ({
          name: `工程${index}`,
          durationMinutes: 1,
        })),
      }),
    ).toBeNull();
    expect(
      normalizeTimerRecipe({
        mode: 'phased',
        phases: [
          { name: ' ', durationMinutes: 5 },
          { name: 'x'.repeat(21), durationMinutes: 5 },
        ],
      }),
    ).toBeNull();
    expect(
      normalizeTimerRecipe({
        mode: 'phased',
        phases: [
          { name: '前半', durationMinutes: 100 },
          { name: '後半', durationMinutes: 81 },
        ],
      }),
    ).toBeNull();
  });

  it('QuickStartStateを厳格に検証し、入れ子も複製する', () => {
    const source: QuickStartState = {
      version: 1,
      lastUsed: { mode: 'simple', durationMinutes: 10 },
      favoritePhases: [{ id: ' favorite ', phases: phaseRecipe().phases }],
    };
    const normalized = normalizeQuickStartState(source);

    expect(normalized).toEqual({
      version: 1,
      lastUsed: { mode: 'simple', durationMinutes: 10 },
      favoritePhases: [{ id: 'favorite', phases: phaseRecipe().phases }],
    });
    expect(normalized).not.toBe(source);
    expect(normalized?.favoritePhases).not.toBe(source.favoritePhases);
    expect(normalized?.favoritePhases[0]?.phases).not.toBe(
      source.favoritePhases[0]?.phases,
    );
  });

  it('不正状態、上限超過、ID重複、同一工程重複を拒否する', () => {
    const favorites = Array.from(
      { length: QUICK_START_FAVORITE_LIMIT + 1 },
      (_, index) => ({ id: `f-${index}`, phases: phaseRecipe(String(index)).phases }),
    );
    expect(
      normalizeQuickStartState({
        version: 1,
        lastUsed: null,
        favoritePhases: favorites,
      }),
    ).toBeNull();
    expect(
      normalizeQuickStartState({
        version: 1,
        lastUsed: { mode: 'simple', durationMinutes: 0 },
        favoritePhases: [],
      }),
    ).toBeNull();
    expect(
      normalizeQuickStartState({
        version: 1,
        lastUsed: null,
        favoritePhases: [
          { id: 'same', phases: phaseRecipe('a').phases },
          { id: 'same', phases: phaseRecipe('b').phases },
        ],
      }),
    ).toBeNull();
    expect(
      normalizeQuickStartState({
        version: 1,
        lastUsed: null,
        favoritePhases: [
          { id: 'one', phases: phaseRecipe().phases },
          { id: 'two', phases: phaseRecipe().phases },
        ],
      }),
    ).toBeNull();
    expect(
      normalizeQuickStartState({
        version: 1,
        lastUsed: null,
        favoritePhases: [],
        extra: true,
      }),
    ).toBeNull();
  });
});

describe('現在値と工程ドラフトの変換', () => {
  const drafts: PhaseDraft[] = [
    { id: 'old-a', name: '  ラフ ', durationMinutes: 5 },
    { id: 'old-b', name: '仕上げ', durationMinutes: 10 },
  ];

  it('通常・工程の現在値から保存用レシピを作る', () => {
    expect(createSimpleTimerRecipe(15)).toEqual({
      mode: 'simple',
      durationMinutes: 15,
    });
    expect(createSimpleTimerRecipe(0)).toBeNull();
    expect(createPhasedTimerRecipe(drafts)).toEqual(phaseRecipe());
    expect(createTimerRecipe('simple', 5, drafts)).toEqual({
      mode: 'simple',
      durationMinutes: 5,
    });
    expect(createTimerRecipe('phased', 999, drafts)).toEqual(phaseRecipe());
  });

  it('レシピから進捗を持たない新IDのPhaseDraftを作る', () => {
    const ids = sequentialIds('new');
    const first = phaseDraftsFromRecipe(phaseRecipe(), ids);
    const second = phaseDraftsFromRecipe(phaseRecipe(), ids);

    expect(first).toEqual([
      { id: 'new-1', name: 'ラフ', durationMinutes: 5 },
      { id: 'new-2', name: '仕上げ', durationMinutes: 10 },
    ]);
    expect(second?.map((draft) => draft.id)).toEqual(['new-3', 'new-4']);
    expect(phaseDraftsFromRecipe({ mode: 'simple', durationMinutes: 5 })).toBeNull();
    expect(phaseDraftsFromRecipe(phaseRecipe(), () => 'duplicate')).toBeNull();
  });

  it.each([
    [5, 3],
    [10, 3],
    [15, 2],
  ] as const)('%d分×%dセットの反復工程を作る', (minutes, count) => {
    const drafts = createRepeatedPhaseDrafts(
      minutes,
      count,
      sequentialIds('repeat'),
    );

    expect(drafts).toHaveLength(count);
    expect(drafts?.map((draft) => draft.durationMinutes)).toEqual(
      Array(count).fill(minutes),
    );
    expect(drafts?.map((draft) => draft.name)).toEqual(
      Array.from({ length: count }, (_, index) => `${index + 1}セット目`),
    );
    expect(new Set(drafts?.map((draft) => draft.id)).size).toBe(count);
  });

  it('反復工程にも通常の工程制約を適用する', () => {
    expect(createRepeatedPhaseDrafts(5, 1)).toBeNull();
    expect(createRepeatedPhaseDrafts(5, 7)).toBeNull();
    expect(createRepeatedPhaseDrafts(5, 1_000_000_000)).toBeNull();
    expect(createRepeatedPhaseDrafts(0, 3)).toBeNull();
    expect(createRepeatedPhaseDrafts(1.5, 3)).toBeNull();
    expect(createRepeatedPhaseDrafts(60, 4)).toBeNull();
  });
});

describe('お気に入り工程', () => {
  it('工程を追加・削除し、入力状態を変更しない', () => {
    const state = createDefaultQuickStartState();
    const added = addFavoritePhaseRecipe(state, phaseRecipe(), () => 'favorite-1');

    expect(state.favoritePhases).toEqual([]);
    expect(added.favoritePhases).toEqual([
      { id: 'favorite-1', phases: phaseRecipe().phases },
    ]);
    const removed = removeFavoritePhaseRecipe(added, 'favorite-1');
    expect(removed.favoritePhases).toEqual([]);
    expect(added.favoritePhases).toHaveLength(1);
  });

  it('同じ並びの工程を重複追加しない', () => {
    const once = addFavoritePhaseRecipe(
      createDefaultQuickStartState(),
      phaseRecipe(),
      () => 'first',
    );
    const duplicate = addFavoritePhaseRecipe(
      once,
      {
        mode: 'phased',
        phases: [
          { name: ' ラフ ', durationMinutes: 5 },
          { name: '仕上げ', durationMinutes: 10 },
        ],
      },
      () => 'second',
    );

    expect(duplicate).toBe(once);
    expect(duplicate.favoritePhases).toHaveLength(1);
  });

  it('最大5件、工程レシピのみ、重複しないIDだけを追加する', () => {
    let state = createDefaultQuickStartState();
    for (let index = 0; index < QUICK_START_FAVORITE_LIMIT; index += 1) {
      state = addFavoritePhaseRecipe(
        state,
        phaseRecipe(String(index)),
        () => `favorite-${index}`,
      );
    }
    expect(state.favoritePhases).toHaveLength(QUICK_START_FAVORITE_LIMIT);

    const overLimit = addFavoritePhaseRecipe(
      state,
      phaseRecipe('over'),
      () => 'favorite-over',
    );
    expect(overLimit).toBe(state);

    const simple = addFavoritePhaseRecipe(
      createDefaultQuickStartState(),
      { mode: 'simple', durationMinutes: 5 },
      () => 'simple',
    );
    expect(simple.favoritePhases).toEqual([]);

    const duplicateId = addFavoritePhaseRecipe(
      state,
      phaseRecipe('another'),
      () => 'favorite-0',
    );
    expect(duplicateId).toBe(state);
  });

  it('存在しないお気に入りの削除は状態を変更しない', () => {
    const state = createDefaultQuickStartState();
    expect(removeFavoritePhaseRecipe(state, 'missing')).toBe(state);
  });
});
