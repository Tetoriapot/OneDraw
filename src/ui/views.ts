import type { ActiveSession, Settings } from '../types';
import { formatEndTime, formatRemainingTime, getProgressPercent, getRemainingMs } from '../core/timer';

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

export function startView(
  selectedDuration: number,
  historyCount: number,
): string {
  const customDuration = [30, 60, 90].includes(selectedDuration)
    ? ''
    : String(selectedDuration);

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
        <h1 id="start-title"><span>60分だけ、</span><br />描くことに集中する。</h1>
        <p>お題と時間を決めたら、静かな作業時間のはじまりです。</p>
      </section>

      <form class="start-card" id="start-form" novalidate>
        <div class="field">
          <div class="label-row">
            <label for="topic">今日描くもの <span>任意</span></label>
            <output id="topic-count" for="topic">0 / 100</output>
          </div>
          <input
            class="text-input"
            id="topic"
            name="topic"
            type="text"
            maxlength="100"
            autocomplete="off"
            placeholder="例：夏祭りの創作キャラ"
          />
          <p class="field-error" id="topic-error" role="alert" hidden></p>
        </div>

        <fieldset class="field time-field">
          <legend>集中する時間</legend>
          <div class="presets">
            ${[30, 60, 90]
              .map(
                (minutes) => `
                  <button
                    class="preset-button"
                    type="button"
                    data-duration="${minutes}"
                    aria-pressed="${selectedDuration === minutes}"
                  >
                    <strong>${minutes}</strong><span>分</span>
                  </button>
                `,
              )
              .join('')}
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

        <button class="primary-button start-button" id="start-button" type="submit">
          <span>集中をはじめる</span>
          <span class="button-arrow" aria-hidden="true">→</span>
        </button>
      </form>

      <div class="start-footer">
        <button class="text-button" id="open-history" type="button">
          最近のワンドロを見る${historyCount > 0 ? ` <span>${historyCount}件</span>` : ''}
        </button>
        <p><span aria-hidden="true">⌁</span> 記録はこの端末の中だけに保存されます</p>
      </div>
    </main>
  `;
}

export function focusView(session: ActiveSession, soundEnabled: boolean): string {
  const now = Date.now();
  const remaining = getRemainingMs(session, now);
  const progress = getProgressPercent(session, now);
  const isPaused = session.mode === 'paused';
  const isAwaiting = session.mode === 'awaiting-result';
  const status = isPaused ? '一時停止中' : isAwaiting ? '終了' : '集中中';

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

    <main class="focus-layout" id="main-content">
      <div class="focus-topic-block">
        <p class="eyebrow">Now drawing</p>
        <h1 id="focus-topic"></h1>
      </div>

      <section class="timer-stage" aria-label="集中タイマー">
        <p class="timer" id="timer-display" aria-live="off">${formatRemainingTime(remaining)}</p>
        <div
          class="progress"
          id="timer-progress"
          role="progressbar"
          aria-label="集中時間の進捗"
          aria-valuemin="0"
          aria-valuemax="100"
          aria-valuenow="${Math.round(progress)}"
        >
          <span style="width: ${progress}%"></span>
        </div>
        <p class="end-at" id="end-at">${isPaused ? '一時停止中' : formatEndTime(session.targetEndAt)}</p>
      </section>

      <div class="focus-actions">
        <button class="primary-button" id="pause-resume" type="button" ${isAwaiting ? 'disabled' : ''}>
          <span aria-hidden="true">${isPaused ? '▶' : 'Ⅱ'}</span>
          <span>${isPaused ? '再開する' : '一時停止'}</span>
        </button>
        <button class="secondary-button" id="finish-session" type="button" ${isAwaiting ? 'disabled' : ''}>
          今回を終了
        </button>
      </div>

      <div class="focus-tools" aria-label="集中画面の設定">
        <button class="tool-button" id="toggle-sound" type="button" aria-pressed="${soundEnabled}">
          <span aria-hidden="true">${soundEnabled ? '♪' : '×'}</span>
          <span>完了音 ${soundEnabled ? 'ON' : 'OFF'}</span>
        </button>
        <button class="tool-button" id="toggle-fullscreen" type="button">
          <span aria-hidden="true">□</span>
          <span id="fullscreen-label">全画面にする</span>
        </button>
      </div>

      <p class="shortcut"><kbd>Space</kbd> 一時停止・再開 <span></span> <kbd>F</kbd> 全画面</p>
    </main>
  `;
}

export function historyView(historyCount: number): string {
  return `
    <header class="app-header">
      ${brandMarkup()}
      <button class="header-button" id="close-panel" type="button">閉じる</button>
    </header>

    <main class="panel-layout" id="main-content">
      <div class="panel-heading">
        <div>
          <p class="eyebrow">Local history</p>
          <h1>最近のワンドロ</h1>
          <p>端末に残した、直近20件までの記録です。</p>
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
      <section class="history-list" id="history-list" aria-label="ワンドロ履歴"></section>
    </main>
  `;
}

export function settingsView(settings: Settings): string {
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
            <label for="sound-volume">音量</label>
            <p>完了音の大きさです。</p>
          </div>
          <div class="range-control">
            <input
              id="sound-volume"
              type="range"
              min="0"
              max="1"
              step="0.1"
              value="${settings.soundVolume}"
            />
            <output id="volume-output" for="sound-volume">${Math.round(settings.soundVolume * 100)}%</output>
          </div>
        </div>

        <div class="setting-row">
          <div>
            <label for="default-duration">最初に選ぶ時間</label>
            <p>開始画面の初期値です。</p>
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

      <section class="danger-zone" aria-labelledby="data-title">
        <div>
          <h2 id="data-title">端末内のデータ</h2>
          <p>履歴、設定、進行中のタイマーをこの端末から削除します。</p>
        </div>
        <button class="danger-button" id="delete-all-data" type="button">
          端末内のデータをすべて削除
        </button>
      </section>
    </main>
  `;
}
