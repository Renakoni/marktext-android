import type { IDiagramState } from '../../state/types';
import { firstWordOfInfo } from '../index';

const DIAGRAM_TYPES = ['mermaid', 'plantuml', 'vega-lite', 'flowchart', 'sequence'] as const;

export function diagramFromOpeningFence(line: string) {
    const match = /^ {0,3}(`{3,})[ \t]*([^`\n]*)$/.exec(line);
    return match ? diagramFromFence(match[2], '', match[1].length) : null;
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
