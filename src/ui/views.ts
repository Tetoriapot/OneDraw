import {
  AMBIENT_SOUND_VALUES,
  type ActiveSession,
  type AmbientSound,
  type Settings,
  type TimerMode,
} from '../types';
import {
  getCurrentPhase,
  getPhaseProgressPercent,
  getPhaseRemainingMs,
} from '../core/phase-engine';
import {
  formatCalmRemainingTime,
  formatEndTime,
  formatRemainingTime,
  getProgressPercent,
  getRemainingMs,
} from '../core/timer';

const AMBIENT_SOUND_LABELS = {
  rain: '雨音',
  waves: '波音',
  stream: 'せせらぎ',
  wind: '風音',
  'pink-noise': 'ピンクノイズ',
  'brown-noise': 'ブラウンノイズ',
} as const satisfies Record<AmbientSound, string>;

function brandMarkup(interactive = true): string {
  if (!interactive) {
    return `
      <div class="brand" aria-label="OneDraw">
        <span class="brand-mark" aria-hidden="true"><span></span></span>
        <span>OneDraw</span>
      </div>
    `;
  }

  return `
    <a class="brand" href="#" data-action="home" aria-label="OneDraw 開始画面へ">
      <span class="brand-mark" aria-hidden="true"><span></span></span>
      <span>OneDraw</span>
    </a>
  `;
}

export interface StartViewOptions {
  hasLastSetup: boolean;
  favoritePhaseCount: number;
}

function durationPresetButtons(
  minutesList: readonly number[],
  selectedDuration: number,
): string {
  return minutesList
    .map(
      (minutes) => `
        <button
          class="preset-button"
          type="button"
          data-duration="${minutes}"
          aria-pressed="${selectedDuration === minutes}"
        >
          <span class="preset-label">
            <strong>${minutes}</strong><span class="preset-unit">分</span>
          </span>
        </button>
      `,
    )
    .join('');
}

