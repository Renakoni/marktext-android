import type I18n from '../i18n';

// A second tap supersedes the first write, even if its promise finishes first.
const pending = new WeakMap<HTMLElement, () => void>();

export function beginCopyFeedback(button: HTMLElement, label: string, i18n: I18n) {
    pending.get(button)?.();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const reset = () => {
        clearTimeout(timer);
        button.classList.remove('mu-copy-success');
        delete button.dataset.copyFeedback;
        button.setAttribute('title', label);
        button.setAttribute('aria-label', label);
        pending.delete(button);
    };
    pending.set(button, reset);

    return (ok: boolean) => {
        if (pending.get(button) !== reset)
            return;
        const message = i18n.t(ok ? 'Copied' : 'Copy failed');
        button.classList.toggle('mu-copy-success', ok);
        button.setAttribute('title', message);
        button.setAttribute('aria-label', message);
        if (!ok)
            button.dataset.copyFeedback = message;
        timer = setTimeout(reset, 2000);
    };
}
