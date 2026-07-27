import type {
  ActiveSession,
  AppView,
  HistoryEntry,
  ResultKind,
  Settings,
  Theme,
} from './types';
import { CompletionAudio } from './core/audio';
import {
  addHistoryEntry,
  awaitResult,
  createHistoryEntry,
  createSession,
  extendSession,
  markCompletionSignalHandled,
  pauseSession,
  resumeSession,
} from './core/session';
import {
  DEFAULT_SETTINGS,
  readActiveSession,
  readHistory,
  readSettings,
  removeStoredValue,
  STORAGE_KEYS,
  writeStoredValue,
} from './core/storage';
import {
  formatEndTime,
  formatRemainingTime,
  getProgressPercent,
  getRemainingMs,
  hasExpired,
} from './core/timer';
import { DialogController } from './ui/dialog';
import { focusView, historyView, settingsView, startView } from './ui/views';

export class OneDrawApp {
  private readonly root: HTMLElement;
  private readonly storage: Storage | null;
  private readonly audio = new CompletionAudio();
  private readonly dialog = new DialogController();
  private settings: Settings;
  private history: HistoryEntry[];
  private activeSession: ActiveSession | null;
  private view: AppView = 'start';
  private selectedDuration: number;
  private timerId: number | null = null;
  private toastTimerId: number | null = null;
  private isStarting = false;
  private storageWarningShown = false;
  private wakeLock: WakeLockSentinel | null = null;
  private wakeLockRequest: Promise<void> | null = null;
  private wakeLockRetryRequested = false;
  private wakeLockGeneration = 0;

  constructor(root: HTMLElement) {
    this.root = root;
    this.storage = this.getStorage();
    const hadStoredSession = this.hasStorageKey(STORAGE_KEYS.activeSession);
    this.settings = readSettings(this.storage);
    this.history = readHistory(this.storage);
    this.activeSession = readActiveSession(this.storage);
    this.selectedDuration = this.settings.defaultDurationMinutes;

    this.bindGlobalEvents();
    this.applyTheme();

    if (hadStoredSession && !this.activeSession) {
      window.setTimeout(() => {
        this.showToast(
          '前回のタイマー情報を復元できなかったため、新しい状態で開始しました。',
          'error',
        );
      }, 0);
    }
  }

  mount(): void {
    if (!this.activeSession) {
      this.renderStart();
      return;
    }

    if (hasExpired(this.activeSession)) {
      this.handleExpiry();
      return;
    }

    this.renderFocus();
    if (this.activeSession.mode === 'awaiting-result') {
      this.openResultDialog();
    }
  }

