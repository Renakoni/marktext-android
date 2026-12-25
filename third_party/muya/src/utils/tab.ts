import { isOsx } from '../config';

export function tabText(tabSize: number | 'tab'): string {
    return tabSize === 'tab' ? '\t' : ' '.repeat(tabSize);
}

export function isIndentShortcut(event: Event, osx = isOsx): boolean {
    return event instanceof KeyboardEvent && event.type === 'keydown'
        && !event.defaultPrevented && !event.shiftKey && !event.altKey
        && (osx ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey)
        && (event.key === '[' || event.key === ']');
}

export function editTab(text: string, anchor: number, focus: number, tabSize: number | 'tab', unindent = false, forceLines = false) {
    const start = Math.min(anchor, focus);
    const end = Math.max(anchor, focus);
    const firstLine = start === 0 ? 0 : text.lastIndexOf('\n', start - 1) + 1;
    const multiLine = text.slice(start, end).includes('\n');
    if (!unindent && !multiLine && !forceLines) {
        const insert = tabText(tabSize);
        const offset = start + insert.length;
        return { text: text.slice(0, start) + insert + text.slice(end), anchor: offset, focus: offset };
    }

    const unit = tabText(tabSize);
    const width = tabSize === 'tab' ? 4 : tabSize;
    const parts: string[] = [];
    let copied = 0;
    let nextAnchor = anchor;
    let nextFocus = focus;
    let offset = firstLine;
    // Use the original source offsets throughout. Rebuilding the entire string
    // after each selected line makes a large code block quadratic.
    while (offset < end || (offset === end && start === end)) {
        const newline = text.indexOf('\n', offset);
        const finish = newline < 0 ? text.length : newline;
        let remove = 0;
        if (unindent) {
            if (text[offset] === '\t')
                remove = 1;
            else
                while (remove < width && text[offset + remove] === ' ')
                    remove++;
        }
        const insert = !unindent && (finish > offset || start === end) ? unit : '';
        if (remove || insert) {
            parts.push(text.slice(copied, offset), insert);
            copied = offset + remove;
            if (offset <= anchor)
                nextAnchor += insert.length - Math.min(remove, anchor - offset);
            if (offset <= focus)
                nextFocus += insert.length - Math.min(remove, focus - offset);
        }
        if (newline < 0)
            break;
        offset = newline + 1;
    }
    parts.push(text.slice(copied));
    return { text: parts.join(''), anchor: nextAnchor, focus: nextFocus };
}
