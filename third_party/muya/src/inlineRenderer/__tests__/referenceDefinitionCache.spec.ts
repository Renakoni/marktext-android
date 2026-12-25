// @vitest-environment happy-dom

import type { Muya } from '../../muya';
import type { TState } from '../../state/types';
import * as json1 from 'ot-json1';
import { describe, expect, it, vi } from 'vitest';
import JSONState from '../../state';
import InlineRenderer from '..';

function makeRenderer(blocks: TState[]) {
    const muya = {
        options: {
            footnote: false,
            isGitlabCompatibilityEnabled: false,
            trimUnnecessaryCodeBlockEmptyLines: false,
            frontMatter: false,
            texMathDollars: false,
            listIndentation: 1,
        },
        eventCenter: { emit: () => {} },
    } as unknown as Muya;
    const jsonState = new JSONState(muya, blocks);
    Object.assign(muya, { editor: { jsonState } });
    const renderer = new InlineRenderer(muya);

    return { jsonState, renderer };
}

describe('reference definition collection cache', () => {
    it('scans document state once per revision', () => {
        const { jsonState, renderer } = makeRenderer([
            { name: 'paragraph', text: '[ref]: https://first.example' },
            { name: 'paragraph', text: '[label][ref]' },
        ]);
        const readState = vi.spyOn(jsonState, 'rawState', 'get');

        renderer.collectReferenceDefinitions();
        renderer.collectReferenceDefinitions();

        expect(readState).toHaveBeenCalledTimes(1);
        expect(renderer.labels.get('ref')?.href).toBe('https://first.example');
    });

    it('visits deeply nested definitions in document order without cloning the document', () => {
        const { jsonState, renderer } = makeRenderer([]);
        let nested: TState = { name: 'paragraph', text: '[Ref]:\t/first' };
        for (let i = 0; i < 12000; i++)
            nested = { name: 'block-quote', children: [nested] };
        vi.spyOn(jsonState, 'rawState', 'get').mockReturnValue([
            nested,
            { name: 'paragraph', text: '[ref]: /second' },
        ]);
        const clone = vi.spyOn(jsonState, 'getState');
        expect(renderer.collectReferenceDefinitions().get('ref')?.href).toBe('/first');
        expect(clone).not.toHaveBeenCalled();
    });

    it('recollects after document replacement and applied edits', () => {
        const { jsonState, renderer } = makeRenderer([
            { name: 'paragraph', text: '[ref]: https://first.example' },
        ]);
        const initialRevision = jsonState.revision;

        renderer.collectReferenceDefinitions();
        jsonState.setContent([
            { name: 'paragraph', text: '[ref]: https://second.example' },
        ]);
        expect(jsonState.revision).toBe(initialRevision + 1);

        const readState = vi.spyOn(jsonState, 'rawState', 'get');
        renderer.collectReferenceDefinitions();
        renderer.collectReferenceDefinitions();
        expect(readState).toHaveBeenCalledTimes(1);
        expect(renderer.labels.get('ref')?.href).toBe('https://second.example');

        jsonState.dispatch(
            json1.replaceOp(
                [0, 'text'],
                '[ref]: https://second.example',
                '[ref]: https://third.example',
            ),
        );
        expect(jsonState.revision).toBe(initialRevision + 2);

        readState.mockClear();
        renderer.collectReferenceDefinitions();
        renderer.collectReferenceDefinitions();
        expect(readState).toHaveBeenCalledTimes(1);
        expect(renderer.labels.get('ref')?.href).toBe('https://third.example');
    });
});