export function startView(
  selectedDuration: number,
  historyCount: number,
  timerMode: TimerMode,
  options: StartViewOptions = {
    hasLastSetup: false,
    favoritePhaseCount: 0,
  },
): string {
  const customDuration = [5, 10, 15, 30, 60, 90].includes(selectedDuration)
    ? ''
    : String(selectedDuration);
  const phased = timerMode === 'phased';

  return `
    <div class="ambient ambient-one" aria-hidden="true"></div>
    <div class="ambient ambient-two" aria-hidden="true"></div>
    <header class="app-header">
      ${brandMarkup()}
      <button class="header-button" id="open-settings" type="button">
        <span aria-hidden="true">☼</span>
        <span>設定</span>
      </button>
    </header>

    <main class="start-layout" id="main-content">
      <section class="hero" aria-labelledby="start-title">
        <p class="eyebrow">Your quiet drawing room</p>
        <h1 id="start-title"><span>少しだけ、</span><br />描くことに集中する。</h1>
        <p>お題と時間を決めたら、静かな作業時間のはじまりです。</p>
      </section>

      <form class="start-card" id="start-form" novalidate>
        <div class="field">
          <div class="label-row">
            <label for="topic">今日は何を描く？ <span>任意</span></label>
            <output id="topic-count" for="topic">0 / 100</output>
          </div>
          <input
            class="text-input"
            id="topic"
            name="topic"
            type="text"
            maxlength="100"
            autocomplete="off"
            placeholder="例：夏祭りで待ち合わせ"
          />
          <button class="inline-link" id="open-topic-maker" type="button">
            お題に迷ったら
          </button>
          <p class="field-error" id="topic-error" role="alert" hidden></p>
        </div>

        <fieldset class="field mode-field">
          <legend>タイマーの使い方</legend>
          <div class="mode-segments">
            <label>
              <input type="radio" name="timer-mode" value="simple" ${phased ? '' : 'checked'} />
              <span>通常</span>
            </label>
            <label>
              <input type="radio" name="timer-mode" value="phased" ${phased ? 'checked' : ''} />
              <span>工程に分ける</span>
            </label>
          </div>
        </fieldset>

        <section class="quick-start-panel" aria-labelledby="quick-start-title">
          <div class="quick-start-heading">
            <div>
              <h2 id="quick-start-title">クイック開始</h2>
              <p>以前の配分や短い反復を、開始前に呼び出せます。</p>
            </div>
            <button
              class="secondary-button compact-button"
              id="restore-last-setup"
              type="button"
              ${options.hasLastSetup ? '' : 'disabled'}
            >前回設定</button>
          </div>
          <details class="repeat-presets">
            <summary id="repeat-presets-label">短時間反復</summary>
            <div class="repeat-preset-actions" role="group" aria-labelledby="repeat-presets-label">
              <button type="button" data-repeat-minutes="5" data-repeat-count="3">5分 × 3回</button>
              <button type="button" data-repeat-minutes="10" data-repeat-count="3">10分 × 3回</button>
              <button type="button" data-repeat-minutes="15" data-repeat-count="2">15分 × 2回</button>
            </div>
          </details>
        </section>

        <div id="simple-timer-settings" ${phased ? 'hidden' : ''}>
          <fieldset class="field time-field">
            <legend>集中する時間</legend>
            <div class="duration-group">
              <p class="duration-group-label" id="short-duration-label">短時間</p>
              <div class="presets" role="group" aria-labelledby="short-duration-label">
                ${durationPresetButtons([5, 10, 15], selectedDuration)}
              </div>
            </div>
            <div class="duration-group">
              <p class="duration-group-label" id="regular-duration-label">いつもの時間</p>
              <div class="presets" role="group" aria-labelledby="regular-duration-label">
                ${durationPresetButtons([30, 60, 90], selectedDuration)}
              </div>
            </div>
            <div class="custom-time">
              <label for="custom-duration">好きな時間を指定</label>
              <div class="number-wrap">
                <input
                  id="custom-duration"
                  name="custom-duration"
                  type="text"
                  inputmode="numeric"
                  autocomplete="off"
                  value="${customDuration}"
                  aria-describedby="duration-hint duration-error"
                  placeholder="1〜180"
                />
                <span>分</span>
              </div>
              <p class="field-hint" id="duration-hint">1〜180分の整数で指定できます。</p>
              <p class="field-error" id="duration-error" role="alert" hidden></p>
            </div>
          </fieldset>
        </div>

        <section
          class="phase-settings"
          id="phase-timer-settings"
          aria-labelledby="phase-settings-title"
          ${phased ? '' : 'hidden'}
        >
          <div class="field">
            <h2 id="phase-settings-title" tabindex="-1">時間配分の例</h2>
            <div class="phase-presets">
              <button type="button" class="phase-preset" data-phase-preset="30">
                <strong>30分</strong><span>さっと描く</span>
              </button>
              <button type="button" class="phase-preset" data-phase-preset="60">
                <strong>60分</strong><span>ワンドロ</span>
              </button>
              <button type="button" class="phase-preset" data-phase-preset="90">
                <strong>90分</strong><span>じっくり</span>
              </button>
            </div>
          </div>
          <div class="phase-favorites">
            <div>
              <label for="phase-favorite-select">お気に入り工程</label>
              <p>現在の工程配分を最大5件まで保存できます。</p>
            </div>
            <div class="phase-favorite-controls" role="group" aria-label="お気に入り工程の操作">
              <select
                id="phase-favorite-select"
                aria-label="お気に入り工程"
                ${options.favoritePhaseCount > 0 ? '' : 'disabled'}
              >
                <option value="">保存した工程を選ぶ</option>
              </select>
              <button class="secondary-button compact-button" id="load-phase-favorite" type="button" disabled>呼び出す</button>
              <button class="secondary-button compact-button" id="save-phase-favorite" type="button">現在を保存</button>
              <button class="text-button phase-favorite-delete" id="delete-phase-favorite" type="button" disabled>削除</button>
            </div>
          </div>
          <div class="phase-editor-heading">
            <h2>工程</h2>
            <button class="secondary-button compact-button" id="add-phase" type="button">
              工程を追加
            </button>
          </div>
          <div class="phase-editor" id="phase-editor"></div>
          <div class="phase-total-row">
            <strong id="phase-total">合計 60分</strong>
            <span id="phase-limit-hint">2〜6工程・合計180分まで</span>
          </div>
          <p class="field-error phase-error-summary" id="phase-error-summary" role="alert" tabindex="-1" hidden></p>
        </section>

        <button class="primary-button start-button" id="start-button" type="submit">
          <span>集中をはじめる</span>
          <span class="button-arrow" aria-hidden="true">→</span>
        </button>
      </form>

      <div class="start-footer">
        <button class="text-button" id="open-history" type="button">
          記録を見る${historyCount > 0 ? ` <span>${historyCount}件</span>` : ''}
        </button>
        <p><span aria-hidden="true">⌁</span> 記録はこの端末の中だけに保存されます</p>
        <nav class="public-links" aria-label="OneDrawの公開情報">
          <a href="./about.html">このアプリについて</a>
          <a href="https://tetoriapot.sakura.ne.jp/index.html" rel="external">問い合わせ</a>
        </nav>
      </div>
    </main>
  `;
}

