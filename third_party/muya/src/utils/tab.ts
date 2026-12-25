export function tabText(tabSize: number | 'tab'): string {
    return tabSize === 'tab' ? '\t' : ' '.repeat(tabSize);
}
