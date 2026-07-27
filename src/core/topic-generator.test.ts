import { describe, expect, it } from 'vitest';
import {
  buildTopicText,
  createDefaultTopicGeneratorState,
  parseTopicData,
  parseTopicGeneratorState,
  rerollAllTopicCategories,
  rerollTopicCategory,
  setTopicCategoryEnabled,
  setTopicCategoryLocked,
  TOPIC_CATEGORY_IDS,
  type TopicCategoryId,
  type TopicData,
  type TopicGeneratorState,
} from './topic-generator';

function topicData(
  itemOverrides: Partial<Record<TopicCategoryId, string[]>> = {},
): TopicData {
  const parsed = parseTopicData({
    schemaVersion: 1,
    locale: 'ja',
    categories: {
      subject: {
        label: '主役',
        items: itemOverrides.subject ?? ['魔法使い', '騎士'],
      },
      emotion: {
        label: '感情',
        items: itemOverrides.emotion ?? ['笑顔', '驚き'],
      },
      action: {
        label: '行動・状況',
        items: itemOverrides.action ?? ['雨宿り', '読書'],
      },
      setting: {
        label: '場所・時間',
        items: itemOverrides.setting ?? ['屋上', '図書館'],
      },
      motif: {
        label: 'モチーフ',
        items: itemOverrides.motif ?? ['月', '花束'],
      },
    },
  });
  if (!parsed) throw new Error('Test topic data must be valid.');
  return parsed;
}

function sequenceRandom(...samples: number[]): () => number {
  let index = 0;
  return () => samples[index++] ?? 0;
}

function withValues(
  state: TopicGeneratorState,
  values: Partial<Record<TopicCategoryId, string | null>>,
): TopicGeneratorState {
  return {
    ...state,
    categories: Object.fromEntries(
      TOPIC_CATEGORY_IDS.map((categoryId) => [
        categoryId,
        {
          ...state.categories[categoryId],
          value:
            categoryId in values
              ? (values[categoryId] ?? null)
              : state.categories[categoryId].value,
        },
      ]),
    ) as TopicGeneratorState['categories'],
  };
}

describe('お題データ検証', () => {
  it('5カテゴリを持つ有効データを正規化して読み込む', () => {
    const parsed = parseTopicData({
      schemaVersion: 1,
      locale: 'ja',
      categories: {
        subject: { label: ' 主役 ', items: [' 魔法使い ', '魔法使い', '騎士'] },
        emotion: { label: '感情', items: ['笑顔'] },
        action: { label: '行動', items: ['雨宿り'] },
        setting: { label: '場所', items: ['屋上'] },
        motif: { label: 'モチーフ', items: ['月'] },
      },
    });

    expect(parsed?.categories.subject.label).toBe('主役');
    expect(parsed?.categories.subject.items).toEqual(['魔法使い', '騎士']);
  });

  it('カテゴリ欠損、空配列、未知バージョンを拒否する', () => {
    expect(parseTopicData({ schemaVersion: 2 })).toBeNull();
    expect(
      parseTopicData({
        schemaVersion: 1,
        locale: 'ja',
        categories: {},
      }),
    ).toBeNull();
    expect(
      parseTopicData({
        ...topicData(),
        categories: {
          ...topicData().categories,
          motif: { label: 'モチーフ', items: [] },
        },
      }),
    ).toBeNull();
  });

  it('HTMLに見える項目も実行せず単なる文字列として保持する', () => {
    const parsed = topicData({ subject: ['<script>alert(1)</script>'] });
    expect(parsed.categories.subject.items[0]).toBe(
      '<script>alert(1)</script>',
    );
  });
});

describe('お題メーカー状態', () => {
  it('主役・感情・行動だけを既定で有効にする', () => {
    const state = createDefaultTopicGeneratorState();
    expect(
      Object.fromEntries(
        TOPIC_CATEGORY_IDS.map((categoryId) => [
          categoryId,
          state.categories[categoryId].enabled,
        ]),
      ),
    ).toEqual({
      subject: true,
      emotion: true,
      action: true,
      setting: false,
      motif: false,
    });
  });

  it('使用状態を元状態を変更せず更新する', () => {
    const state = createDefaultTopicGeneratorState();
    const updated = setTopicCategoryEnabled(state, 'setting', true);
    expect(updated).not.toBe(state);
    expect(updated.categories.setting.enabled).toBe(true);
    expect(state.categories.setting.enabled).toBe(false);
  });

  it('結果がないカテゴリはロックしない', () => {
    const state = createDefaultTopicGeneratorState();
    expect(setTopicCategoryLocked(state, 'subject', true)).toBe(state);
  });

  it('保存状態を検証し、ロック済み空結果を拒否する', () => {
    const state = withValues(createDefaultTopicGeneratorState(), {
      subject: '魔法使い',
    });
    const locked = setTopicCategoryLocked(state, 'subject', true);
    expect(parseTopicGeneratorState(locked)).toEqual(locked);
    expect(
      parseTopicGeneratorState({
        ...locked,
        categories: {
          ...locked.categories,
          emotion: {
            ...locked.categories.emotion,
            locked: true,
            value: null,
          },
        },
      }),
    ).toBeNull();
  });
});

