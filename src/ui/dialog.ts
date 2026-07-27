export interface DialogAction {
  id?: string;
  label: string;
  style?: 'primary' | 'secondary' | 'ghost' | 'danger';
  disabled?: boolean;
  onSelect: () => void;
}

export interface DialogOptions {
  title: string;
  body: string;
  content?: HTMLElement;
  actions: DialogAction[];
  secondaryActions?: DialogAction[];
  secondaryLabel?: string;
  allowEscape?: boolean;
  badge?: string;
  initialFocus?: HTMLElement;
  onOpen?: (dialog: HTMLElement) => void;
}

export class DialogController {
  private closeCurrent: (() => void) | null = null;

  open(options: DialogOptions): () => void {
    this.close();

    const previousFocus = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
    const app = document.querySelector<HTMLElement>('#app');
    const previousOverflow = document.body.style.overflow;
    app?.setAttribute('inert', '');
    app?.setAttribute('aria-hidden', 'true');
    document.body.style.overflow = 'hidden';

    const backdrop = document.createElement('div');
    backdrop.className = 'dialog-backdrop';

    const dialog = document.createElement('section');
    dialog.className = 'dialog';
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');

    const titleId = `dialog-title-${Date.now()}`;
    dialog.setAttribute('aria-labelledby', titleId);

    if (options.badge) {
      const badge = document.createElement('div');
      badge.className = 'dialog-badge';
      badge.setAttribute('aria-hidden', 'true');
      badge.textContent = options.badge;
      dialog.append(badge);
    }

    const title = document.createElement('h2');
    title.id = titleId;
    title.tabIndex = -1;
    title.textContent = options.title;

    const body = document.createElement('p');
    const bodyId = `dialog-body-${Date.now()}`;
    body.id = bodyId;
    body.textContent = options.body;
    dialog.setAttribute('aria-describedby', bodyId);

    const mainActions = document.createElement('div');
    mainActions.className = 'dialog-actions';
    options.actions.forEach((action) => mainActions.append(this.createButton(action)));

    dialog.append(title, body);
    if (options.content) dialog.append(options.content);
    dialog.append(mainActions);

    if (options.secondaryActions?.length) {
      const label = document.createElement('p');
      label.className = 'dialog-section-label';
      label.textContent = options.secondaryLabel ?? '';

      const secondaryActions = document.createElement('div');
      secondaryActions.className = 'dialog-secondary-actions';
      options.secondaryActions.forEach((action) => {
        secondaryActions.append(this.createButton(action));
      });
      dialog.append(label, secondaryActions);
    }

    backdrop.append(dialog);
    document.body.append(backdrop);
    options.onOpen?.(dialog);

    const onKeydown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && options.allowEscape) {
        event.preventDefault();
        this.close();
        return;
      }

      if (event.key !== 'Tab') return;
      const focusable = this.focusableElements(dialog);
      const first = focusable[0];
      const last = focusable.at(-1);
      if (!first || !last) {
        event.preventDefault();
        title.focus();
        return;
      }

      if (
        event.shiftKey &&
        (document.activeElement === first || document.activeElement === title)
      ) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', onKeydown);

    this.closeCurrent = () => {
      document.removeEventListener('keydown', onKeydown);
      backdrop.remove();
      app?.removeAttribute('inert');
      app?.removeAttribute('aria-hidden');
      document.body.style.overflow = previousOverflow;
      if (previousFocus?.isConnected) previousFocus.focus();
      this.closeCurrent = null;
    };

    if (
      options.initialFocus &&
      dialog.contains(options.initialFocus) &&
      !options.initialFocus.hasAttribute('disabled')
    ) {
      options.initialFocus.focus();
    } else {
      (this.focusableElements(dialog)[0] ?? title).focus();
    }
    return () => this.close();
  }

  close(): void {
    this.closeCurrent?.();
  }

  private createButton(action: DialogAction): HTMLButtonElement {
    const button = document.createElement('button');
    button.type = 'button';
    if (action.id) button.id = action.id;
    button.className = `dialog-button ${action.style ?? 'secondary'}`;
    button.textContent = action.label;
    button.disabled = action.disabled ?? false;
    button.addEventListener('click', action.onSelect);
    return button;
  }

  private focusableElements(container: HTMLElement): HTMLElement[] {
    return [
      ...container.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
      ),
    ].filter((element) => !element.hasAttribute('hidden'));
  }
}