export function focusView(
  session: ActiveSession,
  soundEnabled: boolean,
  phaseSoundEnabled: boolean,
  ambientEnabled: boolean,
  ambientVolume: number,
  lowPressureEnabled = false,
): string {
  const now = Date.now();
  const remaining = getRemainingMs(session, now);
  const progress = getProgressPercent(session, now);
  const isPaused = session.mode === 'paused';
  const isAwaiting = session.mode === 'awaiting-result';
  const status = isPaused ? '一時停止中' : isAwaiting ? '終了' : '集中中';
  const phased = session.timerMode === 'phased';
  const currentPhase = getCurrentPhase(session);
  const phaseRemaining = getPhaseRemainingMs(session, now);
  const phaseProgress = getPhaseProgressPercent(session, now);
  const isFinalPhase =
    session.currentPhaseIndex === null ||
    session.currentPhaseIndex >= session.phases.length - 1;
  const displayedRemaining = lowPressureEnabled
    ? formatCalmRemainingTime(remaining)
    : formatRemainingTime(remaining);
  const displayedPhaseRemaining = lowPressureEnabled
    ? formatCalmRemainingTime(phaseRemaining)
    : formatRemainingTime(phaseRemaining);

  return `
    <div class="focus-glow" aria-hidden="true"></div>
    <header class="app-header focus-header">
      ${brandMarkup(false)}
      <div
        class="status-pill ${isPaused ? 'paused' : ''}"
        id="session-status"
        role="status"
        aria-live="polite"
        aria-atomic="true"
      >
        <span class="status-dot" aria-hidden="true"></span>
        <span>${status}</span>
      </div>
    </header>

    <div
      class="visual-notification"
      id="visual-notification"
      aria-hidden="true"
      hidden
    ></div>

    <main class="focus-layout ${phased ? 'phased-focus-layout' : ''} ${lowPressureEnabled ? 'low-pressure-focus' : ''}" id="main-content">
      <div class="focus-topic-block">
        <p class="eyebrow">Now drawing</p>
        <h1 id="focus-topic"></h1>
      </div>

      <section class="timer-stage" aria-label="${phased ? '全体タイマー' : '集中タイマー'}">
        ${phased ? '<p class="overall-label">全体</p>' : ''}
        <p class="timer ${lowPressureEnabled ? 'calm-timer' : ''}" id="timer-display" aria-live="off">${displayedRemaining}</p>
        ${
          lowPressureEnabled
            ? ''
            : `<div
                class="progress"
                id="timer-progress"
                role="progressbar"
                aria-label="${phased ? '全体の進捗' : '集中時間の進捗'}"
                aria-valuemin="0"
                aria-valuemax="100"
                aria-valuenow="${Math.round(progress)}"
              >
                <span style="width: ${progress}%"></span>
              </div>`
        }
        <p class="end-at" id="end-at">${isPaused ? '一時停止中' : formatEndTime(session.targetEndAt)}</p>
      </section>

      ${
        phased && currentPhase
          ? `
            <section class="phase-focus-card" aria-labelledby="current-phase-name">
              <div class="phase-focus-meta">
                <span>現在の工程</span>
                ${
                  lowPressureEnabled
                    ? ''
                    : `<span id="phase-position">${(session.currentPhaseIndex ?? 0) + 1} / ${session.phases.length}工程</span>`
                }
              </div>
              <h2 id="current-phase-name"></h2>
              <p class="phase-time ${lowPressureEnabled ? 'calm-phase-time' : ''}" id="phase-timer-display" aria-live="off">${displayedPhaseRemaining}</p>
              ${
                lowPressureEnabled
                  ? ''
                  : `<div
                      class="progress phase-progress"
                      id="phase-progress"
                      role="progressbar"
                      aria-label="現在工程の進捗"
                      aria-valuemin="0"
                      aria-valuemax="100"
                      aria-valuenow="${Math.round(phaseProgress)}"
                    >
                      <span style="width: ${phaseProgress}%"></span>
                    </div>`
              }
              <p class="sr-only" id="phase-announcer" aria-live="polite"></p>
            </section>
          `
          : ''
      }

      <div class="focus-actions ${phased ? 'phased-actions' : ''}">
        <button class="primary-button" id="pause-resume" type="button" ${isAwaiting ? 'disabled' : ''}>
          <span aria-hidden="true">${isPaused ? '▶' : 'Ⅱ'}</span>
          <span>${isPaused ? '再開する' : '一時停止'}</span>
        </button>
        ${
          phased
            ? `
              <button class="secondary-button" id="add-phase-time" type="button" ${isPaused || isAwaiting ? 'disabled' : ''}>
                この工程に5分追加
              </button>
              <button class="secondary-button" id="advance-phase" type="button" ${isPaused || isAwaiting || isFinalPhase ? 'hidden disabled' : ''}>
                次の工程へ
              </button>
            `
            : ''
        }
        <button class="secondary-button finish-button" id="finish-session" type="button" ${isAwaiting ? 'disabled' : ''}>
          今回を終了
        </button>
      </div>

      <div class="focus-tools" aria-label="集中画面の設定">
        <button class="tool-button" id="toggle-sound" type="button" aria-pressed="${soundEnabled}">
          <span aria-hidden="true">${soundEnabled ? '♪' : '×'}</span>
          <span>完了音 ${soundEnabled ? 'ON' : 'OFF'}</span>
        </button>
        ${
          phased
            ? `
              <button class="tool-button" id="toggle-phase-sound" type="button" aria-pressed="${phaseSoundEnabled}">
                <span aria-hidden="true">${phaseSoundEnabled ? '♪' : '×'}</span>
                <span>工程音 ${phaseSoundEnabled ? 'ON' : 'OFF'}</span>
              </button>
            `
            : ''
        }
        <div class="focus-ambient-control" role="group" aria-labelledby="focus-ambient-label">
          <button class="tool-button" id="toggle-ambient" type="button" aria-pressed="${ambientEnabled}">
            <span aria-hidden="true">${ambientEnabled ? '≈' : '×'}</span>
            <span id="focus-ambient-label">環境音 ${ambientEnabled ? 'ON' : 'OFF'}</span>
          </button>
          <div class="focus-ambient-volume">
            <label for="focus-ambient-volume">環境音量</label>
            <input
              id="focus-ambient-volume"
              type="range"
              min="0"
              max="1"
              step="0.1"
              value="${ambientVolume}"
              aria-valuetext="${Math.round(ambientVolume * 100)}%"
              ${ambientEnabled ? '' : 'disabled'}
            />
            <output id="focus-ambient-volume-output" for="focus-ambient-volume">${Math.round(ambientVolume * 100)}%</output>
          </div>
        </div>
        <button class="tool-button" id="toggle-fullscreen" type="button">
          <span aria-hidden="true">□</span>
          <span id="fullscreen-label">全画面にする</span>
        </button>
      </div>

      <p class="shortcut"><kbd>Space</kbd> 一時停止・再開 <span></span> <kbd>F</kbd> 全画面</p>
    </main>
  `;
}

