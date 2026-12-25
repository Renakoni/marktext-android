import type Format from '../block/base/format';
import type ParagraphContent from '../block/content/paragraphContent';
import type { Muya } from '../muya';
import type { IRenderCursor } from '../selection/types';
import type { IParagraphState } from '../state/types';
import type { IReadingSpan } from './readingText';
import type { IHighlight, Labels } from './types';
import { prepareReadingLinks } from '../editor/readOnly';
import logger from '../utils/logger';
import { tokenizer } from './lexer';
import { decodeMarkdownString } from '../utils/markdownEscape';
import { referenceLabelKey } from './linkDestination';
import Renderer from './renderer';
import { beginRules } from './rules';

const debug = logger('inlineRenderer:');

class InlineRenderer {
    public labels: Labels = new Map();
    public renderer: Renderer;
    private _labelsRevision = -1;

    constructor(public muya: Muya) {
        this.renderer = new Renderer(muya, this);
    }

    private _tokenizer(block: Format, highlights: IHighlight[]) {
        const { options } = this.muya;
        const { text } = block;
        const { labels } = this;

        // TODO: different content block should have different rules.
        // eg: atxheading.content has no soft|hard line break
        // setextheading.content has no heading rules.
        const hasBeginRules
            = /thematicbreak\.content|paragraph\.content|atxheading\.content/.test(
                block.blockName,
            );

        return tokenizer(text, { hasBeginRules, labels, options, highlights });
    }

    /**
     * Flush every cached image and force inline images to reload.
     *
     * The renderer memoises loaded images in `loadImageMap` (keyed by src,
     * skipped on the next render once `isSuccess` is true) and resolved URLs
     * in `urlMap`. When an image file changes on disk the cached entry would
     * otherwise keep the stale bitmap, so clearing both maps and re-rendering
     * every content block re-runs `loadImageAsync`, which loads the source
     * afresh.
     */
    invalidateImageCache() {
        this.renderer.loadImageMap.clear();
        this.renderer.pendingImageLoads.clear();
        this.renderer.urlMap.clear();

        const { scrollPage } = this.muya.editor;
        if (!scrollPage)
            return;

        scrollPage.breadthFirstTraverse((node) => {
            if (node.isContent())
                node.update();
        });
    }

    patch(block: Format, cursor?: IRenderCursor, highlights: IHighlight[] = []) {
        this.collectReferenceDefinitions();
        const { domNode } = block;
        if (block.isParent())
            debug.error('Patch can only handle content block');

        const tokens = this._tokenizer(block, highlights);
        const spans: IReadingSpan[] | undefined = this.muya.isReadOnly ? [] : undefined;
        const renderCursor = !spans && cursor?.block === block ? cursor : {};
        const html = this.renderer.output(tokens, block, renderCursor, spans);
        domNode!.innerHTML = html;
        block.renderedSpans = spans;
        if (this.muya.isReadOnly)
            prepareReadingLinks(domNode!);
    }

    // While the user types, the paragraph already has the new text but the
    // document state still holds the previous revision. Compare after flush
    // so renamed and deleted definitions also refresh their old references.
    refreshReferenceTargets() {
        const previous = this.labels;
        const current = this.collectReferenceDefinitions();
        if (previous === current)
            return;
        const page = this.muya.editor.scrollPage;
        for (const [label, info] of previous) {
            const next = current.get(label);
            if (!next || next.href !== info.href || next.title !== info.title)
                page?.updateRefLinkAndImage(label);
        }
        for (const label of current.keys()) {
            if (!previous.has(label))
                page?.updateRefLinkAndImage(label);
        }
    }

    collectReferenceDefinitions(): Labels {
        const { jsonState } = this.muya.editor;
        if (this._labelsRevision === jsonState.revision)
            return this.labels;

        const labels: Labels = new Map();
        // First definition wins. Traverse read-only references in source order.
        const pending = jsonState.rawState.slice().reverse();
        while (pending.length) {
            const state = pending.pop()!;
            if (state.name === 'paragraph') {
                const { label, info } = this.getLabelInfo(state);
                if (label && info && !labels.has(label))
                    labels.set(label, info);
            }
            else if ('children' in state) {
                for (let i = state.children.length - 1; i >= 0; i--)
                    pending.push(state.children[i]);
            }
        }

        this.labels = labels;
        this._labelsRevision = jsonState.revision;
        return labels;
    }

    getLabelInfo(blockOrState: ParagraphContent | IParagraphState) {
        const { text } = blockOrState;
        const tokens = beginRules.reference_definition.exec(text);
        let label = null;
        let info = null;
        if (tokens) {
            label = referenceLabelKey(tokens[2] + tokens[3]);
            info = {
                href: decodeMarkdownString(tokens[6]),
                title: decodeMarkdownString(tokens[10] || ''),
            };
        }

        return { label, info };
    }
}

export default InlineRenderer;
