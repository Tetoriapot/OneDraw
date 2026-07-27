declare global {
  interface ImportMetaEnv {
    readonly BASE_URL: string;
    readonly PROD: boolean;
  }

  interface ImportMeta {
    readonly env: ImportMetaEnv;
  }
}

const SKIP_WAITING_MESSAGE = 'ONEDRAW_SKIP_WAITING';

type InstallPromptChoice = {
  outcome: 'accepted' | 'dismissed';
  platform: string;
};

type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<InstallPromptChoice>;
};

export type PwaRegistrationStatus =
  | 'idle'
  | 'unsupported'
  | 'registering'
  | 'registered'
  | 'failed';

export type InstallPromptOutcome =
  | 'accepted'
  | 'dismissed'
  | 'unavailable'
  | 'failed';

export type PwaState = {
  registrationStatus: PwaRegistrationStatus;
  updateWaiting: boolean;
  installAvailable: boolean;
  installed: boolean;
  controllerRevision: number;
};

export type PwaStateListener = (state: Readonly<PwaState>) => void;

export type RegisterServiceWorkerOptions = {
  onError?: (error: unknown) => void;
  onStateChange?: PwaStateListener;
};

export class PwaController {
  private readonly options: RegisterServiceWorkerOptions;
  private readonly listeners = new Set<PwaStateListener>();
  private state: PwaState = {
    registrationStatus: 'idle',
    updateWaiting: false,
    installAvailable: false,
    installed: false,
    controllerRevision: 0,
  };
  private registration: ServiceWorkerRegistration | null = null;
  private waitingWorker: ServiceWorker | null = null;
  private installPrompt: InstallPromptEvent | null = null;
  private startPromise: Promise<ServiceWorkerRegistration | null> | null = null;

  constructor(options: RegisterServiceWorkerOptions = {}) {
    this.options = options;
  }

  start(): Promise<ServiceWorkerRegistration | null> {
    this.startPromise ??= this.startInternal();
    return this.startPromise;
  }

  getState(): Readonly<PwaState> {
    return { ...this.state };
  }

  getRegistration(): ServiceWorkerRegistration | null {
    return this.registration;
  }

  subscribe(listener: PwaStateListener): () => void {
    this.listeners.add(listener);
    listener(this.getState());
    return () => this.listeners.delete(listener);
  }

  applyWaitingUpdate(): boolean {
    const waiting = this.registration?.waiting ?? this.waitingWorker;
    if (!waiting) return false;
    const onStateChange = (): void => {
      if (waiting.state !== 'activated') return;
      waiting.removeEventListener('statechange', onStateChange);
      this.waitingWorker = null;
      this.patchState({
        updateWaiting: false,
        controllerRevision: this.state.controllerRevision + 1,
      });
    };
    waiting.addEventListener('statechange', onStateChange);
    waiting.postMessage({ type: SKIP_WAITING_MESSAGE });
    return true;
  }

  async checkForUpdates(): Promise<boolean> {
    if (!this.registration) return false;
    try {
      await this.registration.update();
      return true;
    } catch (error) {
      this.options.onError?.(error);
      return false;
    }
  }

  async promptInstall(): Promise<InstallPromptOutcome> {
    const prompt = this.installPrompt;
    if (!prompt) return 'unavailable';

    this.installPrompt = null;
    this.patchState({ installAvailable: false });

    try {
      await prompt.prompt();
      const choice = await prompt.userChoice;
      return choice.outcome;
    } catch (error) {
      this.options.onError?.(error);
      return 'failed';
    }
  }

  private async startInternal(): Promise<ServiceWorkerRegistration | null> {
    if (
      !import.meta.env.PROD ||
      typeof window === 'undefined' ||
      !('serviceWorker' in navigator)
    ) {
      this.patchState({ registrationStatus: 'unsupported' });
      return null;
    }

    this.bindInstallEvents();
    this.bindControllerChange();
    this.patchState({ registrationStatus: 'registering' });

    try {
      await this.waitForPageLoad();
      const baseUrl = new URL(import.meta.env.BASE_URL, document.baseURI);
      const scriptUrl = new URL('sw.js', baseUrl);
      const registration = await navigator.serviceWorker.register(
        scriptUrl.href,
        {
          scope: baseUrl.href,
          updateViaCache: 'none',
        },
      );

      this.registration = registration;
      this.observeRegistration(registration);
      this.patchState({ registrationStatus: 'registered' });
      return registration;
    } catch (error) {
      this.patchState({ registrationStatus: 'failed' });
      this.options.onError?.(error);
      return null;
    }
  }

  private bindInstallEvents(): void {
    window.addEventListener('beforeinstallprompt', (event) => {
      event.preventDefault();
      this.installPrompt = event as InstallPromptEvent;
      this.patchState({ installAvailable: true });
    });

    window.addEventListener('appinstalled', () => {
      this.installPrompt = null;
      this.patchState({
        installAvailable: false,
        installed: true,
      });
    });
  }

  private bindControllerChange(): void {
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      this.waitingWorker = null;
      this.patchState({
        updateWaiting: false,
        controllerRevision: this.state.controllerRevision + 1,
      });
    });
  }

  private observeRegistration(registration: ServiceWorkerRegistration): void {
    if (registration.waiting && navigator.serviceWorker.controller) {
      this.setWaitingWorker(registration.waiting);
    }

    registration.addEventListener('updatefound', () => {
      const installing = registration.installing;
      if (!installing) return;

      installing.addEventListener('statechange', () => {
        if (
          installing.state === 'installed' &&
          navigator.serviceWorker.controller
        ) {
          this.setWaitingWorker(registration.waiting ?? installing);
        }
      });
    });
  }

  private setWaitingWorker(worker: ServiceWorker): void {
    this.waitingWorker = worker;
    this.patchState({ updateWaiting: true });
  }

  private waitForPageLoad(): Promise<void> {
    if (document.readyState === 'complete') return Promise.resolve();
    return new Promise((resolve) => {
      window.addEventListener('load', () => resolve(), { once: true });
    });
  }

  private patchState(update: Partial<PwaState>): void {
    this.state = { ...this.state, ...update };
    const snapshot = this.getState();
    this.options.onStateChange?.(snapshot);
    this.listeners.forEach((listener) => listener(snapshot));
  }
}

export function registerServiceWorker(
  options: RegisterServiceWorkerOptions = {},
): PwaController {
  const controller = new PwaController(options);
  void controller.start();
  return controller;
}
