import type {
  ActiveSession,
  AmbientSound,
  AppView,
  HistoryEntry,
  PhaseDraft,
  TimerRecipe,
  ResultKind,
  Settings,
  SoundPreset,
  Theme,
  TimerMode,
} from './types';
import { CompletionAudio } from './core/audio';
import {
  createBackup,
  MAX_BACKUP_BYTES,
  mergeBackupHistory,
  parseBackupText,
  replaceWithBackup,
  serializeBackup,
  type OneDrawBackup,
} from './core/backup';
import {
  aggregateByDay,
  buildMonthCalendar,
  calculateStats,
  formatCalmFocusedDuration,
  formatFocusedDuration,
  getEntriesForDate,
  toLocalDateKey,
} from './core/history-aggregate';
import {
  addFavoritePhaseRecipe,
  createPhasedTimerRecipe,
  createRepeatedPhaseDrafts,
  createTimerRecipe,
  phaseDraftsFromRecipe,
  removeFavoritePhaseRecipe,
} from './core/quick-start';
import {
  formatTabTimerTitle,
  getSessionSignalMessage,
  tryVibrate,
  type SessionSignal,
} from './core/notifications';
import {
  addFiveMinutesToCurrentPhase,
  advancePhaseWithCarry,
  createPhaseDrafts,
  createPhasedSession,
  extendPhasedSession,
  getCurrentPhase,
  getPhaseProgressPercent,
  getPhaseRemainingMs,
  pausePhasedSession,
  preparePhasedForFinish,
  resolvePhasedSession,
  resumePhasedSession,
  validatePhaseDrafts,
} from './core/phase-engine';
import {
  addHistoryEntry,
  awaitResult,
  createHistoryEntry,
  createId,
  createSession,
  extendSession,
  markCompletionSignalHandled,
  pauseSession,
  resumeSession,
} from './core/session';
import {
  clearAllOneDrawData,
  DEFAULT_SETTINGS,
  LEGACY_STORAGE_KEYS,
  migrateStorage,
  readActiveSession,
  readHistory,
  readSettings,
  removeStoredValue,
  STORAGE_KEYS,
  writeStoredValue,
} from './core/storage';
import {
  formatEndTime,
  formatCalmRemainingTime,
  formatRemainingTime,
  getProgressPercent,
  getRemainingMs,
  hasExpired,
} from './core/timer';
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
  type TopicData,
  type TopicGeneratorState,
} from './core/topic-generator';
import {
  registerServiceWorker,
  type PwaController,
  type PwaState,
} from './pwa/register-service-worker';
import { DialogController } from './ui/dialog';
import {
  focusView,
  historyView,
  settingsView,
  startView,
} from './ui/views';

const INITIAL_HISTORY_PAGE_SIZE = 20;

export class OneDrawApp {
  private readonly root: HTMLElement;
  private readonly storage: Storage | null;
  private readonly audio = new CompletionAudio();
  private readonly dialog = new DialogController();
  private readonly pwa: PwaController;
  private settings: Settings;
  private history: HistoryEntry[];
  private activeSession: ActiveSession | null;
  private topicGenerator: TopicGeneratorState;
  private topicData: TopicData | null = null;
  private topicDataPromise: Promise<TopicData | null> | null = null;
  private view: AppView = 'start';
  private selectedDuration: number;
  private selectedTimerMode: TimerMode;
  private draftTopic = '';
  private phaseDrafts: PhaseDraft[] = createPhaseDrafts(60);
  private historyTab: 'history' | 'calendar' = 'history';
  private historyVisibleCount = INITIAL_HISTORY_PAGE_SIZE;
  private calendarMonth = new Date(
    new Date().getFullYear(),
    new Date().getMonth(),
    1,
  );
  private selectedDateKey = toLocalDateKey(new Date());
  private timerId: number | null = null;
  private toastTimerId: number | null = null;
  private visualNotificationTimerId: number | null = null;
  private isStarting = false;
  private phaseOperationLocked = false;
  private pendingSessionSignal: SessionSignal | null = null;
  private sessionSignalTitle: string | null = null;
  private sessionSignalTitleUntil = 0;
  private ambientPreviewing = false;
  private storageWarningShown = false;
  private migrationFailed = false;
  private wakeLock: WakeLockSentinel | null = null;
  private wakeLockRequest: Promise<void> | null = null;
  private wakeLockRetryRequested = false;
  private wakeLockGeneration = 0;
  private pwaState: PwaState = {
    registrationStatus: 'idle',
    updateWaiting: false,
    installAvailable: false,
    installed: false,
    controllerRevision: 0,
  };
  private updateRequested = false;

  constructor(root: HTMLElement) {
    this.root = root;
    this.storage = this.getStorage();
    const hasV2State =
      this.hasStorageKey(STORAGE_KEYS.schemaVersion) ||
      this.hasStorageKey(STORAGE_KEYS.settings) ||
      this.hasStorageKey(STORAGE_KEYS.history);
    const hadStoredSession =
      this.hasStorageKey(STORAGE_KEYS.activeSession) ||
      (!hasV2State &&
        this.hasStorageKey(LEGACY_STORAGE_KEYS.activeSession));
    const migration = migrateStorage(this.storage);
    this.migrationFailed = migration.attempted && !migration.succeeded;
    this.settings = readSettings(this.storage);
    this.history = readHistory(this.storage);
    this.activeSession = readActiveSession(this.storage);
    this.topicGenerator = this.readTopicGenerator();
    this.selectedDuration = this.settings.defaultDurationMinutes;
    this.selectedTimerMode = this.settings.defaultTimerMode;

    this.bindGlobalEvents();
    this.applyTheme();
    this.pwa = registerServiceWorker({
      onStateChange: (state) => this.handlePwaStateChange(state),
    });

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
    } else if (hasExpired(this.activeSession)) {
      this.handleExpiry();
    } else {
      this.renderFocus();
      if (this.activeSession?.mode === 'awaiting-result') {
        this.openResultDialog();
      }
    }

