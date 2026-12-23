import type { ICodeBlockState, IDiagramState } from '../../state/types';
import { firstWordOfInfo } from '../index';

const DIAGRAM_TYPES = ['mermaid', 'plantuml', 'vega-lite', 'flowchart', 'sequence'] as const;

export function blockFromOpeningFence(line: string, picked?: string): ICodeBlockState | IDiagramState | null {
    const match = /^ {0,3}(`{3,})([^`\n]*)$/.exec(line);
    if (!match)
        return null;

    const fenceLength = match[1].length;
    const info = match[2].trimStart();
    // A fully typed diagram language takes precedence over a fuzzy suggestion.
    const diagram = diagramFromFence(info, '', fenceLength);
    if (diagram)
        return diagram;

    const lang = picked ? info.replace(/^\S*/, picked) : info;
    return (picked && diagramFromFence(lang, '', fenceLength)) || {
        name: 'code-block',
        meta: { lang, type: 'fenced', ...(fenceLength > 3 ? { fenceLength } : {}) },
        text: '',
    };
}

export function diagramFromFence(info: string, text = '', fenceLength?: number): IDiagramState | null {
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
            ...(fenceLength && fenceLength > 3 ? { fenceLength } : {}),
        },
    };
}
