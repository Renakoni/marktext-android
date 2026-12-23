import type { TState } from './types';

/** Copy document state without structuredClone overhead or recursive calls. */
export function cloneStateTree(states: readonly TState[]): TState[] {
    const result: TState[] = [];
    const pending = [{ states, target: result }];
    while (pending.length) {
        const { states: source, target } = pending.pop()!;
        for (const state of source) {
            const clone = { ...state };
            if ('meta' in clone && clone.meta) {
                clone.meta = { ...clone.meta };
                if ('sourceMarkers' in clone.meta && clone.meta.sourceMarkers)
                    clone.meta.sourceMarkers = [...clone.meta.sourceMarkers];
            }
            if ('children' in clone) {
                const children = clone.children;
                clone.children = [];
                pending.push({ states: children, target: clone.children });
            }
            target.push(clone);
        }
    }
    return result;
}