export function historyView(
  historyCount: number,
  selectedTab: 'history' | 'calendar',
  lowPressureEnabled = false,
): string {
  const historySelected = selectedTab === 'history';
  return `
    <header class="app-header">
      ${brandMarkup()}
      <button class="header-button" id="close-panel" type="button">閉じる</button>
    </header>

    <main class="panel-layout record-layout" id="main-content">
      <div class="panel-heading">
        <div>
          <p class="eyebrow">Local records</p>
          <h1>記録</h1>
          <p>競争ではなく、自分が描いた時間を静かに振り返ります。</p>
        </div>
        <button
          class="danger-link"
          id="delete-all-history"
          type="button"
          ${historyCount === 0 ? 'disabled' : ''}
        >
          履歴をすべて削除
        </button>
      </div>

      <section class="stats-grid" aria-label="作業統計">
        <article><span>過去7日</span><strong id="stats-7-days">0分</strong></article>
        <article><span>過去30日</span><strong id="stats-30-days">0分</strong></article>
        <article><span>全期間</span><strong id="stats-all-time">0分</strong></article>
      </section>
      <div class="stats-summary" aria-label="結果の集計">
        <span id="stats-completed">完成 0件</span>
        <span id="stats-partial">途中 0件</span>
        ${lowPressureEnabled ? '' : '<span id="stats-rate">完成率 —</span>'}
      </div>

      <div class="record-tabs" role="tablist" aria-label="記録の表示">
        <button
          id="history-tab"
          type="button"
          role="tab"
          aria-selected="${historySelected}"
          aria-controls="history-panel"
        >履歴</button>
        <button
          id="calendar-tab"
          type="button"
          role="tab"
          aria-selected="${!historySelected}"
          aria-controls="calendar-panel"
        >カレンダー</button>
      </div>

      <section
        id="history-panel"
        role="tabpanel"
        aria-labelledby="history-tab"
        ${historySelected ? '' : 'hidden'}
      >
        <div class="history-list" id="history-list" aria-label="ワンドロ履歴"></div>
        <button class="secondary-button load-more" id="load-more-history" type="button" hidden>
          さらに表示
        </button>
      </section>

      <section
        class="calendar-panel"
        id="calendar-panel"
        role="tabpanel"
        aria-labelledby="calendar-tab"
        ${historySelected ? 'hidden' : ''}
      >
        <div class="calendar-heading">
          <button class="secondary-button compact-button" id="previous-month" type="button">
            前の月
          </button>
          <h2 id="calendar-month"></h2>
          <button class="secondary-button compact-button" id="next-month" type="button">
            次の月
          </button>
        </div>
        <div class="calendar-weekdays" aria-hidden="true">
          ${['日', '月', '火', '水', '木', '金', '土']
            .map((day) => `<span>${day}</span>`)
            .join('')}
        </div>
        <div class="calendar-grid" id="calendar-grid" role="grid" aria-labelledby="calendar-month"></div>
        <section class="day-records" aria-labelledby="selected-day-title">
          <h2 id="selected-day-title"></h2>
          <div id="selected-day-list"></div>
        </section>
      </section>
    </main>
  `;
}