    if (this.migrationFailed) {
      window.setTimeout(() => {
        this.showToast(
          '以前のデータを新しい形式へ保存できませんでした。元のデータは変更されていません。',
          'error',
          7000,
        );
      }, 0);
    }
  }

  private renderStart(): void {
    this.stopAmbientPlayback();
    this.clearTimer();
    this.resetSessionSignalPresentation();
    this.view = 'start';
    this.root.innerHTML = startView(
      this.selectedDuration,
      this.history.length,
      this.selectedTimerMode,
      {
        hasLastSetup: this.settings.quickStart.lastUsed !== null,
        favoritePhaseCount:
          this.settings.quickStart.favoritePhases.length,
      },
    );
    this.addLiveRegions();
    this.bindCommonNavigation();

    const form = this.requireElement<HTMLFormElement>('#start-form');
    const topic = this.requireElement<HTMLInputElement>('#topic');
    const topicCount = this.requireElement<HTMLOutputElement>('#topic-count');
    const customDuration =
      this.requireElement<HTMLInputElement>('#custom-duration');
    const simpleSettings = this.requireElement<HTMLElement>(
      '#simple-timer-settings',
    );
    const phaseSettings = this.requireElement<HTMLElement>(
      '#phase-timer-settings',
    );
    const presetButtons = [
      ...this.root.querySelectorAll<HTMLButtonElement>('[data-duration]'),
    ];
    const modeInputs = [
      ...this.root.querySelectorAll<HTMLInputElement>(
        'input[name="timer-mode"]',
      ),
    ];
    const favoriteSelect =
      this.requireElement<HTMLSelectElement>('#phase-favorite-select');
    const loadFavorite =
      this.requireElement<HTMLButtonElement>('#load-phase-favorite');
    const saveFavorite =
      this.requireElement<HTMLButtonElement>('#save-phase-favorite');
    const deleteFavorite =
      this.requireElement<HTMLButtonElement>('#delete-phase-favorite');

    topic.value = this.draftTopic;
    topicCount.textContent = `${topic.value.length} / 100`;
    topic.addEventListener('input', () => {
      this.draftTopic = topic.value;
      topicCount.textContent = `${topic.value.length} / 100`;
      this.hideError('#topic-error', topic);
    });

    this.requireElement('#open-topic-maker').addEventListener('click', () => {
      this.draftTopic = topic.value;
      void this.openTopicMaker();
    });

    modeInputs.forEach((input) => {
      input.addEventListener('change', () => {
        if (!input.checked) return;
        this.selectedTimerMode = input.value as TimerMode;
        const phased = this.selectedTimerMode === 'phased';
        simpleSettings.hidden = phased;
        phaseSettings.hidden = !phased;
        if (phased) this.renderPhaseEditor();
      });
    });

    this.populateFavoritePhaseSelect(favoriteSelect);
    const syncFavoriteButtons = (): void => {
      const hasSelection = favoriteSelect.value !== '';
      loadFavorite.disabled = !hasSelection;
      deleteFavorite.disabled = !hasSelection;
    };
    favoriteSelect.addEventListener('change', syncFavoriteButtons);
    syncFavoriteButtons();

    this.requireElement<HTMLButtonElement>('#restore-last-setup')
      .addEventListener('click', () => {
        const recipe = this.settings.quickStart.lastUsed;
        if (!recipe) return;
        this.applyTimerRecipe(recipe, '前回の設定を呼び出しました。');
      });

    this.root
      .querySelectorAll<HTMLButtonElement>('[data-repeat-minutes]')
      .forEach((button) => {
        button.addEventListener('click', () => {
          const minutes = Number(button.dataset.repeatMinutes);
          const count = Number(button.dataset.repeatCount);
          const drafts = createRepeatedPhaseDrafts(minutes, count);
          if (!drafts) return;
          this.selectedTimerMode = 'phased';
          this.phaseDrafts = drafts;
          this.renderStart();
          this.showToast(`${minutes}分 × ${count}回を設定しました。`);
          this.focusAfterStartRender('#phase-settings-title');
        });
      });

    loadFavorite.addEventListener('click', () => {
      const favorite = this.settings.quickStart.favoritePhases.find(
        (candidate) => candidate.id === favoriteSelect.value,
      );
      if (!favorite) return;
      this.applyTimerRecipe(
        { mode: 'phased', phases: favorite.phases },
        'お気に入り工程を呼び出しました。',
      );
    });

    saveFavorite.addEventListener('click', () => {
      const recipe = createPhasedTimerRecipe(this.phaseDrafts);
      if (!recipe) {
        this.applyPhaseValidationToDom();
        this.requireElement<HTMLElement>('#phase-error-summary').focus();
        return;
      }
      const current = this.settings.quickStart;
      const next = addFavoritePhaseRecipe(current, recipe);
      if (next === current) {
        const atLimit = current.favoritePhases.length >= 5;
        this.showToast(
          atLimit
            ? 'お気に入り工程は5件まで保存できます。'
            : '同じ工程配分はすでに保存されています。',
          atLimit ? 'error' : 'normal',
        );
        return;
      }
      this.settings = { ...this.settings, quickStart: next };
      const saved = this.saveSettings();
      this.renderStart();
      if (saved) {
        this.showToast('現在の工程配分をお気に入りへ保存しました。');
      }
      this.focusAfterStartRender('#phase-favorite-select');
    });

    deleteFavorite.addEventListener('click', () => {
      const id = favoriteSelect.value;
      if (!id) return;
      this.dialog.open({
        title: 'お気に入り工程を削除しますか？',
        body: '保存した工程配分だけを削除します。履歴には影響しません。',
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
              const next = removeFavoritePhaseRecipe(
                this.settings.quickStart,
                id,
              );
              if (next === this.settings.quickStart) {
                this.dialog.close();
                return;
              }
              this.settings = { ...this.settings, quickStart: next };
              const saved = this.saveSettings();
              this.dialog.close();
              this.renderStart();
              if (saved) {
                this.showToast('お気に入り工程を削除しました。');
              }
              this.focusAfterStartRender('#phase-favorite-select');
            },
          },
        ],
      });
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
          !hasCustomValue &&
          Number(button.dataset.duration) === this.selectedDuration;
        button.setAttribute('aria-pressed', String(selected));
      });
      this.hideError('#duration-error', customDuration);
    });

    this.root
      .querySelectorAll<HTMLButtonElement>('[data-phase-preset]')
      .forEach((button) => {
        button.addEventListener('click', () => {
          const preset = Number(button.dataset.phasePreset);
          if (preset !== 30 && preset !== 60 && preset !== 90) return;
          this.phaseDrafts = createPhaseDrafts(preset);
          this.renderPhaseEditor();
          this.showToast(`${preset}分の時間配分を設定しました。`);
        });
      });

    this.requireElement<HTMLButtonElement>('#add-phase').addEventListener(
      'click',
      () => {
        if (this.phaseDrafts.length >= 6) return;
        this.phaseDrafts = [
          ...this.phaseDrafts,
          {
            id: createId(),
            name: `工程${this.phaseDrafts.length + 1}`,
            durationMinutes: 5,
          },
        ];
        this.renderPhaseEditor();
        this.root
          .querySelector<HTMLInputElement>(
            `[data-phase-id="${this.phaseDrafts.at(-1)?.id}"][data-phase-field="name"]`,
          )
          ?.focus();
      },
    );

    this.renderPhaseEditor();

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      if (this.isStarting || this.activeSession) return;

      const trimmedTopic = topic.value.trim();
      this.draftTopic = topic.value;
      if (trimmedTopic.length > 100) {
        this.showFieldError(
          '#topic-error',
          'お題は100文字以内で入力してください。',
          topic,
        );
        return;
      }

      let session: ActiveSession;
      if (this.selectedTimerMode === 'phased') {
        const validation = validatePhaseDrafts(this.phaseDrafts);
        this.applyPhaseValidationToDom();
        if (!validation.valid) {
          const summary =
            this.requireElement<HTMLElement>('#phase-error-summary');
          summary.focus();
          return;
        }
        session = createPhasedSession(trimmedTopic, this.phaseDrafts);
      } else {
        const duration = this.readDuration(customDuration);
        if (duration === null) return;
        session = createSession(trimmedTopic, duration);
      }

      const recipe = createTimerRecipe(
        session.timerMode,
        session.initialPlannedMs / 60_000,
        this.phaseDrafts,
      );
      if (recipe) {
        this.settings = {
          ...this.settings,
          quickStart: {
            ...this.settings.quickStart,
            lastUsed: recipe,
          },
        };
        this.saveSettings();
      }

      this.isStarting = true;
      void this.audio.unlock();
      this.activeSession = session;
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
      this.historyVisibleCount = INITIAL_HISTORY_PAGE_SIZE;
      this.renderHistory();
    });
  }

  private populateFavoritePhaseSelect(
    select: HTMLSelectElement,
  ): void {
    this.settings.quickStart.favoritePhases.forEach((favorite, index) => {
      const option = document.createElement('option');
      option.value = favorite.id;
      const totalMinutes = favorite.phases.reduce(
        (total, phase) => total + phase.durationMinutes,
        0,
      );
      const names = favorite.phases
        .slice(0, 2)
        .map((phase) => phase.name)
        .join(' → ');
      option.textContent = `${index + 1}. ${names}${
        favorite.phases.length > 2 ? ' ほか' : ''
      }（${totalMinutes}分）`;
      select.append(option);
    });
  }

  private applyTimerRecipe(recipe: TimerRecipe, message: string): void {
    if (recipe.mode === 'simple') {
      this.selectedTimerMode = 'simple';
      this.selectedDuration = recipe.durationMinutes;
    } else {
      const drafts = phaseDraftsFromRecipe(recipe);
      if (!drafts) {
        this.showToast('この設定は呼び出せませんでした。', 'error');
        return;
      }
      this.selectedTimerMode = 'phased';
      this.phaseDrafts = drafts;
    }
    this.renderStart();
    this.showToast(message);
    this.focusAfterStartRender('#start-button');
  }

  private focusAfterStartRender(selector: string): void {
    window.setTimeout(() => {
      this.root.querySelector<HTMLElement>(selector)?.focus();
    }, 0);
  }

  private renderPhaseEditor(): void {
    const editor = this.root.querySelector<HTMLElement>('#phase-editor');
    if (!editor) return;
    editor.replaceChildren();

    this.phaseDrafts.forEach((draft, index) => {
      const card = document.createElement('article');
      card.className = 'phase-editor-row';

      const indexLabel = document.createElement('span');
      indexLabel.className = 'phase-index';
      indexLabel.textContent = String(index + 1);
      indexLabel.setAttribute('aria-hidden', 'true');

      const nameGroup = document.createElement('div');
      nameGroup.className = 'phase-input-group';
      const nameLabel = document.createElement('label');
      const nameId = `phase-name-${draft.id}`;
      nameLabel.htmlFor = nameId;
      nameLabel.textContent = '工程名';
      const name = document.createElement('input');
      name.id = nameId;
      name.className = 'text-input phase-name-input';
      name.type = 'text';
      name.maxLength = 20;
      name.value = draft.name;
      name.dataset.phaseId = draft.id;
      name.dataset.phaseField = 'name';
      const nameError = document.createElement('p');
      nameError.className = 'field-error';
      nameError.dataset.phaseError = `${draft.id}:name`;
      nameError.hidden = true;
      name.addEventListener('input', () => {
        this.updatePhaseDraft(draft.id, { name: name.value });
        this.applyPhaseValidationToDom();
      });
      nameGroup.append(nameLabel, name, nameError);

      const timeGroup = document.createElement('div');
      timeGroup.className = 'phase-input-group phase-minutes-group';
      const timeLabel = document.createElement('label');
      const timeId = `phase-time-${draft.id}`;
      timeLabel.htmlFor = timeId;
      timeLabel.textContent = '分';
      const time = document.createElement('input');
      time.id = timeId;
      time.className = 'text-input phase-time-input';
      time.type = 'number';
      time.inputMode = 'numeric';
      time.min = '1';
      time.max = '180';
      time.step = '1';
      time.value = String(draft.durationMinutes);
      time.dataset.phaseId = draft.id;
      time.dataset.phaseField = 'duration';
      const timeError = document.createElement('p');
      timeError.className = 'field-error';
      timeError.dataset.phaseError = `${draft.id}:duration`;
      timeError.hidden = true;
      time.addEventListener('input', () => {
        this.updatePhaseDraft(draft.id, {
          durationMinutes: Number(time.value),
        });
        this.applyPhaseValidationToDom();
      });
      timeGroup.append(timeLabel, time, timeError);

      const actions = document.createElement('div');
      actions.className = 'phase-row-actions';
      actions.append(
        this.createPhaseActionButton(
          '↑',
          `${draft.name || `工程${index + 1}`}を1つ上へ`,
          index === 0,
          () => this.movePhase(index, -1),
        ),
        this.createPhaseActionButton(
          '↓',
          `${draft.name || `工程${index + 1}`}を1つ下へ`,
          index === this.phaseDrafts.length - 1,
          () => this.movePhase(index, 1),
        ),
        this.createPhaseActionButton(
          '削除',
          `${draft.name || `工程${index + 1}`}を削除`,
          this.phaseDrafts.length <= 2,
          () => {
            this.phaseDrafts = this.phaseDrafts.filter(
              (phase) => phase.id !== draft.id,
            );
            this.renderPhaseEditor();
          },
        ),
      );

      card.append(indexLabel, nameGroup, timeGroup, actions);
      editor.append(card);
    });

    const addButton =
      this.root.querySelector<HTMLButtonElement>('#add-phase');
    if (addButton) {
      addButton.disabled = this.phaseDrafts.length >= 6;
      addButton.setAttribute(
        'aria-describedby',
        this.phaseDrafts.length >= 6 ? 'phase-limit-hint' : '',
      );
    }
    this.applyPhaseValidationToDom();
  }

  private createPhaseActionButton(
    label: string,
    accessibleLabel: string,
    disabled: boolean,
    onClick: () => void,
  ): HTMLButtonElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'phase-action-button';
    button.textContent = label;
    button.setAttribute('aria-label', accessibleLabel);
    button.disabled = disabled;
    button.addEventListener('click', onClick);
    return button;
  }

  private updatePhaseDraft(
    id: string,
    update: Partial<Pick<PhaseDraft, 'name' | 'durationMinutes'>>,
  ): void {
    this.phaseDrafts = this.phaseDrafts.map((draft) =>
      draft.id === id ? { ...draft, ...update } : draft,
    );
  }

  private movePhase(index: number, offset: -1 | 1): void {
    const target = index + offset;
    if (target < 0 || target >= this.phaseDrafts.length) return;
    const phases = [...this.phaseDrafts];
    const current = phases[index];
    const replacement = phases[target];
    if (!current || !replacement) return;
    phases[index] = replacement;
    phases[target] = current;
    this.phaseDrafts = phases;
    this.renderPhaseEditor();
    this.root
      .querySelector<HTMLButtonElement>(
        `.phase-editor-row:nth-child(${target + 1}) .phase-action-button`,
      )
      ?.focus();
  }

  private applyPhaseValidationToDom(): void {
    const validation = validatePhaseDrafts(this.phaseDrafts);
    const total = this.root.querySelector<HTMLElement>('#phase-total');
    if (total) total.textContent = `合計 ${validation.totalMinutes}分`;

    this.root
      .querySelectorAll<HTMLElement>('[data-phase-error]')
      .forEach((error) => {
        const key = error.dataset.phaseError ?? '';
        const message = validation.errors[key] ?? '';
        error.textContent = message;
        error.hidden = message === '';
      });
    this.root
      .querySelectorAll<HTMLInputElement>('[data-phase-id]')
      .forEach((input) => {
        const field = input.dataset.phaseField;
        const id = input.dataset.phaseId;
        const key = field === 'name' ? `${id}:name` : `${id}:duration`;
        if (validation.errors[key]) input.setAttribute('aria-invalid', 'true');
        else input.removeAttribute('aria-invalid');
      });

    const summary = this.root.querySelector<HTMLElement>(
      '#phase-error-summary',
    );
    if (summary) {
      const message =
        validation.errors.form ??
        validation.errors.total ??
        Object.values(validation.errors)[0] ??
        '';
      summary.textContent = message;
      summary.hidden = message === '';
    }
  }

  private async openTopicMaker(): Promise<void> {
    const data = await this.loadTopicData();
    if (!data) {
      this.showToast(
        'お題メーカーを読み込めませんでした。タイマーはそのまま使えます。',
        'error',
        6500,
      );
      return;
    }

    const initial = rerollAllTopicCategories(
      data,
      this.topicGenerator,
    );
    this.topicGenerator = initial.state;
    this.saveTopicGenerator();

    const content = document.createElement('div');
    content.className = 'topic-maker-content';
    let topicDialog: HTMLElement | null = null;
    const updateActionState = (): void => {
      const hasEnabledCategory = TOPIC_CATEGORY_IDS.some(
        (categoryId) =>
          this.topicGenerator.categories[categoryId].enabled,
      );
      topicDialog
        ?.querySelector<HTMLButtonElement>('#topic-reroll-all')
        ?.toggleAttribute('disabled', !hasEnabledCategory);
      topicDialog
        ?.querySelector<HTMLButtonElement>('#topic-use-result')
        ?.toggleAttribute('disabled', !hasEnabledCategory);
    };
    const renderContent = (): void => {
      this.renderTopicMakerContent(content, data, renderContent);
      updateActionState();
    };
    renderContent();

    this.dialog.open({
      title: 'お題に迷ったら',
      body: '使う項目を選び、残したい言葉には鍵をかけられます。',
      content,
      allowEscape: true,
      actions: [
        {
          label: '閉じる',
          style: 'secondary',
          onSelect: () => this.dialog.close(),
        },
        {
          id: 'topic-reroll-all',
          label: 'もう一度',
          style: 'secondary',
          onSelect: () => {
            const result = rerollAllTopicCategories(
              data,
              this.topicGenerator,
            );
            this.topicGenerator = result.state;
            this.saveTopicGenerator();
            renderContent();
            if (result.status === 'all-locked') {
              this.showToast(
                'すべて固定中です。変えたい項目の鍵を外してください。',
              );
            } else if (result.status === 'no-enabled-categories') {
              this.showToast('使う項目を1つ以上選んでください。');
            }
          },
        },
        {
          id: 'topic-use-result',
          label: 'このお題を使う',
          style: 'primary',
          onSelect: () => {
            const result = buildTopicText(this.topicGenerator);
            if (!result.text) {
              this.showToast('使う項目を1つ以上選んでください。');
              return;
            }
            this.draftTopic = result.text;
            this.dialog.close();
            const input = this.root.querySelector<HTMLInputElement>('#topic');
            const count =
              this.root.querySelector<HTMLOutputElement>('#topic-count');
            if (input) {
              input.value = result.text;
              input.focus();
            }
            if (count) count.textContent = `${result.text.length} / 100`;
            this.showToast('お題欄へ反映しました。');
          },
        },
      ],
      onOpen: (dialog) => {
        topicDialog = dialog;
        updateActionState();
      },
    });
  }

  private renderTopicMakerContent(
    content: HTMLElement,
    data: TopicData,
    rerender: () => void,
  ): void {
    content.replaceChildren();
    const rows = document.createElement('div');
    rows.className = 'topic-category-list';

    TOPIC_CATEGORY_IDS.forEach((categoryId) => {
      const state = this.topicGenerator.categories[categoryId];
      const category = data.categories[categoryId];
      const row = document.createElement('article');
      row.className = 'topic-category-row';

      const useLabel = document.createElement('label');
      useLabel.className = 'topic-use-control';
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = state.enabled;
      const labelText = document.createElement('span');
      labelText.textContent = category.label;
      useLabel.append(checkbox, labelText);

      const value = document.createElement('strong');
      value.className = 'topic-result';
      value.textContent = state.value ?? '未抽選';

      const controls = document.createElement('div');
      controls.className = 'topic-row-controls';
      const lock = document.createElement('button');
      lock.type = 'button';
      lock.className = 'topic-control-button';
      lock.textContent = state.locked ? '固定中' : '固定する';
      lock.setAttribute('aria-pressed', String(state.locked));
      lock.disabled = state.value === null;
      const reroll = document.createElement('button');
      reroll.type = 'button';
      reroll.className = 'topic-control-button';
      reroll.textContent = 'この項目だけ変える';
      reroll.disabled = !state.enabled || state.locked;
      controls.append(lock, reroll);

      checkbox.addEventListener('change', () => {
        this.topicGenerator = setTopicCategoryEnabled(
          this.topicGenerator,
          categoryId,
          checkbox.checked,
        );
        if (
          checkbox.checked &&
          this.topicGenerator.categories[categoryId].value === null
        ) {
          this.topicGenerator = rerollTopicCategory(
            data,
            this.topicGenerator,
            categoryId,
          ).state;
        }
        this.saveTopicGenerator();
        rerender();
      });
      lock.addEventListener('click', () => {
        this.topicGenerator = setTopicCategoryLocked(
          this.topicGenerator,
          categoryId,
          !state.locked,
        );
        this.saveTopicGenerator();
        rerender();
      });
      reroll.addEventListener('click', () => {
        this.topicGenerator = rerollTopicCategory(
          data,
          this.topicGenerator,
          categoryId,
        ).state;
        this.saveTopicGenerator();
        rerender();
      });

      row.append(useLabel, value, controls);
      rows.append(row);
    });

    const generated = document.createElement('p');
    generated.className = 'generated-topic';
    generated.setAttribute('aria-live', 'polite');
    const topic = buildTopicText(this.topicGenerator);
    generated.textContent =
      topic.text || '使う項目を1つ以上選んでください。';
    content.append(rows, generated);
  }

  private async loadTopicData(): Promise<TopicData | null> {
    if (this.topicData) return this.topicData;
    this.topicDataPromise ??= (async () => {
      try {
        const response = await fetch(
          new URL('data/topics.ja.json', document.baseURI),
          { credentials: 'same-origin' },
        );
        if (!response.ok) return null;
        const data = parseTopicData(await response.json());
        if (data) this.topicData = data;
        return data;
      } catch {
        return null;
      }
    })();
    return this.topicDataPromise;
  }

  private renderFocus(): void {
    if (!this.activeSession) {
      this.renderStart();
      return;
    }

    if (
      this.activeSession.timerMode === 'phased' &&
      this.activeSession.mode === 'running'
    ) {
      const resolution = resolvePhasedSession(this.activeSession);
      this.activeSession = resolution.session;
      if (resolution.didFinish || hasExpired(this.activeSession)) {
        this.handleExpiry(true);
        return;
      }
      if (resolution.transitionedPhaseCount > 0) {
        this.queuePhaseSignal(resolution.transitionedPhaseCount);
        this.saveActiveSession();
      }
    } else if (hasExpired(this.activeSession)) {
      this.handleExpiry();
      return;
    }

    this.clearTimer();
    this.view = 'focus';
    this.root.innerHTML = focusView(
      this.activeSession,
      this.settings.soundEnabled,
      this.settings.phaseSoundEnabled,
      this.settings.ambientEnabled,
      this.settings.ambientVolume,
      this.settings.lowPressureEnabled,
    );
    this.addLiveRegions();
    this.bindCommonNavigation();

    const topicElement = this.requireElement<HTMLElement>('#focus-topic');
    topicElement.textContent = this.activeSession.topic || 'お題なし';
    const currentPhase = getCurrentPhase(this.activeSession);
    const currentPhaseName =
      this.root.querySelector<HTMLElement>('#current-phase-name');
    if (currentPhaseName && currentPhase) {
      currentPhaseName.textContent = currentPhase.name;
    }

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
    this.root
      .querySelector('#toggle-phase-sound')
      ?.addEventListener('click', () => {
        this.settings = {
          ...this.settings,
          phaseSoundEnabled: !this.settings.phaseSoundEnabled,
        };
        if (this.settings.phaseSoundEnabled) void this.audio.unlock();
        this.saveSettings();
        this.renderFocus();
        this.root
          .querySelector<HTMLButtonElement>('#toggle-phase-sound')
          ?.focus();
      });
    this.requireElement('#toggle-ambient').addEventListener('click', () => {
      this.settings = {
        ...this.settings,
        ambientEnabled: !this.settings.ambientEnabled,
      };
      if (this.settings.ambientEnabled) void this.audio.unlock();
      this.saveSettings();
      this.renderFocus();
      this.root.querySelector<HTMLButtonElement>('#toggle-ambient')?.focus();
    });
    const focusAmbientVolume =
      this.requireElement<HTMLInputElement>('#focus-ambient-volume');
    const focusAmbientVolumeOutput =
      this.requireElement<HTMLOutputElement>(
        '#focus-ambient-volume-output',
      );
    focusAmbientVolume.addEventListener('input', () => {
      this.updateAmbientVolume(
        Number(focusAmbientVolume.value),
        focusAmbientVolume,
        focusAmbientVolumeOutput,
      );
    });
    this.requireElement('#toggle-fullscreen').addEventListener('click', () => {
      this.toggleFullscreen();
    });
    this.root
      .querySelector('#add-phase-time')
      ?.addEventListener('click', () => this.addTimeToPhase());
    this.root
      .querySelector('#advance-phase')
      ?.addEventListener('click', () => this.confirmAdvancePhase());

    this.updateFullscreenLabel();
    this.timerId = window.setInterval(() => this.updateTimerDisplay(), 500);
    this.updateTimerDisplay();

    if (this.pendingSessionSignal) {
      const signal = this.pendingSessionSignal;
      this.pendingSessionSignal = null;
      this.presentSessionSignal(signal);
    }

    this.syncAmbientPlayback();
    if (this.activeSession.mode === 'running') void this.requestWakeLock();
  }

  private togglePause(): void {
    if (!this.activeSession) return;
    if (hasExpired(this.activeSession)) {
      this.handleExpiry();
      return;
    }

    if (this.activeSession.mode === 'running') {
      this.activeSession =
        this.activeSession.timerMode === 'phased'
          ? pausePhasedSession(this.activeSession)
          : pauseSession(this.activeSession);
      if (hasExpired(this.activeSession)) {
        this.handleExpiry(true);
        return;
      }
      void this.releaseWakeLock();
    } else if (this.activeSession.mode === 'paused') {
      this.activeSession =
        this.activeSession.timerMode === 'phased'
          ? resumePhasedSession(this.activeSession)
          : resumeSession(this.activeSession);
    } else {
      return;
    }

    this.saveActiveSession();
    this.renderFocus();
    this.root.querySelector<HTMLButtonElement>('#pause-resume')?.focus();
  }

  private addTimeToPhase(): void {
    if (!this.activeSession || this.phaseOperationLocked) return;
    this.phaseOperationLocked = true;
    const result = addFiveMinutesToCurrentPhase(
      this.activeSession,
      Date.now(),
    );
    this.activeSession = result.session;
    if (result.didFinish) {
      this.phaseOperationLocked = false;
      this.handleExpiry(true);
      return;
    }
    if (result.transitionedPhaseCount > 0) {
      this.queuePhaseSignal(result.transitionedPhaseCount);
    }
    if (result.added) {
      this.saveActiveSession();
      this.renderFocus();
      this.showToast('現在の工程と全体へ5分追加しました。');
    } else {
      if (result.transitionedPhaseCount > 0) {
        this.saveActiveSession();
        this.renderFocus();
      }
      if (result.reason) {
      this.showToast(result.reason, 'error');
      }
    }
    this.phaseOperationLocked = false;
  }

  private confirmAdvancePhase(): void {
    if (
      !this.activeSession ||
      this.activeSession.timerMode !== 'phased' ||
      this.activeSession.mode !== 'running' ||
      this.activeSession.currentPhaseIndex === null ||
      this.phaseOperationLocked
    ) {
      return;
    }
    const current = getCurrentPhase(this.activeSession);
    const expectedPhaseIndex = this.activeSession.currentPhaseIndex;
    const next =
      this.activeSession.phases[expectedPhaseIndex + 1];
    if (!current || !next) return;
    const expectedPhaseId = current.id;
    const remainingMinutes = Math.ceil(
      getPhaseRemainingMs(this.activeSession) / 60_000,
    );

    this.dialog.open({
      title: '次の工程へ進みますか？',
      body: `「${current.name}」を終えて「${next.name}」へ進みます。残り${remainingMinutes}分は次の工程へ加わり、全体の終了時刻は変わりません。`,
      allowEscape: true,
      actions: [
        {
          label: '戻る',
          style: 'secondary',
          onSelect: () => this.dialog.close(),
        },
        {
          label: '次へ進む',
          style: 'primary',
          onSelect: () => {
            if (!this.activeSession || this.phaseOperationLocked) return;
            this.phaseOperationLocked = true;
            if (
              this.activeSession.currentPhaseIndex !==
                expectedPhaseIndex ||
              getCurrentPhase(this.activeSession)?.id !==
                expectedPhaseId
            ) {
              this.dialog.close();
              this.phaseOperationLocked = false;
              this.renderFocus();
              this.showToast(
                '工程が自動で切り替わったため、現在の工程を表示しました。',
              );
              return;
            }
            const result = advancePhaseWithCarry(
              this.activeSession,
              Date.now(),
            );
            this.activeSession = result.session;
            this.dialog.close();
            if (result.didFinish) {
              this.phaseOperationLocked = false;
              this.handleExpiry(true);
              return;
            }
            const phaseChanged =
              result.transitionedPhaseCount > 0 ||
              this.activeSession.currentPhaseIndex !==
                expectedPhaseIndex ||
              getCurrentPhase(this.activeSession)?.id !==
                expectedPhaseId;
            if (result.advanced || phaseChanged) {
              this.queuePhaseSignal(
                Math.max(1, result.transitionedPhaseCount),
              );
              this.saveActiveSession();
              this.renderFocus();
            }
            if (!result.advanced && phaseChanged) {
              this.showToast(
                '工程が自動で切り替わったため、現在の工程を表示しました。',
              );
            }
            window.setTimeout(() => {
              this.phaseOperationLocked = false;
            }, 0);
          },
        },
      ],
    });
  }

  private openManualFinishDialog(): void {
    if (!this.activeSession || this.activeSession.mode === 'awaiting-result') {
      return;
    }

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
            const now = Date.now();
            if (this.activeSession.timerMode === 'phased') {
              this.activeSession = preparePhasedForFinish(
                this.activeSession,
                now,
              );
            }
            this.dialog.close();
            this.activeSession = awaitResult(
              this.activeSession,
              now,
              true,
            );
            this.resetSessionSignalPresentation();
            this.saveActiveSession();
            void this.releaseWakeLock();
            this.renderFocus();
            this.openResultDialog();
          },
        },
      ],
    });
  }

  private openResultDialog(completionNotification = false): void {
    if (
      !this.activeSession ||
      this.activeSession.mode !== 'awaiting-result'
    ) {
      return;
    }

    const content = document.createElement('div');
    content.className = 'result-memo-field';
    const labelRow = document.createElement('div');
    labelRow.className = 'label-row';
    const label = document.createElement('label');
    label.htmlFor = 'result-memo';
    label.textContent = 'メモ（任意）';
    const count = document.createElement('output');
    count.htmlFor = 'result-memo';
    const textarea = document.createElement('textarea');
    textarea.id = 'result-memo';
    textarea.className = 'text-area';
    textarea.maxLength = 200;
    textarea.rows = 4;
    textarea.placeholder = '例：顔まで完成。次は服の影から。';
    textarea.value = this.activeSession.draftMemo;
    count.textContent = `${textarea.value.length} / 200`;
    labelRow.append(label, count);
    content.append(labelRow, textarea);

    textarea.addEventListener('input', () => {
      count.textContent = `${textarea.value.length} / 200`;
      if (!this.activeSession) return;
      this.activeSession = {
        ...this.activeSession,
        draftMemo: textarea.value.slice(0, 200),
      };
      this.saveActiveSession();
    });

    this.dialog.open({
      title:
        completionNotification && this.settings.visualNotificationEnabled
          ? '時間になりました'
          : 'お疲れさまでした！',
      body: '今回はどうでしたか？ 途中まででも、取り組んだ時間として残せます。',
      badge: '✓',
      content,
      allowEscape: false,
      actions: [
        {
          label: '完成した',
          style: 'primary',
          onSelect: () =>
            this.finishWithResult('completed', textarea.value),
        },
        {
          label: '途中まで',
          style: 'secondary',
          onSelect: () => this.finishWithResult('partial', textarea.value),
        },
      ],
      secondaryLabel: 'もう少し続ける',
      secondaryActions: ([5, 10, 15] as const).map((minutes) => ({
        label: `${minutes}分延長`,
        style: 'ghost' as const,
        onSelect: () => {
          if (this.activeSession) {
            this.activeSession = {
              ...this.activeSession,
              draftMemo: textarea.value.slice(0, 200),
            };
          }
          this.extend(minutes);
        },
      })),
    });
  }

  private finishWithResult(result: ResultKind, memo: string): void {
    if (!this.activeSession) return;

    const entry = createHistoryEntry(
      this.activeSession,
      result,
      Date.now(),
      memo,
    );
    const nextHistory = addHistoryEntry(this.history, entry);
    const previousHistory = this.history;
    this.history = nextHistory;
    if (!this.saveHistory()) {
      this.history = previousHistory;
      this.notifyStorageError();
      return;
    }

    removeStoredValue(this.storage, STORAGE_KEYS.activeSession, () =>
      this.notifyStorageError(),
    );
    this.activeSession = null;
    this.selectedDuration = this.settings.defaultDurationMinutes;
    this.selectedTimerMode = this.settings.defaultTimerMode;
    this.draftTopic = '';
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
    this.clearSessionSignalTitle();
    const now = Date.now();
    let extended = extendSession(this.activeSession, minutes, now);
    if (extended.timerMode === 'phased') {
      extended = extendPhasedSession(extended, minutes, now);
    }
    this.activeSession = extended;
    this.saveActiveSession();
    this.dialog.close();
    this.renderFocus();
    this.showToast(`${minutes}分延長しました。`);
  }

  private handleExpiry(force = false): void {
    if (
      !this.activeSession ||
      (!force && !hasExpired(this.activeSession))
    ) {
      return;
    }

    const now = Date.now();
    if (this.activeSession.timerMode === 'phased') {
      this.activeSession = preparePhasedForFinish(
        this.activeSession,
        now,
      );
    }
    this.activeSession = awaitResult(this.activeSession, now);
    this.audio.stopAmbient();
    if (!this.activeSession.completionSignalPlayed) {
      this.pendingSessionSignal = { kind: 'completion' };
      this.activeSession = markCompletionSignalHandled(this.activeSession);
    }
    this.saveActiveSession();
    void this.releaseWakeLock();
    this.renderFocus();
    this.openResultDialog(true);
  }

  private queuePhaseSignal(transitionedPhaseCount: number): void {
    if (!this.activeSession) return;
    const phase = getCurrentPhase(this.activeSession);
    if (!phase) return;
    this.pendingSessionSignal = {
      kind: 'phase',
      phaseName: phase.name,
      transitionedPhaseCount,
    };
  }

  private presentSessionSignal(signal: SessionSignal): void {
    const message = getSessionSignalMessage(signal);
    if (signal.kind === 'completion') {
      if (this.settings.soundEnabled) {
        void this.audio.play(
          this.settings.soundVolume,
          this.settings.soundPreset,
        );
      }
      tryVibrate(
        this.settings.vibrationEnabled,
        [220, 100, 220],
      );
    } else {
      if (this.settings.phaseSoundEnabled) {
        void this.audio.playPhase(
          this.settings.soundVolume,
          this.settings.soundPreset,
        );
      }
      tryVibrate(this.settings.vibrationEnabled, 140);
      const announcer =
        this.root.querySelector<HTMLElement>('#phase-announcer');
      if (announcer) announcer.textContent = message;
    }

    if (this.settings.tabTimerEnabled) {
      this.sessionSignalTitle =
        signal.kind === 'completion'
          ? '時間です — OneDraw'
          : `${message} — OneDraw`;
      this.sessionSignalTitleUntil =
        signal.kind === 'completion'
          ? Number.POSITIVE_INFINITY
          : Date.now() + 5_000;
      this.updateDocumentTitle();
    }

    if (
      this.settings.visualNotificationEnabled &&
      signal.kind === 'phase'
    ) {
      const visual =
        this.root.querySelector<HTMLElement>('#visual-notification');
      if (visual) {
        if (this.visualNotificationTimerId !== null) {
          window.clearTimeout(this.visualNotificationTimerId);
        }
        visual.textContent = message;
        visual.hidden = false;
        this.visualNotificationTimerId = window.setTimeout(() => {
          visual.hidden = true;
          this.visualNotificationTimerId = null;
        }, 4_000);
      }
    }
  }

  private clearSessionSignalTitle(): void {
    this.sessionSignalTitle = null;
    this.sessionSignalTitleUntil = 0;
  }

  private resetSessionSignalPresentation(): void {
    this.pendingSessionSignal = null;
    this.clearSessionSignalTitle();
    if (this.visualNotificationTimerId !== null) {
      window.clearTimeout(this.visualNotificationTimerId);
      this.visualNotificationTimerId = null;
    }
    document.title = 'OneDraw';
  }

  private updateDocumentTitle(remainingMs?: number): void {
    if (
      this.settings.tabTimerEnabled &&
      this.sessionSignalTitle &&
      Date.now() < this.sessionSignalTitleUntil
    ) {
      document.title = this.sessionSignalTitle;
      return;
    }
    if (
      !this.settings.tabTimerEnabled ||
      this.view !== 'focus' ||
      !this.activeSession
    ) {
      document.title = 'OneDraw';
      return;
    }
    if (this.activeSession.mode === 'awaiting-result') {
      document.title = 'OneDraw';
      return;
    }
    if (this.activeSession.mode === 'paused') {
      document.title = '一時停止 — OneDraw';
      return;
    }
    document.title = formatTabTimerTitle(
      remainingMs ?? getRemainingMs(this.activeSession),
      this.settings.lowPressureEnabled,
    );
  }

  private updateTimerDisplay(): void {
    if (!this.activeSession || this.view !== 'focus') return;

    const now = Date.now();
    if (
      this.activeSession.timerMode === 'phased' &&
      this.activeSession.mode === 'running'
    ) {
      const resolution = resolvePhasedSession(this.activeSession, now);
      this.activeSession = resolution.session;
      if (resolution.didFinish || hasExpired(this.activeSession, now)) {
        this.handleExpiry(true);
        return;
      }
      if (resolution.transitionedPhaseCount > 0) {
        this.queuePhaseSignal(resolution.transitionedPhaseCount);
        this.saveActiveSession();
        this.renderFocus();
        return;
      }
    } else if (hasExpired(this.activeSession, now)) {
      this.handleExpiry();
      return;
    }

    const remaining = getRemainingMs(this.activeSession, now);
    const progress = getProgressPercent(this.activeSession, now);
    const timer = this.root.querySelector<HTMLElement>('#timer-display');
    const progressBar =
      this.root.querySelector<HTMLElement>('#timer-progress');
    const progressFill = progressBar?.querySelector<HTMLElement>('span');
    const endAt = this.root.querySelector<HTMLElement>('#end-at');

    if (timer) {
      timer.textContent = this.settings.lowPressureEnabled
        ? formatCalmRemainingTime(remaining)
        : formatRemainingTime(remaining);
      timer.classList.toggle(
        'ending-soon',
        !this.settings.lowPressureEnabled && remaining <= 5 * 60_000,
      );
    }
    if (progressBar) {
      progressBar.setAttribute('aria-valuenow', String(Math.round(progress)));
    }
    if (progressFill) progressFill.style.width = `${progress}%`;
    if (endAt) {
      endAt.textContent =
        this.activeSession.mode === 'paused'
          ? '一時停止中'
          : formatEndTime(this.activeSession.targetEndAt);
    }

    if (this.activeSession.timerMode === 'phased') {
      const phaseRemaining = getPhaseRemainingMs(this.activeSession, now);
      const phaseProgress = getPhaseProgressPercent(
        this.activeSession,
        now,
      );
      const phaseTimer =
        this.root.querySelector<HTMLElement>('#phase-timer-display');
      const phaseBar =
        this.root.querySelector<HTMLElement>('#phase-progress');
      const phaseFill = phaseBar?.querySelector<HTMLElement>('span');
      if (phaseTimer) {
        phaseTimer.textContent = this.settings.lowPressureEnabled
          ? formatCalmRemainingTime(phaseRemaining)
          : formatRemainingTime(phaseRemaining);
      }
      if (phaseBar) {
        phaseBar.setAttribute(
          'aria-valuenow',
          String(Math.round(phaseProgress)),
        );
      }
      if (phaseFill) phaseFill.style.width = `${phaseProgress}%`;
    }
    this.updateDocumentTitle(remaining);
  }

  private renderHistory(): void {
    this.stopAmbientPlayback();
    this.clearTimer();
    this.resetSessionSignalPresentation();
    this.view = 'history';
    this.root.innerHTML = historyView(
      this.history.length,
      this.historyTab,
      this.settings.lowPressureEnabled,
    );
    this.addLiveRegions();
    this.bindCommonNavigation();
    this.bindPanelClose();
    this.renderStats();
    this.renderHistoryList();
    this.renderCalendar();

    this.requireElement('#history-tab').addEventListener('click', () => {
      this.historyTab = 'history';
      this.renderHistory();
    });
    this.requireElement('#calendar-tab').addEventListener('click', () => {
      this.historyTab = 'calendar';
      this.renderHistory();
    });
    this.requireElement('#load-more-history').addEventListener('click', () => {
      this.historyVisibleCount += INITIAL_HISTORY_PAGE_SIZE;
      this.renderHistoryList();
    });
    this.requireElement('#previous-month').addEventListener('click', () => {
      this.changeCalendarMonth(-1);
    });
    this.requireElement('#next-month').addEventListener('click', () => {
      this.changeCalendarMonth(1);
    });

    this.requireElement<HTMLButtonElement>('#delete-all-history')
      .addEventListener('click', () => {
        if (this.history.length === 0) return;
        this.dialog.open({
          title: '履歴をすべて削除しますか？',
          body: `${this.history.length}件の記録をすべて削除します。この操作は元に戻せません。`,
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
      });
  }

  private renderStats(): void {
    const stats = calculateStats(this.history);
    this.setText('#stats-7-days', formatFocusedDuration(stats.last7DaysFocusedMs));
    this.setText(
      '#stats-30-days',
      formatFocusedDuration(stats.last30DaysFocusedMs),
    );
    this.setText('#stats-all-time', formatFocusedDuration(stats.allTimeFocusedMs));
    this.setText('#stats-completed', `完成 ${stats.completedCount}件`);
    this.setText('#stats-partial', `途中 ${stats.partialCount}件`);
    this.setText(
      '#stats-rate',
      stats.completionRate === null
        ? '完成率 —'
        : `完成率 ${Math.round(stats.completionRate)}%`,
    );
  }

  private renderHistoryList(): void {
    const list = this.root.querySelector<HTMLElement>('#history-list');
    const loadMore =
      this.root.querySelector<HTMLButtonElement>('#load-more-history');
    if (!list || !loadMore) return;
    list.replaceChildren();

    if (this.history.length === 0) {
      list.append(this.createEmptyHistoryState());
      loadMore.hidden = true;
      return;
    }

    this.history
      .slice(0, this.historyVisibleCount)
      .forEach((entry) => list.append(this.createHistoryCard(entry)));
    loadMore.hidden = this.historyVisibleCount >= this.history.length;
  }

  private createEmptyHistoryState(): HTMLElement {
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
    return empty;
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
    const mode = document.createElement('span');
    mode.textContent =
      entry.mode === 'phased' ? '工程タイマー' : '通常タイマー';
    const planned = document.createElement('span');
    planned.textContent = `予定 ${this.formatWorkTime(entry.totalPlannedMs)}`;
    const actual = document.createElement('span');
    actual.textContent = `作業 ${this.formatWorkTime(entry.actualFocusedMs)}`;
    meta.append(mode, planned, actual);

    if (entry.memo) {
      const memo = document.createElement('p');
      memo.className = 'history-memo-preview';
      memo.textContent = entry.memo;
      card.append(top, meta, memo);
    } else {
      card.append(top, meta);
    }

    const detail = document.createElement('button');
    detail.type = 'button';
    detail.className = 'history-detail-button';
    detail.textContent = '詳細を見る';
    detail.setAttribute(
      'aria-label',
      `${entry.topic || 'お題なし'}の記録詳細を開く`,
    );
    detail.addEventListener('click', () => this.openHistoryDetail(entry.id));
    card.append(detail);
    return card;
  }

  private openHistoryDetail(entryId: string): void {
    const entry = this.history.find((item) => item.id === entryId);
    if (!entry) return;

    const content = document.createElement('div');
    content.className = 'history-detail-content';
    const details = document.createElement('dl');
    this.appendDetail(details, '日時', this.formatDateLong(entry.finishedAt));
    this.appendDetail(details, 'お題', entry.topic || 'お題なし');
    this.appendDetail(
      details,
      'タイマー',
      entry.mode === 'phased' ? '工程タイマー' : '通常タイマー',
    );
    this.appendDetail(
      details,
      '予定時間',
      this.formatWorkTime(entry.totalPlannedMs),
    );
    this.appendDetail(
      details,
      '実作業時間',
      this.formatWorkTime(entry.actualFocusedMs),
    );
    this.appendDetail(
      details,
      '結果',
      entry.result === 'completed' ? '完成' : '途中',
    );
    content.append(details);

    if (entry.mode === 'phased' && entry.phases.length > 0) {
      const phaseTitle = document.createElement('h3');
      phaseTitle.textContent = '工程';
      const phaseList = document.createElement('ol');
      phaseList.className = 'history-phase-list';
      entry.phases.forEach((phase) => {
        const item = document.createElement('li');
        item.textContent = `${phase.name}：予定 ${this.formatWorkTime(
          phase.plannedMs,
        )}／作業 ${this.formatWorkTime(phase.actualFocusedMs)}`;
        phaseList.append(item);
      });
      content.append(phaseTitle, phaseList);
    }

    const memoGroup = document.createElement('div');
    memoGroup.className = 'result-memo-field';
    const labelRow = document.createElement('div');
    labelRow.className = 'label-row';
    const label = document.createElement('label');
    label.htmlFor = 'history-memo';
    label.textContent = 'メモを編集';
    const count = document.createElement('output');
    count.htmlFor = 'history-memo';
    const textarea = document.createElement('textarea');
    textarea.id = 'history-memo';
    textarea.className = 'text-area';
    textarea.maxLength = 200;
    textarea.rows = 5;
    textarea.value = entry.memo;
    count.textContent = `${textarea.value.length} / 200`;
    textarea.addEventListener('input', () => {
      count.textContent = `${textarea.value.length} / 200`;
    });
    labelRow.append(label, count);
    memoGroup.append(labelRow, textarea);
    content.append(memoGroup);

    this.dialog.open({
      title: entry.topic || 'お題なし',
      body: '記録の内容を確認できます。v1.1ではメモだけ編集できます。',
      content,
      allowEscape: true,
      actions: [
        {
          label: 'キャンセル',
          style: 'secondary',
          onSelect: () => this.dialog.close(),
        },
        {
          label: '保存する',
          style: 'primary',
          onSelect: () => {
            this.history = this.history.map((item) =>
              item.id === entry.id
                ? { ...item, memo: textarea.value.slice(0, 200) }
                : item,
            );
            this.saveHistory();
            this.dialog.close();
            this.renderHistory();
            this.showToast('メモを保存しました。');
          },
        },
      ],
      secondaryLabel: '危険な操作',
      secondaryActions: [
        {
          label: 'この記録を削除',
          style: 'danger',
          onSelect: () => this.confirmDeleteHistoryEntry(entry),
        },
      ],
    });
  }

  private confirmDeleteHistoryEntry(entry: HistoryEntry): void {
    this.dialog.close();
    this.dialog.open({
      title: 'この記録を削除しますか？',
      body: `${entry.topic || 'お題なし'}の記録を削除します。この操作は元に戻せません。`,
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
            this.history = this.history.filter(
              (item) => item.id !== entry.id,
            );
            this.saveHistory();
            this.dialog.close();
            this.renderHistory();
            this.showToast('記録を削除しました。');
          },
        },
      ],
    });
  }

  private renderCalendar(): void {
    const grid = this.root.querySelector<HTMLElement>('#calendar-grid');
    const monthTitle =
      this.root.querySelector<HTMLElement>('#calendar-month');
    const dayTitle =
      this.root.querySelector<HTMLElement>('#selected-day-title');
    const dayList =
      this.root.querySelector<HTMLElement>('#selected-day-list');
    if (!grid || !monthTitle || !dayTitle || !dayList) return;

    const year = this.calendarMonth.getFullYear();
    const month = this.calendarMonth.getMonth() + 1;
    const now = new Date();
    const minMonth = new Date(
      now.getFullYear() - 10,
      now.getMonth(),
      1,
    );
    const maxMonth = new Date(
      now.getFullYear() + 10,
      now.getMonth(),
      1,
    );
    monthTitle.textContent = `${year}年${month}月`;
    const aggregates = aggregateByDay(this.history);
    grid.replaceChildren();

    buildMonthCalendar(year, month).forEach((day) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'calendar-day';
      if (!day.isCurrentMonth) button.classList.add('outside-month');
      if (day.isToday) button.classList.add('today');
      const selected = day.dateKey === this.selectedDateKey;
      if (selected) button.classList.add('selected');
      const dayMonth = new Date(day.year, day.month - 1, 1);
      if (
        !day.isCurrentMonth &&
        (dayMonth < minMonth || dayMonth > maxMonth)
      ) {
        button.disabled = true;
      }
      button.setAttribute('role', 'gridcell');
      button.setAttribute('aria-selected', String(selected));
      const activity = aggregates.get(day.dateKey);
      button.setAttribute(
        'aria-label',
        `${day.year}年${day.month}月${day.day}日${day.isToday ? ' 今日' : ''}${
          activity
            ? ` ${activity.count}件 ${Math.round(
                activity.totalFocusedMs / 60_000,
              )}分`
            : ' 記録なし'
        }`,
      );
      const number = document.createElement('span');
      number.className = 'calendar-day-number';
      number.textContent = String(day.day);
      button.append(number);
      if (day.isToday) {
        const today = document.createElement('span');
        today.className = 'calendar-today-label';
        today.textContent = '今日';
        button.append(today);
      }
      if (activity) {
        const work = document.createElement('span');
        work.className = 'calendar-day-work';
        work.textContent = `${activity.count}件・${Math.round(
          activity.totalFocusedMs / 60_000,
        )}分`;
        button.append(work);
      }
      button.addEventListener('click', () => {
        this.selectedDateKey = day.dateKey;
        if (!day.isCurrentMonth) {
          if (dayMonth < minMonth || dayMonth > maxMonth) return;
          this.calendarMonth = dayMonth;
        }
        this.renderHistory();
      });
      grid.append(button);
    });

    const dateParts = this.selectedDateKey
      .split('-')
      .map((part) => Number(part));
    dayTitle.textContent =
      dateParts.length === 3
        ? `${dateParts[0]}年${dateParts[1]}月${dateParts[2]}日の記録`
        : '選択日の記録';
    dayList.replaceChildren();
    const entries = getEntriesForDate(this.history, this.selectedDateKey);
    if (entries.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'day-record-empty';
      empty.textContent = 'この日の記録はありません。';
      dayList.append(empty);
    } else {
      entries.forEach((entry) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'day-record';
        const time = document.createElement('time');
        time.textContent = new Intl.DateTimeFormat('ja-JP', {
          hour: '2-digit',
          minute: '2-digit',
        }).format(new Date(entry.finishedAt));
        const topic = document.createElement('strong');
        topic.textContent = entry.topic || 'お題なし';
        const result = document.createElement('span');
        result.textContent = `${
          entry.result === 'completed' ? '完成' : '途中'
        }・${this.formatWorkTime(entry.actualFocusedMs)}`;
        button.append(time, topic, result);
        button.addEventListener('click', () =>
          this.openHistoryDetail(entry.id),
        );
        dayList.append(button);
      });
    }

    const previous =
      this.root.querySelector<HTMLButtonElement>('#previous-month');
    const next = this.root.querySelector<HTMLButtonElement>('#next-month');
    if (previous) previous.disabled = this.calendarMonth <= minMonth;
    if (next) next.disabled = this.calendarMonth >= maxMonth;
  }

  private changeCalendarMonth(offset: -1 | 1): void {
    const next = new Date(
      this.calendarMonth.getFullYear(),
      this.calendarMonth.getMonth() + offset,
      1,
    );
    const now = new Date();
    const min = new Date(now.getFullYear() - 10, now.getMonth(), 1);
    const max = new Date(now.getFullYear() + 10, now.getMonth(), 1);
    if (next < min || next > max) return;
    this.calendarMonth = next;
    this.selectedDateKey = toLocalDateKey(next);
    this.renderHistory();
  }

  private renderSettings(): void {
    this.stopAmbientPlayback();
    this.clearTimer();
    this.resetSessionSignalPresentation();
    this.view = 'settings';
    this.root.innerHTML = settingsView(this.settings, {
      canInstall: this.pwaState.installAvailable,
      updateAvailable: this.pwaState.updateWaiting,
    });
    this.addLiveRegions();
    this.bindCommonNavigation();
    this.bindPanelClose();

    const theme = this.requireElement<HTMLSelectElement>('#theme');
    const defaultTimerMode =
      this.requireElement<HTMLSelectElement>('#default-timer-mode');
    const sound =
      this.requireElement<HTMLInputElement>('#sound-enabled');
    const phaseSound =
      this.requireElement<HTMLInputElement>('#phase-sound-enabled');
    const soundPreset =
      this.requireElement<HTMLSelectElement>('#sound-preset');
    const previewSound =
      this.requireElement<HTMLButtonElement>('#preview-sound');
    const volume =
      this.requireElement<HTMLInputElement>('#sound-volume');
    const volumeOutput =
      this.requireElement<HTMLOutputElement>('#volume-output');
    const ambientEnabled =
      this.requireElement<HTMLInputElement>('#ambient-enabled');
    const ambientSound =
      this.requireElement<HTMLSelectElement>('#ambient-sound');
    const previewAmbient =
      this.requireElement<HTMLButtonElement>('#preview-ambient');
    const ambientVolume =
      this.requireElement<HTMLInputElement>('#ambient-volume');
    const ambientVolumeOutput =
      this.requireElement<HTMLOutputElement>('#ambient-volume-output');
    const defaultDuration =
      this.requireElement<HTMLInputElement>('#default-duration');
    const fullscreenStart =
      this.requireElement<HTMLInputElement>('#fullscreen-start');
    const vibrationEnabled =
      this.requireElement<HTMLInputElement>('#vibration-enabled');
    const tabTimerEnabled =
      this.requireElement<HTMLInputElement>('#tab-timer-enabled');
    const visualNotificationEnabled =
      this.requireElement<HTMLInputElement>(
        '#visual-notification-enabled',
      );
    const highVisibilityEnabled =
      this.requireElement<HTMLInputElement>('#high-visibility-enabled');
    const lowPressureEnabled =
      this.requireElement<HTMLInputElement>('#low-pressure-enabled');

    theme.addEventListener('change', () => {
      this.settings = { ...this.settings, theme: theme.value as Theme };
      this.applyTheme();
      this.saveSettings();
    });
    defaultTimerMode.addEventListener('change', () => {
      this.settings = {
        ...this.settings,
        defaultTimerMode: defaultTimerMode.value as TimerMode,
      };
      this.selectedTimerMode = this.settings.defaultTimerMode;
      this.saveSettings();
    });
    vibrationEnabled.addEventListener('change', () => {
      this.settings = {
        ...this.settings,
        vibrationEnabled: vibrationEnabled.checked,
      };
      this.saveSettings();
    });
    tabTimerEnabled.addEventListener('change', () => {
      this.settings = {
        ...this.settings,
        tabTimerEnabled: tabTimerEnabled.checked,
      };
      this.updateDocumentTitle();
      this.saveSettings();
    });
    visualNotificationEnabled.addEventListener('change', () => {
      this.settings = {
        ...this.settings,
        visualNotificationEnabled: visualNotificationEnabled.checked,
      };
      this.saveSettings();
    });
    highVisibilityEnabled.addEventListener('change', () => {
      this.settings = {
        ...this.settings,
        highVisibilityEnabled: highVisibilityEnabled.checked,
      };
      this.applyTheme();
      this.saveSettings();
    });
    lowPressureEnabled.addEventListener('change', () => {
      this.settings = {
        ...this.settings,
        lowPressureEnabled: lowPressureEnabled.checked,
      };
      this.applyTheme();
      this.saveSettings();
    });
    const syncEffectControls = (): void => {
      const enabled = sound.checked || phaseSound.checked;
      soundPreset.disabled = !enabled;
      previewSound.disabled = !enabled;
      volume.disabled = !enabled;
    };
    const syncAmbientControls = (): void => {
      ambientSound.disabled = !ambientEnabled.checked;
      previewAmbient.disabled = !ambientEnabled.checked;
      ambientVolume.disabled = !ambientEnabled.checked;
    };

    sound.addEventListener('change', () => {
      this.settings = { ...this.settings, soundEnabled: sound.checked };
      if (sound.checked) void this.audio.unlock();
      syncEffectControls();
      this.saveSettings();
    });
    phaseSound.addEventListener('change', () => {
      this.settings = {
        ...this.settings,
        phaseSoundEnabled: phaseSound.checked,
      };
      if (phaseSound.checked) void this.audio.unlock();
      syncEffectControls();
      this.saveSettings();
    });
    soundPreset.addEventListener('change', () => {
      this.settings = {
        ...this.settings,
        soundPreset: soundPreset.value as SoundPreset,
      };
      this.saveSettings();
    });
    previewSound.addEventListener('click', () => {
      void this.audio.play(
        this.settings.soundVolume,
        this.settings.soundPreset,
      );
    });
    volume.addEventListener('input', () => {
      const value = Math.min(1, Math.max(0, Number(volume.value)));
      this.settings = { ...this.settings, soundVolume: value };
      volumeOutput.textContent = `${Math.round(value * 100)}%`;
      this.saveSettings();
    });
    ambientEnabled.addEventListener('change', () => {
      this.settings = {
        ...this.settings,
        ambientEnabled: ambientEnabled.checked,
      };
      if (ambientEnabled.checked) {
        void this.audio.unlock();
      } else {
        this.stopAmbientPreview(previewAmbient);
      }
      syncAmbientControls();
      this.saveSettings();
    });
    ambientSound.addEventListener('change', () => {
      this.settings = {
        ...this.settings,
        ambientSound: ambientSound.value as AmbientSound,
      };
      this.saveSettings();
      if (this.ambientPreviewing) {
        const requestedSound = this.settings.ambientSound;
        void this.audio
          .startAmbient(requestedSound, this.settings.ambientVolume)
          .then((started) => {
            if (
              started ||
              !this.ambientPreviewing ||
              this.settings.ambientSound !== requestedSound
            ) {
              return;
            }
            this.stopAmbientPreview(previewAmbient);
            this.showToast(
              'この環境では環境音を再生できませんでした。',
              'error',
            );
          });
      }
    });
    previewAmbient.addEventListener('click', () => {
      if (this.ambientPreviewing) {
        this.stopAmbientPreview(previewAmbient);
        return;
      }
      this.ambientPreviewing = true;
      this.updateAmbientPreviewButton(previewAmbient);
      const requestedSound = this.settings.ambientSound;
      void this.audio
        .startAmbient(
          requestedSound,
          this.settings.ambientVolume,
        )
        .then((started) => {
          if (
            started ||
            !this.ambientPreviewing ||
            this.settings.ambientSound !== requestedSound
          ) {
            return;
          }
          this.stopAmbientPreview(previewAmbient);
          this.showToast(
            'この環境では環境音を再生できませんでした。',
            'error',
          );
        });
    });
    ambientVolume.addEventListener('input', () => {
      this.updateAmbientVolume(
        Number(ambientVolume.value),
        ambientVolume,
        ambientVolumeOutput,
      );
    });

    syncEffectControls();
    syncAmbientControls();

    const commitDefaultDuration = (showError: boolean): void => {
      const value = Number(defaultDuration.value);
      if (!Number.isInteger(value) || value < 1 || value > 180) {
        if (showError) {
          this.showFieldError(
            '#settings-duration-error',
            '時間は1〜180分で入力してください。',
            defaultDuration,
          );
          defaultDuration.value = String(
            this.settings.defaultDurationMinutes,
          );
        }
        return;
      }
      this.hideError('#settings-duration-error', defaultDuration);
      this.settings = { ...this.settings, defaultDurationMinutes: value };
      this.selectedDuration = value;
      this.saveSettings();
    };
    defaultDuration.addEventListener('input', () =>
      commitDefaultDuration(false),
    );
    defaultDuration.addEventListener('change', () =>
      commitDefaultDuration(true),
    );
    fullscreenStart.addEventListener('change', () => {
      this.settings = {
        ...this.settings,
        tryFullscreenOnStart: fullscreenStart.checked,
      };
      this.saveSettings();
    });

    this.requireElement('#export-data').addEventListener('click', () =>
      this.exportData(),
    );
    const importInput =
      this.requireElement<HTMLInputElement>('#import-file');
    this.requireElement('#choose-import').addEventListener('click', () =>
      importInput.click(),
    );
    importInput.addEventListener('change', () => {
      const file = importInput.files?.[0];
      importInput.value = '';
      if (file) void this.importData(file);
    });
    this.root.querySelector('#install-app')?.addEventListener('click', () => {
      void this.pwa.promptInstall().then((outcome) => {
        if (outcome === 'dismissed') {
          this.showToast('インストールはいつでも設定から行えます。');
        } else if (outcome === 'failed' || outcome === 'unavailable') {
          this.showToast(
            'この環境ではアプリとして追加できませんでした。',
            'error',
          );
        }
      });
    });
    this.root.querySelector('#update-app')?.addEventListener('click', () => {
      if (this.hasCurrentActiveSessionInStorage()) {
        this.showToast(
          '作業中のタイマーがあります。終了後に更新してください。',
          'error',
        );
        return;
      }
      this.updateRequested = true;
      if (!this.pwa.applyWaitingUpdate()) {
        this.updateRequested = false;
        this.showToast('更新を開始できませんでした。', 'error');
      }
    });

    this.requireElement('#delete-all-data').addEventListener('click', () => {
      if (
        this.activeSession ||
        this.hasCurrentActiveSessionInStorage()
      ) {
        this.showToast(
          '作業中のタイマーがあるため、データを削除できません。',
          'error',
        );
        return;
      }
      this.dialog.open({
        title: 'OneDrawのブラウザ保存データを削除しますか？',
        body: `${this.history.length}件の履歴、設定、お題メーカー設定をLocalStorageから削除します。この操作は元に戻せません。PWA本体のキャッシュと、ダウンロード済みのバックアップファイルは削除されません。`,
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
              if (
                this.activeSession ||
                this.hasCurrentActiveSessionInStorage()
              ) {
                this.dialog.close();
                this.showToast(
                  '作業中のタイマーがあるため、データを削除できません。',
                  'error',
                );
                return;
              }
              const cleared = clearAllOneDrawData(this.storage, () =>
                this.notifyStorageError(),
              );
              if (!cleared) return;
              this.history = [];
              this.settings = { ...DEFAULT_SETTINGS };
              this.topicGenerator = createDefaultTopicGeneratorState();
              this.selectedDuration =
                DEFAULT_SETTINGS.defaultDurationMinutes;
              this.selectedTimerMode =
                DEFAULT_SETTINGS.defaultTimerMode;
              this.phaseDrafts = createPhaseDrafts(60);
              this.applyTheme();
              this.dialog.close();
              this.renderStart();
              this.showToast('OneDrawのブラウザ保存データを削除しました。');
            },
          },
        ],
      });
    });
  }

  private exportData(): void {
    try {
      const backup = createBackup(
        this.settings,
        this.history,
        this.topicGenerator,
      );
      const blob = new Blob([serializeBackup(backup)], {
        type: 'application/json;charset=utf-8',
      });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `onedraw-backup-${toLocalDateKey(new Date())}.json`;
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 0);
      this.showToast('バックアップを保存しました。');
    } catch {
      this.showToast('バックアップを作成できませんでした。', 'error');
    }
  }

  private async importData(file: File): Promise<void> {
    if (file.size > MAX_BACKUP_BYTES) {
      this.showImportError();
      return;
    }
    let text: string;
    try {
      text = await file.text();
    } catch {
      this.showImportError();
      return;
    }
    let parsed: ReturnType<typeof parseBackupText>;
    try {
      parsed = parseBackupText(text, file.size);
    } catch {
      this.showImportError();
      return;
    }
    if (!parsed.ok || !parsed.backup) {
      this.showImportError();
      return;
    }
    this.openImportPreview(parsed.backup);
  }

  private openImportPreview(backup: OneDrawBackup): void {
    const content = document.createElement('div');
    content.className = 'import-preview';
    const count = document.createElement('strong');
    count.textContent = `${backup.data.history.length}件の記録`;
    const date = document.createElement('p');
    date.textContent = `${this.formatDateLong(
      Date.parse(backup.exportedAt),
    )}に保存されたバックアップ`;
    const note = document.createElement('p');
    note.textContent =
      '追加では現在の設定を維持し、新しい記録だけを加えます。';
    content.append(count, date, note);

    this.dialog.open({
      title: 'バックアップを読み込みます',
      body: '内容を確認し、復元方法を選んでください。',
      content,
      allowEscape: true,
      actions: [
        {
          label: 'キャンセル',
          style: 'secondary',
          onSelect: () => this.dialog.close(),
        },
        {
          label: '現在の記録へ追加',
          style: 'primary',
          onSelect: () => this.appendBackup(backup),
        },
        {
          label: '現在の記録を置き換える',
          style: 'danger',
          onSelect: () => this.confirmReplaceBackup(backup),
        },
      ],
    });
  }

  private appendBackup(backup: OneDrawBackup): void {
    const merge = mergeBackupHistory(
      this.history,
      backup.data.history,
    );
    const previous = this.history;
    this.history = merge.history;
    if (!this.saveHistory()) {
      this.history = previous;
      this.showImportError();
      return;
    }
    this.dialog.close();
    this.renderSettings();
    this.showToast(
      `${merge.addedCount}件を追加しました。${
        merge.duplicateCount + merge.conflictCount
      }件は同じIDのため追加していません。`,
    );
  }

  private confirmReplaceBackup(backup: OneDrawBackup): void {
    this.dialog.close();
    if (this.activeSession || this.hasCurrentActiveSessionInStorage()) {
      this.showToast(
        '作業中のタイマーがあるため、置き換えできません。',
        'error',
      );
      return;
    }
    this.dialog.open({
      title: '現在のデータを置き換えますか？',
      body: `現在の${this.history.length}件の記録と設定を、バックアップの内容へ置き換えます。この操作は元に戻せません。`,
      allowEscape: true,
      actions: [
        {
          label: '戻る',
          style: 'secondary',
          onSelect: () => this.dialog.close(),
        },
        {
          label: '置き換える',
          style: 'danger',
          onSelect: () => {
            if (
              this.activeSession ||
              this.hasCurrentActiveSessionInStorage()
            ) {
              this.dialog.close();
              this.showToast(
                '作業中のタイマーがあるため、置き換えできません。',
                'error',
              );
              return;
            }
            const replaced = replaceWithBackup(
              this.storage,
              backup,
              () => this.notifyStorageError(),
            );
            if (!replaced) {
              this.dialog.close();
              this.showImportError();
              return;
            }
            this.settings = backup.data.settings;
            this.history = backup.data.history;
            this.topicGenerator = backup.data.topicGenerator;
            this.selectedDuration =
              this.settings.defaultDurationMinutes;
            this.selectedTimerMode =
              this.settings.defaultTimerMode;
            this.applyTheme();
            this.dialog.close();
            this.renderSettings();
            this.showToast('バックアップから復元しました。');
          },
        },
      ],
    });
  }

  private showImportError(): void {
    this.showToast(
      'このファイルはOneDrawのバックアップとして読み込めませんでした。現在のデータは変更されていません。',
      'error',
      7000,
    );
  }

  private readDuration(input: HTMLInputElement): number | null {
    const raw = input.value.trim();
    if (raw === '') {
      if ([5, 10, 15, 30, 60, 90].includes(this.selectedDuration)) {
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

  private syncAmbientPlayback(): void {
    const shouldPlay =
      this.view === 'focus' &&
      this.activeSession?.mode === 'running' &&
      this.settings.ambientEnabled;
    if (shouldPlay) {
      void this.audio.startAmbient(
        this.settings.ambientSound,
        this.settings.ambientVolume,
      );
    } else if (!this.ambientPreviewing) {
      this.audio.stopAmbient();
    }
  }

  private updateAmbientVolume(
    value: number,
    input: HTMLInputElement,
    output: HTMLOutputElement,
  ): void {
    const normalized = Number.isFinite(value)
      ? Math.min(1, Math.max(0, value))
      : 0;
    this.settings = { ...this.settings, ambientVolume: normalized };
    const percentage = `${Math.round(normalized * 100)}%`;
    output.textContent = percentage;
    input.setAttribute('aria-valuetext', percentage);
    this.audio.setAmbientVolume(normalized);
    this.saveSettings();
  }

  private stopAmbientPlayback(): void {
    this.ambientPreviewing = false;
    this.audio.stopAmbient();
  }

  private stopAmbientPreview(button?: HTMLButtonElement): void {
    this.ambientPreviewing = false;
    this.audio.stopAmbient();
    if (button) this.updateAmbientPreviewButton(button);
  }

  private updateAmbientPreviewButton(button: HTMLButtonElement): void {
    button.textContent = this.ambientPreviewing ? '停止' : '試聴';
    button.setAttribute(
      'aria-label',
      this.ambientPreviewing ? '環境音の試聴を停止' : '環境音を試聴',
    );
  }

  private bindGlobalEvents(): void {
    const unlockAudio = (): void => {
      void this.audio.unlock().then((unlocked) => {
        if (!unlocked) return;
        this.syncAmbientPlayback();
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
    document.addEventListener('fullscreenchange', () =>
      this.updateFullscreenLabel(),
    );

    window
      .matchMedia('(prefers-color-scheme: dark)')
      .addEventListener('change', () => {
        if (this.settings.theme === 'system') this.applyTheme();
      });
  }

  private handlePwaStateChange(state: Readonly<PwaState>): void {
    const revisionChanged =
      state.controllerRevision > this.pwaState.controllerRevision;
    this.pwaState = { ...state };
    if (revisionChanged && this.updateRequested && !this.activeSession) {
      this.updateRequested = false;
      window.location.reload();
      return;
    }
    if (this.view === 'settings') {
      window.setTimeout(() => {
        if (this.view === 'settings') this.renderSettings();
      }, 0);
    }
  }

  private bindCommonNavigation(): void {
    this.root
      .querySelector('[data-action="home"]')
      ?.addEventListener('click', (event) => {
        event.preventDefault();
        if (this.activeSession) return;
        this.renderStart();
      });
  }

  private bindPanelClose(): void {
    this.requireElement('#close-panel').addEventListener('click', () =>
      this.renderStart(),
    );
  }

  private applyTheme(): void {
    const resolvedTheme =
      this.settings.theme === 'system'
        ? window.matchMedia('(prefers-color-scheme: dark)').matches
          ? 'dark'
          : 'light'
        : this.settings.theme;
    document.documentElement.dataset.theme = resolvedTheme;
    if (this.settings.highVisibilityEnabled) {
      document.documentElement.dataset.highVisibility = 'true';
    } else {
      delete document.documentElement.dataset.highVisibility;
    }
    if (this.settings.lowPressureEnabled) {
      document.documentElement.dataset.lowPressure = 'true';
    } else {
      delete document.documentElement.dataset.lowPressure;
    }
    document.documentElement.style.colorScheme = resolvedTheme;
    document
      .querySelector<HTMLMetaElement>('meta[name="theme-color"]')
      ?.setAttribute(
        'content',
        resolvedTheme === 'dark' ? '#111319' : '#f5f3f8',
      );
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
    const label =
      this.root.querySelector<HTMLElement>('#fullscreen-label');
    const button =
      this.root.querySelector<HTMLButtonElement>('#toggle-fullscreen');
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

  private readTopicGenerator(): TopicGeneratorState {
    if (!this.storage) return createDefaultTopicGeneratorState();
    try {
      const raw = this.storage.getItem(STORAGE_KEYS.topicGenerator);
      if (raw === null) return createDefaultTopicGeneratorState();
      return (
        parseTopicGeneratorState(JSON.parse(raw)) ??
        createDefaultTopicGeneratorState()
      );
    } catch {
      return createDefaultTopicGeneratorState();
    }
  }

  private saveTopicGenerator(): boolean {
    return writeStoredValue(
      this.storage,
      STORAGE_KEYS.topicGenerator,
      this.topicGenerator,
      () => this.notifyStorageError(),
    );
  }

  private notifyStorageError(): void {
    if (this.storageWarningShown) return;
    this.storageWarningShown = true;
    window.setTimeout(() => {
      this.showToast(
        '端末へ保存できませんでした。この画面を閉じるまでタイマーは使えます。',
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
    const region =
      this.root.querySelector<HTMLElement>('#toast-region');
    if (!region) return;
    if (this.toastTimerId !== null) {
      window.clearTimeout(this.toastTimerId);
    }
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

  private appendDetail(
    list: HTMLDListElement,
    label: string,
    value: string,
  ): void {
    const term = document.createElement('dt');
    term.textContent = label;
    const description = document.createElement('dd');
    description.textContent = value;
    list.append(term, description);
  }

  private setText(selector: string, value: string): void {
    const element = this.root.querySelector<HTMLElement>(selector);
    if (element) element.textContent = value;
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

  private formatDateLong(timestamp: number): string {
    try {
      return new Intl.DateTimeFormat('ja-JP', {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }).format(new Date(timestamp));
    } catch {
      return '日時不明';
    }
  }

  private formatWorkTime(milliseconds: number): string {
    if (this.settings.lowPressureEnabled) {
      return formatCalmFocusedDuration(milliseconds);
    }
    if (milliseconds < 60_000) {
      return `${Math.max(0, Math.round(milliseconds / 1000))}秒`;
    }
    return formatFocusedDuration(milliseconds);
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

  private hasCurrentActiveSessionInStorage(): boolean {
    try {
      return this.storage?.getItem(STORAGE_KEYS.activeSession) !== null;
    } catch {
      return Boolean(this.activeSession);
    }
  }

  private requireElement<T extends Element = HTMLElement>(
    selector: string,
  ): T {
    const element = this.root.querySelector<T>(selector);
    if (!element) {
      throw new Error(`Required element not found: ${selector}`);
    }
    return element;
  }

  private clearTimer(): void {
    if (this.timerId !== null) {
      window.clearInterval(this.timerId);
      this.timerId = null;
    }
  }
}
