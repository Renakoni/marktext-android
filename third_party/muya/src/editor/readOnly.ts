import type { Muya } from '../muya';
import { getLinkInfo } from '../utils/getLinkInfo';
import { LINK_SELECTOR } from './linkMouseEvents';

export function prepareReadingLinks(container: HTMLElement): void {
    for (const link of container.querySelectorAll<HTMLElement>(`${LINK_SELECTOR}, a[href]`)) {
        const href = getLinkInfo(link)?.href ?? link.getAttribute('href');
        if (!href)
            continue;
        link.setAttribute('href', href);
        link.setAttribute('tabindex', '0');
        link.setAttribute('role', 'link');
    }
}

function getReadingImage(target: Element): HTMLImageElement | null {
    const image = target.closest<HTMLImageElement>('img');
    return image && !image.closest('button, [role="button"], .mu-icon') ? image : null;
}

export function attachReadingEvents(muya: Muya): () => void {
    const { domNode, eventCenter } = muya;
    let pendingLink: { timer: ReturnType<typeof setTimeout>; timeStamp: number } | undefined;
    let press: PointerEvent | null = null;
    let suppressClick = false;
    const cancelLink = () => {
        if (pendingLink) {
            clearTimeout(pendingLink.timer);
            pendingLink = undefined;
        }
    };
    const cancelPress = () => {
        cancelLink();
        press = null;
        suppressClick = true;
    };
    const attach = (type: string, handler: EventListener) => {
        eventCenter.attachDOMEvent(domNode, type, (event) => {
            if (muya.isReadOnly)
                handler(event);
        }, true);
    };
    const blockMutation = (event: Event) => {
        event.preventDefault();
        event.stopImmediatePropagation();
    };
    const activate = (event: Event) => {
        if (!(event.target instanceof Element))
            return;
        // DiagramPreview owns activation, including links and PlantUML images inside it.
        if (event.target.closest('.mu-diagram-preview'))
            return;
        const link = event.target.closest<HTMLElement>(`${LINK_SELECTOR}, a[href]`);
        if (!link) {
            const image = getReadingImage(event.target);
            if (event instanceof MouseEvent && image) {
                const { originalSrc } = image.dataset;
                eventCenter.emit('preview-image', {
                    data: image.currentSrc || image.src,
                    label: image.alt,
                    ...(originalSrc && { originalSrc }),
                });
            }
            return;
        }
        event.preventDefault();
        event.stopImmediatePropagation();
        cancelLink();
        const data = getLinkInfo(link) ?? { href: link.getAttribute('href') };
        if (!data.href)
            return;
        const followLink = () => {
            pendingLink = undefined;
            if (muya.isReadOnly && domNode.isConnected && domNode.contains(link)
                && link.getAttribute('href') === data.href && document.getSelection()?.isCollapsed !== false) {
                eventCenter.emit('format-click', { event, formatType: 'link', data });
            }
        };
        if (event instanceof KeyboardEvent) {
            if (!event.repeat)
                followLink();
        }
        else if (event instanceof MouseEvent && event.button === 0 && event.detail <= 1
            && (!suppressClick || !event.detail) && document.getSelection()?.isCollapsed !== false) {
            pendingLink = { timer: setTimeout(followLink, 300), timeStamp: event.timeStamp };
        }
    };

    for (const type of ['beforeinput', 'paste', 'cut', 'drop', 'dragover'])
        attach(type, blockMutation);
    // A follow-up gesture may start outside the editor before the single-tap delay ends.
    eventCenter.attachDOMEvent(document, 'pointerdown', cancelLink, true);
    eventCenter.attachDOMEvent(document, 'scroll', (event) => {
        // Chromium can dispatch a scroll queued before the tap on the next frame.
        if (!pendingLink || event.timeStamp < pendingLink.timeStamp)
            return;
        // Tables can scroll inside the editor independently of the page.
        if (event.target instanceof Node && (event.target.contains(domNode) || domNode.contains(event.target)))
            cancelLink();
    }, true);
    attach('pointerdown', (event) => {
        suppressClick = false;
        press = event as PointerEvent;
    });
    attach('pointermove', (event) => {
        const { clientX, clientY } = event as PointerEvent;
        if (press && Math.hypot(clientX - press.clientX, clientY - press.clientY) > 8)
            cancelPress();
    });
    attach('pointerup', (event) => {
        if (press && event.timeStamp - press.timeStamp >= 500)
            cancelPress();
        press = null;
    });
    attach('pointercancel', cancelPress);
    attach('click', activate);
    attach('dblclick', cancelLink);
    attach('keydown', (event) => {
        if (!(event instanceof KeyboardEvent))
            return;
        if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'a') {
            event.preventDefault();
            muya.selectAll();
        }
        else if (event.key === 'Enter') {
            activate(event);
        }
    });
    attach('contextmenu', (event) => {
        cancelPress();
        if (!eventCenter.hasListeners('reading-context-menu') || !(event.target instanceof Element))
            return;
        const link = event.target.closest<HTMLElement>(`${LINK_SELECTOR}, a[href]`);
        event.preventDefault();
        eventCenter.emit('reading-context-menu', {
            event,
            href: link ? (getLinkInfo(link)?.href ?? link.getAttribute('href')) : null,
            image: getReadingImage(event.target)?.src,
        });
    });
    // EventCenter owns DOM listener cleanup; only the delayed activation needs separate disposal.
    return cancelLink;
}
