import type { ICodeBlockState, IDiagramState, IMathBlockState } from '../../state/types';
import { matchOpeningFence } from '../../inlineRenderer/rules';
import { firstWordOfInfo } from '../index';

const DIAGRAM_TYPES = ['mermaid', 'plantuml', 'vega-lite', 'flowchart', 'sequence'] as const;

// Missing metadata means the original three-backtick fence.
export function fenceMeta(length?: number, char?: string) {
    return {
        ...(length && length > 3 ? { fenceLength: length } : {}),
        ...(char === '~' ? { fenceChar: '~' as const } : {}),
    };
}

export function blockFromOpeningFence(line: string, picked?: string, texMathGfm = false): ICodeBlockState | IDiagramState | IMathBlockState | null {
    const match = matchOpeningFence(line);
    if (!match)
        return null;

    const marker = match[1].trimStart();
    const fence = fenceMeta(marker.length, marker[0]);
    const info = match[2].trimStart();
    // A fully typed diagram language takes precedence over a fuzzy suggestion.
    const diagram = diagramFromFence(info, '', fence);
    if (diagram)
        return diagram;

    const lang = picked ? info.replace(/^\S*/, picked) : info;
    if (texMathGfm && lang.trimEnd() === 'math')
        return { name: 'math-block', text: '', meta: { mathStyle: 'gfm', ...fence } };
    return (picked && diagramFromFence(lang, '', fence)) || {
        name: 'code-block',
        meta: { lang, type: 'fenced', ...fence },
        text: '',
    };
}

export function diagramFromFence(info: string, text = '', fence: ReturnType<typeof fenceMeta> = {}): IDiagramState | null {
    const lang = firstWordOfInfo(info);
    const type = DIAGRAM_TYPES.find(value => value === lang);
    if (!type)
        return null;

    return {
        name: 'diagram',
        text,
        meta: {
            type,
            lang: type === 'vega-lite' ? 'json' : 'yaml',
            ...(info.length > type.length ? { infoSuffix: info.slice(type.length) } : {}),
            ...fence,
        },
    };
}

// An interior line made of the same marker must not close the block.
export function codeFenceLength(lines: string[], marker: '`' | '~', stored?: number): number {
    const run = marker === '~' ? /^~+$/ : /^`+$/;
    let longestInterior = 0;
    for (const line of lines) {
        const trimmed = line.trim();
        if (run.test(trimmed))
            longestInterior = Math.max(longestInterior, trimmed.length);
    }

    return Math.max(3, stored ?? 3, longestInterior + 1);
}