export interface SettingsViewOptions {
  canInstall: boolean;
  updateAvailable: boolean;
}

export function settingsView(
  settings: Settings,
  options: SettingsViewOptions,
): string {
  return `
    <header class="app-header">
      ${brandMarkup()}
      <button class="header-button" id="close-panel" type="button">閉じる</button>
    </header>

    <main class="panel-layout" id="main-content">
      <div class="panel-heading compact">
        <div>
          <p class="eyebrow">Preferences</p>
          <h1>設定</h1>
          <p>集中しやすい明るさと音に整えます。</p>
        </div>
      </div>

      <form class="settings-card" id="settings-form">
        <div class="setting-row">
          <div>
            <label for="theme">テーマ</label>
            <p>画面の明るさを選びます。</p>
          </div>
          <select id="theme" name="theme">
            <option value="dark" ${settings.theme === 'dark' ? 'selected' : ''}>ダーク</option>
            <option value="light" ${settings.theme === 'light' ? 'selected' : ''}>ライト</option>
            <option value="system" ${settings.theme === 'system' ? 'selected' : ''}>端末設定に合わせる</option>
          </select>
        </div>

        <div class="setting-row">
          <div>
            <label for="default-timer-mode">最初に選ぶ使い方</label>
            <p>通常タイマーか工程タイマーを選びます。</p>
          </div>
          <select id="default-timer-mode" name="default-timer-mode">
            <option value="simple" ${settings.defaultTimerMode === 'simple' ? 'selected' : ''}>通常</option>
            <option value="phased" ${settings.defaultTimerMode === 'phased' ? 'selected' : ''}>工程に分ける</option>
          </select>
        </div>

        <fieldset class="settings-group">
          <legend>表示の負担</legend>

          <div class="setting-row">
            <div>
              <label for="high-visibility-enabled">高視認性</label>
              <p id="high-visibility-description">文字を大きくし、境界線とフォーカス表示のコントラストを強めます。</p>
            </div>
            <label class="switch">
              <input
                id="high-visibility-enabled"
                type="checkbox"
                aria-describedby="high-visibility-description"
                ${settings.highVisibilityEnabled ? 'checked' : ''}
              />
              <span aria-hidden="true"></span>
              <span class="sr-only">高視認性を有効にする</span>
            </label>
          </div>

          <div class="setting-row">
            <div>
              <label for="low-pressure-enabled">プレッシャー軽減</label>
              <p id="low-pressure-description">秒単位の表示、進捗表示、履歴の完成率を隠します。記録データは変わりません。</p>
            </div>
            <label class="switch">
              <input
                id="low-pressure-enabled"
                type="checkbox"
                aria-describedby="low-pressure-description"
                ${settings.lowPressureEnabled ? 'checked' : ''}
              />
              <span aria-hidden="true"></span>
              <span class="sr-only">プレッシャー軽減を有効にする</span>
            </label>
          </div>
        </fieldset>

        <fieldset class="settings-group">
          <legend>効果音</legend>

          <div class="setting-row">
            <div>
              <label for="sound-enabled">完了音</label>
              <p>時間終了時に短い音を鳴らします。</p>
            </div>
            <label class="switch">
              <input id="sound-enabled" type="checkbox" ${settings.soundEnabled ? 'checked' : ''} />
              <span aria-hidden="true"></span>
              <span class="sr-only">完了音を有効にする</span>
            </label>
          </div>

          <div class="setting-row">
            <div>
              <label for="phase-sound-enabled">工程切替音</label>
              <p>次の工程へ進むときに、完了音とは違う短い音を鳴らします。</p>
            </div>
            <label class="switch">
              <input id="phase-sound-enabled" type="checkbox" ${settings.phaseSoundEnabled ? 'checked' : ''} />
              <span aria-hidden="true"></span>
              <span class="sr-only">工程切替音を有効にする</span>
            </label>
          </div>

          <div class="setting-row">
            <div>
              <label for="sound-preset">効果音の種類</label>
              <p>完了音と工程切替音の音色を選びます。</p>
            </div>
            <div class="setting-action-control">
              <select id="sound-preset" name="sound-preset" ${settings.soundEnabled || settings.phaseSoundEnabled ? '' : 'disabled'}>
                <option value="soft" ${settings.soundPreset === 'soft' ? 'selected' : ''}>やわらかい</option>
                <option value="clear" ${settings.soundPreset === 'clear' ? 'selected' : ''}>澄んだベル</option>
                <option value="sparkle" ${settings.soundPreset === 'sparkle' ? 'selected' : ''}>きらめき</option>
              </select>
              <button class="secondary-button audio-preview-button" id="preview-sound" type="button" aria-label="効果音を試聴" ${settings.soundEnabled || settings.phaseSoundEnabled ? '' : 'disabled'}>
                試聴
              </button>
            </div>
          </div>

          <div class="setting-row">
            <div>
              <label for="sound-volume">効果音の音量</label>
              <p>完了音と工程切替音の大きさです。</p>
            </div>
            <div class="range-control">
              <input
                id="sound-volume"
                type="range"
                min="0"
                max="1"
                step="0.1"
                value="${settings.soundVolume}"
                ${settings.soundEnabled || settings.phaseSoundEnabled ? '' : 'disabled'}
              />
              <output id="volume-output" for="sound-volume">${Math.round(settings.soundVolume * 100)}%</output>
            </div>
          </div>
        </fieldset>

        <fieldset class="settings-group">
          <legend>通知</legend>

          <div class="setting-row">
            <div>
              <label for="vibration-enabled">振動</label>
              <p id="vibration-description">対応端末で、工程切替と終了を短い振動で知らせます。</p>
            </div>
            <label class="switch">
              <input
                id="vibration-enabled"
                type="checkbox"
                aria-describedby="vibration-description"
                ${settings.vibrationEnabled ? 'checked' : ''}
              />
              <span aria-hidden="true"></span>
              <span class="sr-only">振動通知を有効にする</span>
            </label>
          </div>

          <div class="setting-row">
            <div>
              <label for="tab-timer-enabled">タブタイトル</label>
              <p id="tab-timer-description">作画アプリへ切り替えている間も、タブ名に残り時間や終了を表示します。</p>
            </div>
            <label class="switch">
              <input
                id="tab-timer-enabled"
                type="checkbox"
                aria-describedby="tab-timer-description"
                ${settings.tabTimerEnabled ? 'checked' : ''}
              />
              <span aria-hidden="true"></span>
              <span class="sr-only">タブタイトル通知を有効にする</span>
            </label>
          </div>

          <div class="setting-row">
            <div>
              <label for="visual-notification-enabled">画面上の通知</label>
              <p id="visual-notification-description">点滅を使わず、工程切替と終了を大きな文字で表示します。</p>
            </div>
            <label class="switch">
              <input
                id="visual-notification-enabled"
                type="checkbox"
                aria-describedby="visual-notification-description"
                ${settings.visualNotificationEnabled ? 'checked' : ''}
              />
              <span aria-hidden="true"></span>
              <span class="sr-only">画面上の通知を有効にする</span>
            </label>
          </div>
        </fieldset>

        <fieldset class="settings-group">
          <legend>環境音BGM</legend>

          <div class="setting-row">
            <div>
              <label for="ambient-enabled">環境音BGM</label>
              <p>集中タイマーの実行中だけ、環境音を繰り返し再生します。</p>
            </div>
            <label class="switch">
              <input id="ambient-enabled" type="checkbox" ${settings.ambientEnabled ? 'checked' : ''} />
              <span aria-hidden="true"></span>
              <span class="sr-only">環境音BGMを有効にする</span>
            </label>
          </div>

          <div class="setting-row">
            <div>
              <label for="ambient-sound">環境音の種類</label>
              <p>外部通信を使わず、端末内で生成する環境音です。</p>
            </div>
            <div class="setting-action-control">
              <select id="ambient-sound" name="ambient-sound" ${settings.ambientEnabled ? '' : 'disabled'}>
                ${AMBIENT_SOUND_VALUES.map(
                  (sound) =>
                    `<option value="${sound}" ${settings.ambientSound === sound ? 'selected' : ''}>${AMBIENT_SOUND_LABELS[sound]}</option>`,
                ).join('')}
              </select>
              <button
                class="secondary-button audio-preview-button"
                id="preview-ambient"
                type="button"
                aria-label="環境音を試聴"
                ${settings.ambientEnabled ? '' : 'disabled'}
              >試聴</button>
            </div>
          </div>

          <div class="setting-row">
            <div>
              <label for="ambient-volume">環境音の音量</label>
              <p>効果音とは別に、背景で流す音の大きさを調整します。</p>
            </div>
            <div class="range-control">
              <input
                id="ambient-volume"
                type="range"
                min="0"
                max="1"
                step="0.1"
                value="${settings.ambientVolume}"
                aria-valuetext="${Math.round(settings.ambientVolume * 100)}%"
                ${settings.ambientEnabled ? '' : 'disabled'}
              />
              <output id="ambient-volume-output" for="ambient-volume">${Math.round(settings.ambientVolume * 100)}%</output>
            </div>
          </div>
        </fieldset>

        <div class="setting-row">
          <div>
            <label for="default-duration">最初に選ぶ時間</label>
            <p>通常タイマー開始画面の初期値です。</p>
          </div>
          <div>
            <div class="number-wrap setting-number">
              <input
                id="default-duration"
                type="number"
                inputmode="numeric"
                min="1"
                max="180"
                step="1"
                value="${settings.defaultDurationMinutes}"
                aria-describedby="settings-duration-error"
              />
              <span>分</span>
            </div>
            <p class="field-error" id="settings-duration-error" role="alert" hidden></p>
          </div>
        </div>

        <div class="setting-row">
          <div>
            <label for="fullscreen-start">開始時に全画面を試す</label>
            <p>利用できない場合もタイマーは始まります。</p>
          </div>
          <label class="switch">
            <input
              id="fullscreen-start"
              type="checkbox"
              ${settings.tryFullscreenOnStart ? 'checked' : ''}
            />
            <span aria-hidden="true"></span>
            <span class="sr-only">開始時に全画面を試す</span>
          </label>
        </div>
      </form>

      <section class="data-management" aria-labelledby="data-management-title">
        <div class="panel-heading compact">
          <div>
            <h2 id="data-management-title">データ管理</h2>
            <p>記録と設定はこの端末のブラウザ内に保存されています。</p>
          </div>
        </div>
        <div class="data-action-row">
          <div>
            <h3>バックアップ</h3>
            <p>保存済み履歴のお題・メモ、設定、お題メーカー状態を、暗号化されないJSONファイルへ保存します。進行中セッションは含みません。保存先や共有先に注意してください。</p>
          </div>
          <button class="secondary-button" id="export-data" type="button">バックアップを保存</button>
        </div>
        <div class="data-action-row">
          <div>
            <h3>復元</h3>
            <p>以前保存したバックアップを、現在の記録へ追加または置き換えできます。</p>
          </div>
          <button class="secondary-button" id="choose-import" type="button">バックアップを読み込む</button>
          <input class="sr-only" id="import-file" type="file" accept=".json,application/json" />
        </div>
        ${
          options.canInstall
            ? `
              <div class="data-action-row">
                <div>
                  <h3>アプリとして使う</h3>
                  <p>ホーム画面からすぐ開け、読み込み後はオフラインでも使えます。</p>
                </div>
                <button class="secondary-button" id="install-app" type="button">アプリとして使う</button>
              </div>
            `
            : ''
        }
        ${
          options.updateAvailable
            ? `
              <div class="data-action-row update-row" role="status">
                <div>
                  <h3>新しいバージョンがあります</h3>
                  <p>作業を終えたあと、安全に更新できます。</p>
                </div>
                <button class="secondary-button" id="update-app" type="button">今すぐ更新</button>
              </div>
            `
            : ''
        }
      </section>

      <section class="public-information" aria-labelledby="public-information-title">
        <div class="panel-heading compact">
          <div>
            <h2 id="public-information-title">このアプリについて</h2>
            <p>保存方法、利用条件、アクセシビリティと問い合わせ先を確認できます。</p>
          </div>
        </div>
        <nav class="public-link-list" aria-label="OneDrawの公開情報">
          <a href="./about.html#privacy">プライバシー</a>
          <a href="./about.html#terms">利用条件</a>
          <a href="./about.html#accessibility">アクセシビリティ</a>
          <a href="https://tetoriapot.sakura.ne.jp/index.html" rel="external">TeToriapotへ問い合わせ</a>
        </nav>
      </section>

      <section class="danger-zone" aria-labelledby="danger-title">
        <div>
          <h2 id="danger-title">危険な操作</h2>
          <p>OneDrawのLocalStorageだけを削除します。PWA本体のキャッシュと、保存済みのバックアップファイルは残ります。</p>
        </div>
        <button class="danger-button" id="delete-all-data" type="button">
          OneDrawのブラウザ保存データを削除
        </button>
      </section>
    </main>
  `;
}
