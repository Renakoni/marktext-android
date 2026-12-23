import type { TState } from './types';

/**
 * Clone Muya's bounded document-state schema without the high fixed cost of
 * structuredClone on Android WebView. Ordered lists also carry the original
 * marker array in their metadata.
 */
export function cloneStateTree(states: readonly TState[]): TState[] {
    return states.map((state) => {
        if ('children' in state) {
            const children = cloneStateTree(state.children);
            if ('meta' in state && state.meta) {
                return {
                    ...state,
                    meta: {
                        ...state.meta,
                        ...('sourceMarkers' in state.meta && state.meta.sourceMarkers
                            ? { sourceMarkers: [...state.meta.sourceMarkers] }
                            : {}),
                    },
                    children,
                } as TState;
            }
            return { ...state, children } as TState;
        }

        if ('meta' in state) {
            return { ...state, meta: { ...state.meta } } as TState;
        }

        return { ...state };
    });
}