  private renderStart(): void {
    this.clearTimer();
    this.view = 'start';
    this.root.innerHTML = startView(this.selectedDuration, this.history.length);
    this.addLiveRegions();
    this.bindCommonNavigation();

    const form = this.requireElement<HTMLFormElement>('#start-form');
    const topic = this.requireElement<HTMLInputElement>('#topic');
    const topicCount = this.requireElement<HTMLOutputElement>('#topic-count');
    const customDuration = this.requireElement<HTMLInputElement>('#custom-duration');
    const presetButtons = [
      ...this.root.querySelectorAll<HTMLButtonElement>('[data-duration]'),
    ];

    topic.addEventListener('input', () => {
      topicCount.textContent = `${topic.value.length} / 100`;
      this.hideError('#topic-error', topic);
    });

    presetButtons.forEach((button) => {
      button.addEventListener('click', () => {
        const minutes = Number(button.dataset.duration);
        this.selectedDuration = minutes;
        customDuration.value = '';
        presetButtons.forEach((item) => {
          item.setAttribute('aria-pressed', String(item === button));
        });
        this.hideError('#duration-error', customDuration);
      });
    });

    customDuration.addEventListener('input', () => {
      const hasCustomValue = customDuration.value.trim() !== '';
      presetButtons.forEach((button) => {
        const selected =
          !hasCustomValue && Number(button.dataset.duration) === this.selectedDuration;
        button.setAttribute('aria-pressed', String(selected));
      });
      this.hideError('#duration-error', customDuration);
    });

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      if (this.isStarting || this.activeSession) return;

      const trimmedTopic = topic.value.trim();
      if (trimmedTopic.length > 100) {
        this.showFieldError(
          '#topic-error',
          'お題は100文字以内で入力してください。',
          topic,
        );
        return;
      }

      const duration = this.readDuration(customDuration);
      if (duration === null) return;

      this.isStarting = true;
      void this.audio.unlock();
      this.activeSession = createSession(trimmedTopic, duration);
      const saved = this.saveActiveSession();

      if (this.settings.tryFullscreenOnStart) {
        this.requestFullscreen();
      }

      this.renderFocus();
      if (!saved) this.notifyStorageError();
      this.isStarting = false;
    });

    this.requireElement('#open-settings').addEventListener('click', () => {
      this.renderSettings();
    });
    this.requireElement('#open-history').addEventListener('click', () => {
      this.renderHistory();
    });
  }

  private renderFocus(): void {
    if (!this.activeSession) {
      this.renderStart();
      return;
    }
    if (hasExpired(this.activeSession)) {
      this.handleExpiry();
      return;
    }

    this.clearTimer();
    this.view = 'focus';
    this.root.innerHTML = focusView(this.activeSession, this.settings.soundEnabled);
    this.addLiveRegions();
    this.bindCommonNavigation();

    const topicElement = this.requireElement<HTMLElement>('#focus-topic');
    topicElement.textContent = this.activeSession.topic || 'お題なし';

    this.requireElement('#pause-resume').addEventListener('click', () => {
      this.togglePause();
    });
    this.requireElement('#finish-session').addEventListener('click', () => {
      this.openManualFinishDialog();
    });
    this.requireElement('#toggle-sound').addEventListener('click', () => {
      this.settings = {
        ...this.settings,
        soundEnabled: !this.settings.soundEnabled,
      };
      if (this.settings.soundEnabled) void this.audio.unlock();
      this.saveSettings();
      this.renderFocus();
      this.root.querySelector<HTMLButtonElement>('#toggle-sound')?.focus();
    });
    this.requireElement('#toggle-fullscreen').addEventListener('click', () => {
      this.toggleFullscreen();
    });

    this.updateFullscreenLabel();
    this.updateTimerDisplay();
    this.timerId = window.setInterval(() => this.updateTimerDisplay(), 500);

    if (this.activeSession.mode === 'running') void this.requestWakeLock();
  }

  private renderHistory(): void {
    this.clearTimer();
    this.view = 'history';
    this.root.innerHTML = historyView(this.history.length);
    this.addLiveRegions();
    this.bindCommonNavigation();
    this.bindPanelClose();

    const list = this.requireElement<HTMLElement>('#history-list');
    if (this.history.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      const mark = document.createElement('span');
      mark.className = 'empty-mark';
      mark.setAttribute('aria-hidden', 'true');
      mark.textContent = '○';
      const title = document.createElement('h2');
      title.textContent = 'まだ記録はありません';
      const body = document.createElement('p');
      body.textContent = '最初のワンドロを始めてみましょう。';
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'primary-button compact-button';
      button.textContent = '開始画面へ戻る';
      button.addEventListener('click', () => this.renderStart());
      empty.append(mark, title, body, button);
      list.append(empty);
    } else {
      this.history.forEach((entry) => list.append(this.createHistoryCard(entry)));
    }

    this.requireElement<HTMLButtonElement>('#delete-all-history').addEventListener(
      'click',
      () => {
        if (this.history.length === 0) return;
        this.dialog.open({
          title: '履歴をすべて削除しますか？',
          body: 'すべての履歴を削除します。この操作は元に戻せません。',
          allowEscape: true,
          actions: [
            {
              label: 'キャンセル',
              style: 'secondary',
              onSelect: () => this.dialog.close(),
            },
            {
              label: '削除する',
              style: 'danger',
              onSelect: () => {
                this.history = [];
                this.saveHistory();
                this.dialog.close();
                this.renderHistory();
                this.showToast('履歴をすべて削除しました。');
              },
            },
          ],
        });
      },
    );
  }

  private renderSettings(): void {
    this.clearTimer();
    this.view = 'settings';
    this.root.innerHTML = settingsView(this.settings);
    this.addLiveRegions();
    this.bindCommonNavigation();
    this.bindPanelClose();

    const theme = this.requireElement<HTMLSelectElement>('#theme');
    const sound = this.requireElement<HTMLInputElement>('#sound-enabled');
    const volume = this.requireElement<HTMLInputElement>('#sound-volume');
    const volumeOutput = this.requireElement<HTMLOutputElement>('#volume-output');
    const defaultDuration =
      this.requireElement<HTMLInputElement>('#default-duration');
    const fullscreenStart =
      this.requireElement<HTMLInputElement>('#fullscreen-start');

    theme.addEventListener('change', () => {
      this.settings = { ...this.settings, theme: theme.value as Theme };
      this.applyTheme();
      this.saveSettings();
    });

    sound.addEventListener('change', () => {
      this.settings = { ...this.settings, soundEnabled: sound.checked };
      if (sound.checked) void this.audio.unlock();
      this.saveSettings();
    });

    volume.addEventListener('input', () => {
      const value = Math.min(1, Math.max(0, Number(volume.value)));
      this.settings = { ...this.settings, soundVolume: value };
      volumeOutput.textContent = `${Math.round(value * 100)}%`;
      this.saveSettings();
    });

    const commitDefaultDuration = (showError: boolean): void => {
      const value = Number(defaultDuration.value);
      if (
        !Number.isInteger(value) ||
        value < 1 ||
        value > 180
      ) {
        if (showError) {
          this.showFieldError(
            '#settings-duration-error',
            '時間は1〜180分で入力してください。',
            defaultDuration,
          );
          defaultDuration.value = String(this.settings.defaultDurationMinutes);
        }
        return;
      }
      this.hideError('#settings-duration-error', defaultDuration);
      this.settings = { ...this.settings, defaultDurationMinutes: value };
      this.selectedDuration = value;
      this.saveSettings();
    };

    defaultDuration.addEventListener('input', () => {
      commitDefaultDuration(false);
    });
    defaultDuration.addEventListener('change', () => {
      commitDefaultDuration(true);
    });

    fullscreenStart.addEventListener('change', () => {
      this.settings = {
        ...this.settings,
        tryFullscreenOnStart: fullscreenStart.checked,
      };
      this.saveSettings();
    });

    this.requireElement('#delete-all-data').addEventListener('click', () => {
      this.dialog.open({
        title: '端末内のデータを削除しますか？',
        body: '履歴、設定、進行中のタイマーをすべて削除します。この操作は元に戻せません。',
        allowEscape: true,
        actions: [
          {
            label: 'キャンセル',
            style: 'secondary',
            onSelect: () => this.dialog.close(),
          },
          {
            label: 'すべて削除する',
            style: 'danger',
            onSelect: () => {
              this.history = [];
              this.activeSession = null;
              this.settings = { ...DEFAULT_SETTINGS };
              this.selectedDuration = DEFAULT_SETTINGS.defaultDurationMinutes;
              Object.values(STORAGE_KEYS).forEach((key) => {
                removeStoredValue(this.storage, key, () => this.notifyStorageError());
              });
              this.applyTheme();
              this.dialog.close();
              this.renderStart();
              this.showToast('端末内のデータを削除しました。');
            },
          },
        ],
      });
    });
  }

  private togglePause(): void {
    if (!this.activeSession) return;
    if (hasExpired(this.activeSession)) {
      this.handleExpiry();
      return;
    }

    if (this.activeSession.mode === 'running') {
      this.activeSession = pauseSession(this.activeSession);
      void this.releaseWakeLock();
    } else if (this.activeSession.mode === 'paused') {
      this.activeSession = resumeSession(this.activeSession);
    } else {
      return;
    }

    this.saveActiveSession();
    this.renderFocus();
    this.root.querySelector<HTMLButtonElement>('#pause-resume')?.focus();
  }

  private openManualFinishDialog(): void {
    if (!this.activeSession || this.activeSession.mode === 'awaiting-result') return;

    this.dialog.open({
      title: '今回の集中を終了しますか？',
      body: '終了後に、完成または途中として記録できます。',
      allowEscape: true,
      actions: [
        {
          label: '集中を続ける',
          style: 'secondary',
          onSelect: () => this.dialog.close(),
        },
        {
          label: '終了する',
          style: 'primary',
          onSelect: () => {
            if (!this.activeSession) return;
            this.dialog.close();
            this.activeSession = awaitResult(this.activeSession, Date.now(), true);
            this.saveActiveSession();
            void this.releaseWakeLock();
            this.renderFocus();
            this.openResultDialog();
          },
        },
      ],
    });
  }

  private openResultDialog(): void {
    if (!this.activeSession || this.activeSession.mode !== 'awaiting-result') return;

    this.dialog.open({
      title: 'お疲れさまでした',
      body: '今回はどこまで進みましたか？ 途中まででも、取り組んだ時間として残せます。',
      badge: '✓',
      allowEscape: false,
      actions: [
        {
          label: '完成した',
          style: 'primary',
          onSelect: () => this.finishWithResult('completed'),
        },
        {
          label: '途中まで',
          style: 'secondary',
          onSelect: () => this.finishWithResult('partial'),
        },
      ],
      secondaryLabel: 'もう少し続ける',
      secondaryActions: ([5, 10, 15] as const).map((minutes) => ({
        label: `${minutes}分延長`,
        style: 'ghost' as const,
        onSelect: () => this.extend(minutes),
      })),
    });
  }

  private finishWithResult(result: ResultKind): void {
    if (!this.activeSession) return;

    const entry = createHistoryEntry(this.activeSession, result);
    this.history = addHistoryEntry(this.history, entry);
    this.saveHistory();
    removeStoredValue(this.storage, STORAGE_KEYS.activeSession, () =>
      this.notifyStorageError(),
    );
    this.activeSession = null;
    this.selectedDuration = this.settings.defaultDurationMinutes;
    this.dialog.close();
    void this.exitFullscreen();
    void this.releaseWakeLock();
    this.renderStart();
    this.showToast(
      result === 'completed'
        ? '完成として記録しました。'
        : '途中までとして記録しました。',
    );
  }

  private extend(minutes: 5 | 10 | 15): void {
    if (!this.activeSession) return;
    this.activeSession = extendSession(this.activeSession, minutes);
    this.saveActiveSession();
    this.dialog.close();
    this.renderFocus();
    this.showToast(`${minutes}分延長しました。`);
  }

  private handleExpiry(): void {
    if (!this.activeSession || !hasExpired(this.activeSession)) return;

    this.activeSession = awaitResult(this.activeSession);
    if (!this.activeSession.completionSignalPlayed) {
      if (this.settings.soundEnabled) {
        void this.audio.play(this.settings.soundVolume);
      }
      this.activeSession = markCompletionSignalHandled(this.activeSession);
    }
    this.saveActiveSession();
    void this.releaseWakeLock();
    this.renderFocus();
    this.openResultDialog();
  }

  private updateTimerDisplay(): void {
    if (!this.activeSession || this.view !== 'focus') return;
    if (hasExpired(this.activeSession)) {
      this.handleExpiry();
      return;
    }

    const now = Date.now();
    const remaining = getRemainingMs(this.activeSession, now);
    const progress = getProgressPercent(this.activeSession, now);
    const timer = this.root.querySelector<HTMLElement>('#timer-display');
    const progressBar = this.root.querySelector<HTMLElement>('#timer-progress');
    const progressFill = progressBar?.querySelector<HTMLElement>('span');
    const endAt = this.root.querySelector<HTMLElement>('#end-at');

    if (timer) {
      timer.textContent = formatRemainingTime(remaining);
      timer.classList.toggle('ending-soon', remaining <= 5 * 60_000);
    }
    if (progressBar) progressBar.setAttribute('aria-valuenow', String(Math.round(progress)));
    if (progressFill) progressFill.style.width = `${progress}%`;
    if (endAt) {
      endAt.textContent =
        this.activeSession.mode === 'paused'
          ? '一時停止中'
          : formatEndTime(this.activeSession.targetEndAt);
    }
  }

  private readDuration(input: HTMLInputElement): number | null {
    const raw = input.value.trim();
    if (raw === '') {
      if ([30, 60, 90].includes(this.selectedDuration)) {
        return this.selectedDuration;
      }
      this.showFieldError(
        '#duration-error',
        '時間は1〜180分で入力してください。',
        input,
      );
      return null;
    }

    if (!/^\d+$/.test(raw)) {
      this.showFieldError(
        '#duration-error',
        '時間を整数で入力してください。',
        input,
      );
      return null;
    }

    const value = Number(raw);
    if (value < 1 || value > 180) {
      this.showFieldError(
        '#duration-error',
        '時間は1〜180分で入力してください。',
        input,
      );
      return null;
    }

    this.selectedDuration = value;
    return value;
  }

  private createHistoryCard(entry: HistoryEntry): HTMLElement {
    const card = document.createElement('article');
    card.className = 'history-card';

    const top = document.createElement('div');
    top.className = 'history-card-top';

    const heading = document.createElement('div');
    const topic = document.createElement('h2');
    topic.textContent = entry.topic || 'お題なし';
    const date = document.createElement('p');
    date.className = 'history-date';
    date.textContent = this.formatDate(entry.finishedAt);
    heading.append(topic, date);

    const result = document.createElement('span');
    result.className = `result-badge ${entry.result}`;
    result.textContent = entry.result === 'completed' ? '完成' : '途中';
    top.append(heading, result);

    const meta = document.createElement('div');
    meta.className = 'history-meta';
    const planned = document.createElement('span');
    planned.textContent = `予定 ${this.formatWorkTime(entry.totalPlannedMs)}`;
    const actual = document.createElement('span');
    actual.textContent = `作業 ${this.formatWorkTime(entry.actualFocusedMs)}`;
    meta.append(planned, actual);
    if (entry.extensionCount > 0) {
      const extensions = document.createElement('span');
      extensions.textContent = `延長 ${entry.extensionCount}回`;
      meta.append(extensions);
    }

    const deleteButton = document.createElement('button');
    deleteButton.type = 'button';
    deleteButton.className = 'history-delete';
    deleteButton.textContent = '削除';
    deleteButton.setAttribute(
      'aria-label',
      `${entry.topic || 'お題なし'}の記録を削除`,
    );
    deleteButton.addEventListener('click', () => {
      this.dialog.open({
        title: 'この記録を削除しますか？',
        body: `${entry.topic || 'お題なし'}の記録を削除します。`,
        allowEscape: true,
        actions: [
          {
            label: 'キャンセル',
            style: 'secondary',
            onSelect: () => this.dialog.close(),
          },
          {
            label: '削除する',
            style: 'danger',
            onSelect: () => {
              this.history = this.history.filter((item) => item.id !== entry.id);
              this.saveHistory();
              this.dialog.close();
              this.renderHistory();
              this.showToast('記録を削除しました。');
            },
          },
        ],
      });
    });

    card.append(top, meta, deleteButton);
    return card;
  }

  private bindGlobalEvents(): void {
    const unlockAudio = (): void => {
      void this.audio.unlock().then((unlocked) => {
        if (!unlocked) return;
        document.removeEventListener('pointerdown', unlockAudio, true);
        document.removeEventListener('keydown', unlockAudio, true);
      });
    };
    document.addEventListener('pointerdown', unlockAudio, true);
    document.addEventListener('keydown', unlockAudio, true);

    document.addEventListener('keydown', (event) => {
      if (
        event.repeat ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        !this.activeSession ||
        this.view !== 'focus' ||
        document.querySelector('.dialog-backdrop') ||
        this.isInteractiveTarget(event.target)
      ) {
        return;
      }

      if (event.code === 'Space') {
        event.preventDefault();
        this.togglePause();
      } else if (event.key.toLowerCase() === 'f') {
        event.preventDefault();
        this.toggleFullscreen();
      }
    });

    const refreshTimer = (): void => {
      this.updateTimerDisplay();
      if (
        document.visibilityState === 'visible' &&
        this.activeSession?.mode === 'running'
      ) {
        void this.requestWakeLock();
      }
    };

    document.addEventListener('visibilitychange', refreshTimer);
    window.addEventListener('focus', refreshTimer);
    window.addEventListener('pageshow', refreshTimer);
    document.addEventListener('fullscreenchange', () => this.updateFullscreenLabel());

    window
      .matchMedia('(prefers-color-scheme: dark)')
      .addEventListener('change', () => {
        if (this.settings.theme === 'system') this.applyTheme();
      });
  }

  private bindCommonNavigation(): void {
    this.root.querySelector('[data-action="home"]')?.addEventListener('click', (event) => {
      event.preventDefault();
      if (this.activeSession) return;
      this.renderStart();
    });
  }

  private bindPanelClose(): void {
    this.requireElement('#close-panel').addEventListener('click', () => this.renderStart());
  }

  private applyTheme(): void {
    const resolvedTheme =
      this.settings.theme === 'system'
        ? window.matchMedia('(prefers-color-scheme: dark)').matches
          ? 'dark'
          : 'light'
        : this.settings.theme;
    document.documentElement.dataset.theme = resolvedTheme;
    document.documentElement.style.colorScheme = resolvedTheme;
    document
      .querySelector<HTMLMetaElement>('meta[name="theme-color"]')
      ?.setAttribute('content', resolvedTheme === 'dark' ? '#111319' : '#f5f3f8');
  }

  private toggleFullscreen(): void {
    if (document.fullscreenElement) {
      void this.exitFullscreen();
    } else {
      this.requestFullscreen();
    }
  }

  private requestFullscreen(): void {
    try {
      const promise = document.documentElement.requestFullscreen?.();
      void promise?.catch(() => undefined);
    } catch {
      // 全画面が使えなくてもタイマーは継続する。
    }
  }

  private async exitFullscreen(): Promise<void> {
    try {
      if (document.fullscreenElement && document.exitFullscreen) {
        await document.exitFullscreen();
      }
    } catch {
      // 解除失敗はタイマー終了を妨げない。
    }
  }

  private updateFullscreenLabel(): void {
    const label = this.root.querySelector<HTMLElement>('#fullscreen-label');
    const button = this.root.querySelector<HTMLButtonElement>('#toggle-fullscreen');
    if (!label || !button) return;
    const isFullscreen = Boolean(document.fullscreenElement);
    label.textContent = isFullscreen ? '全画面を解除' : '全画面にする';
    button.setAttribute(
      'aria-label',
      isFullscreen ? '全画面を解除' : '全画面にする',
    );
  }

  private async requestWakeLock(): Promise<void> {
    if (
      (this.wakeLock && !this.wakeLock.released) ||
      document.visibilityState !== 'visible' ||
      this.activeSession?.mode !== 'running'
    ) {
      return;
    }
    if (this.wakeLockRequest) {
      this.wakeLockRetryRequested = true;
      return;
    }
    if (this.wakeLock?.released) this.wakeLock = null;

    const api = navigator.wakeLock;
    if (!api) return;
    const generation = this.wakeLockGeneration;
    const sessionId = this.activeSession.id;
    this.wakeLockRetryRequested = false;

    this.wakeLockRequest = (async () => {
      let lock: WakeLockSentinel | null = null;
      try {
        lock = await api.request('screen');
      } catch {
        return;
      }

      if (
        generation !== this.wakeLockGeneration ||
        document.visibilityState !== 'visible' ||
        this.activeSession?.mode !== 'running' ||
        this.activeSession.id !== sessionId ||
        (this.wakeLock && !this.wakeLock.released)
      ) {
        try {
          await lock.release();
        } catch {
          // 状態が変わった後の要求は保持しない。
        }
        return;
      }

      this.wakeLock = lock;
      lock.addEventListener('release', () => {
        if (this.wakeLock === lock) this.wakeLock = null;
      });
    })().finally(() => {
      this.wakeLockRequest = null;
      if (this.wakeLockRetryRequested) {
        this.wakeLockRetryRequested = false;
        void this.requestWakeLock();
      }
    });

    await this.wakeLockRequest;
  }

  private async releaseWakeLock(): Promise<void> {
    this.wakeLockGeneration += 1;
    this.wakeLockRetryRequested = false;
    const lock = this.wakeLock;
    this.wakeLock = null;
    if (!lock || lock.released) return;
    try {
      await lock.release();
    } catch {
      // Wake Lockは補助機能のため、解除失敗は無視する。
    }
  }

  private saveSettings(): boolean {
    return writeStoredValue(
      this.storage,
      STORAGE_KEYS.settings,
      this.settings,
      () => this.notifyStorageError(),
    );
  }

  private saveHistory(): boolean {
    return writeStoredValue(
      this.storage,
      STORAGE_KEYS.history,
      this.history,
      () => this.notifyStorageError(),
    );
  }

  private saveActiveSession(): boolean {
    if (!this.activeSession) return false;
    return writeStoredValue(
      this.storage,
      STORAGE_KEYS.activeSession,
      this.activeSession,
      () => this.notifyStorageError(),
    );
  }

  private notifyStorageError(): void {
    if (this.storageWarningShown) return;
    this.storageWarningShown = true;
    window.setTimeout(() => {
      this.showToast(
        '端末への保存に失敗しました。この画面を閉じるまではタイマーを利用できます。',
        'error',
        7000,
      );
    }, 0);
  }

  private showToast(
    message: string,
    tone: 'normal' | 'error' = 'normal',
    duration = 4200,
  ): void {
    const region = this.root.querySelector<HTMLElement>('#toast-region');
    if (!region) return;
    if (this.toastTimerId !== null) window.clearTimeout(this.toastTimerId);
    region.textContent = message;
    region.className = `toast visible ${tone}`;
    this.toastTimerId = window.setTimeout(() => {
      region.classList.remove('visible');
    }, duration);
  }

  private addLiveRegions(): void {
    const toast = document.createElement('div');
    toast.id = 'toast-region';
    toast.className = 'toast';
    toast.setAttribute('role', 'status');
    toast.setAttribute('aria-live', 'polite');
    toast.setAttribute('aria-atomic', 'true');
    this.root.append(toast);
  }

  private showFieldError(
    selector: string,
    message: string,
    input: HTMLInputElement,
  ): void {
    const error = this.requireElement<HTMLElement>(selector);
    error.textContent = message;
    error.hidden = false;
    input.setAttribute('aria-invalid', 'true');
    input.focus();
  }

  private hideError(selector: string, input: HTMLInputElement): void {
    const error = this.root.querySelector<HTMLElement>(selector);
    if (error) {
      error.hidden = true;
      error.textContent = '';
    }
    input.removeAttribute('aria-invalid');
  }

  private formatDate(timestamp: number): string {
    try {
      return new Intl.DateTimeFormat('ja-JP', {
        month: 'numeric',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }).format(new Date(timestamp));
    } catch {
      return '日時不明';
    }
  }

  private formatWorkTime(milliseconds: number): string {
    if (milliseconds < 60_000) {
      return `${Math.max(0, Math.round(milliseconds / 1000))}秒`;
    }
    return `${Math.max(1, Math.round(milliseconds / 60_000))}分`;
  }

  private isInteractiveTarget(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false;
    return Boolean(
      target.closest(
        'input, textarea, select, button, a, [contenteditable="true"], [role="dialog"]',
      ),
    );
  }

  private getStorage(): Storage | null {
    try {
      return window.localStorage;
    } catch {
      return null;
    }
  }

  private hasStorageKey(key: string): boolean {
    try {
      return this.storage?.getItem(key) !== null;
    } catch {
      return false;
    }
  }

  private requireElement<T extends Element = HTMLElement>(selector: string): T {
    const element = this.root.querySelector<T>(selector);
    if (!element) throw new Error(`Required element not found: ${selector}`);
    return element;
  }

  private clearTimer(): void {
    if (this.timerId !== null) {
      window.clearInterval(this.timerId);
      this.timerId = null;
    }
  }
}