describe('再抽選', () => {
  it('全体再抽選で有効カテゴリだけに結果を入れる', () => {
    const result = rerollAllTopicCategories(
      topicData(),
      createDefaultTopicGeneratorState(),
      () => 0,
    );
    expect(result.status).toBe('updated');
    expect(result.state.categories.subject.value).toBe('魔法使い');
    expect(result.state.categories.emotion.value).toBe('笑顔');
    expect(result.state.categories.action.value).toBe('雨宿り');
    expect(result.state.categories.setting.value).toBeNull();
    expect(result.state.categories.motif.value).toBeNull();
  });

  it('候補が複数なら直前と同じ結果を避ける', () => {
    const state = withValues(createDefaultTopicGeneratorState(), {
      subject: '魔法使い',
    });
    const result = rerollTopicCategory(
      topicData(),
      state,
      'subject',
      () => 0,
    );
    expect(result.state.categories.subject.value).toBe('騎士');
  });

  it('候補が1件だけなら直前と同じ結果を許容する', () => {
    const state = withValues(createDefaultTopicGeneratorState(), {
      subject: '魔法使い',
    });
    const result = rerollTopicCategory(
      topicData({ subject: ['魔法使い'] }),
      state,
      'subject',
      () => 0.8,
    );
    expect(result.status).toBe('updated');
    expect(result.changedCategoryIds).toEqual([]);
    expect(result.state.categories.subject.value).toBe('魔法使い');
  });

  it('他の使用中カテゴリと同じ語を候補から外す', () => {
    const state = withValues(createDefaultTopicGeneratorState(), {
      emotion: '共通語',
    });
    const result = rerollTopicCategory(
      topicData({ subject: ['共通語', '固有語'], emotion: ['共通語'] }),
      state,
      'subject',
      () => 0,
    );
    expect(result.state.categories.subject.value).toBe('固有語');
  });

  it('全体再抽選でもカテゴリ間の重複を順番に避ける', () => {
    const result = rerollAllTopicCategories(
      topicData({
        subject: ['共通語', '主役語'],
        emotion: ['共通語', '感情語'],
        action: ['共通語', '行動語'],
      }),
      createDefaultTopicGeneratorState(),
      () => 0,
    );
    const values = [
      result.state.categories.subject.value,
      result.state.categories.emotion.value,
      result.state.categories.action.value,
    ];
    expect(new Set(values).size).toBe(3);
  });

  it('ロック中カテゴリを保持して未ロックカテゴリだけ再抽選する', () => {
    let state = withValues(createDefaultTopicGeneratorState(), {
      subject: '魔法使い',
      emotion: '笑顔',
      action: '雨宿り',
    });
    state = setTopicCategoryLocked(state, 'subject', true);
    const result = rerollAllTopicCategories(
      topicData(),
      state,
      sequenceRandom(0, 0),
    );
    expect(result.state.categories.subject.value).toBe('魔法使い');
    expect(result.changedCategoryIds).not.toContain('subject');
    expect(result.state.categories.emotion.value).toBe('驚き');
    expect(result.state.categories.action.value).toBe('読書');
  });

  it('使用中カテゴリがすべてロック中なら通知可能な状態を返す', () => {
    let state = withValues(createDefaultTopicGeneratorState(), {
      subject: '魔法使い',
      emotion: '笑顔',
      action: '雨宿り',
    });
    for (const categoryId of ['subject', 'emotion', 'action'] as const) {
      state = setTopicCategoryLocked(state, categoryId, true);
    }
    const result = rerollAllTopicCategories(topicData(), state, () => 0);
    expect(result.status).toBe('all-locked');
    expect(result.state).toBe(state);
  });

  it('使用中カテゴリが0件なら理由を表す状態を返す', () => {
    let state = createDefaultTopicGeneratorState();
    for (const categoryId of TOPIC_CATEGORY_IDS) {
      state = setTopicCategoryEnabled(state, categoryId, false);
    }
    const result = rerollAllTopicCategories(topicData(), state, () => 0);
    expect(result.status).toBe('no-enabled-categories');
    expect(result.changedCategoryIds).toEqual([]);
  });

  it('無効またはロック中カテゴリの個別再抽選を拒否する', () => {
    const initial = createDefaultTopicGeneratorState();
    expect(
      rerollTopicCategory(topicData(), initial, 'setting').status,
    ).toBe('category-disabled');

    const valued = withValues(initial, { subject: '魔法使い' });
    const locked = setTopicCategoryLocked(valued, 'subject', true);
    expect(
      rerollTopicCategory(topicData(), locked, 'subject').status,
    ).toBe('category-locked');
  });
});

describe('お題文字列', () => {
  it('カテゴリ順に全角スラッシュで連結する', () => {
    let state = withValues(createDefaultTopicGeneratorState(), {
      subject: '魔法使い',
      emotion: '照れ',
      action: '雨宿り',
      setting: '雨の駅',
      motif: '赤い糸',
    });
    state = setTopicCategoryEnabled(state, 'setting', true);
    state = setTopicCategoryEnabled(state, 'motif', true);
    expect(buildTopicText(state)).toEqual({
      text: '魔法使い／照れ／雨宿り／雨の駅／赤い糸',
      includedCategoryIds: [
        'subject',
        'emotion',
        'action',
        'setting',
        'motif',
      ],
      omittedCategoryIds: [],
    });
  });

  it('100文字を超える場合は末尾カテゴリを語の途中で切らず省略する', () => {
    let state = withValues(createDefaultTopicGeneratorState(), {
      subject: '主'.repeat(40),
      emotion: '感'.repeat(40),
      action: '行'.repeat(40),
    });
    const result = buildTopicText(state, 100);
    expect(result.text).toBe(`${'主'.repeat(40)}／${'感'.repeat(40)}`);
    expect(result.text.length).toBeLessThanOrEqual(100);
    expect(result.omittedCategoryIds).toEqual(['action']);
  });

  it('上限0ではカテゴリ値を切らず空文字へする', () => {
    const state = withValues(createDefaultTopicGeneratorState(), {
      subject: '魔法使い',
    });
    expect(buildTopicText(state, 0)).toEqual({
      text: '',
      includedCategoryIds: [],
      omittedCategoryIds: ['subject'],
    });
  });
});
