import type { ILexOption, ListItemToken, TBlockToken } from '../utils/marked/types';
import type {
    IAtxHeadingState,
    IBulletListState,
    IListItemState,
    IOrderListState,
    ISetextHeadingState,
    ITableState,
    ITaskListItemState,
    ITaskListState,
    TState,
} from './types';
import { diagramFromFence, fenceMeta } from '../utils/diagram/fence';
import { toListDelimiter } from '../utils/listMarker';
import logger from '../utils/logger';
import { lexBlock } from '../utils/marked';
import { isAnyListState } from './types';

const debug = logger('import markdown: ');

interface IMarkdownToStateOptions extends ILexOption {
    trimUnnecessaryCodeBlockEmptyLines?: boolean;
}

// Token types whose handler manipulates the `parentList` stack (push a
// container and recurse via synthetic `block-end`), as opposed to the leaf
// tokens that only append a state to the current level.
const CONTAINER_TOKEN_TYPES = new Set([
    'block-end',
    'blockquote',
    'multilineBlockquote',
    'githubAlert',
    'list',
    'list_item',
    'footnote',
]);

export class MarkdownToState {
    constructor(private _options: IMarkdownToStateOptions = {}) {}

    generate(markdown: string): TState[] {
        return this._convertMarkdownToState(markdown);
    }

    private _convertMarkdownToState(markdown: string): TState[] {
        const { trimUnnecessaryCodeBlockEmptyLines = false } = this._options;

        // markdownToState injects synthetic `block-end` markers (see the
        // blockquote/list/list_item/footnote cases below) to pop the parent
        // stack, so the working stream is wider than what `lexBlock` returns.
        const tokens: TBlockToken[] = lexBlock(markdown, this._options);

        const states: TState[] = [];
        let token: TBlockToken | undefined;
        const parentList: TState[][] = [states];
        let afterBlankLine = false;

        // eslint-disable-next-line no-cond-assign
        while ((token = tokens.shift())) {
            if (CONTAINER_TOKEN_TYPES.has(token.type))
                this._handleContainerToken(token, parentList, tokens, afterBlankLine);
            else
                this._handleLeafToken(token, parentList, tokens, trimUnnecessaryCodeBlockEmptyLines);
            afterBlankLine = token.type === 'space';
        }

        return states.length ? states : [{ name: 'paragraph', text: '' }];
    }

    private _handleContainerToken(
        token: TBlockToken,
        parentList: TState[][],
        tokens: TBlockToken[],
        afterBlankLine: boolean,
    ) {
        let state: TState;
        switch (token.type) {
            // Marks the end of the children's traversal and a return to the previous level
            case 'block-end': {
                // Fix #1735 the blockquote maybe empty. like bellow:
                // >
                // bar
                if (
                    parentList[0].length === 0
                    && (token.tokenType === 'blockquote'
                        || token.tokenType === 'multilineBlockquote'
                        || token.tokenType === 'list-item')
                ) {
                    state = {
                        name: 'paragraph' as const,
                        text: '',
                    };
                    parentList[0].push(state);
                }
                parentList.shift();
                break;
            }

            case 'githubAlert': {
                state = { name: 'github-alert', meta: token.meta, children: [] };
                parentList[0].push(state);
                parentList.unshift(state.children);
                tokens.unshift({ type: 'block-end', tokenType: 'githubAlert' });
                for (let index = token.tokens.length - 1; index >= 0; index--)
                    tokens.unshift(token.tokens[index] as TBlockToken);
                break;
            }

            case 'blockquote':
            case 'multilineBlockquote': {
                state = {
                    name: 'block-quote' as const,
                    ...(token.type === 'multilineBlockquote' ? { meta: { style: 'fenced' as const } } : {}),
                    children: [],
                };
                parentList[0].push(state);
                parentList.unshift(state.children);
                tokens.unshift({ type: 'block-end', tokenType: token.type });
                tokens.unshift(...(token.tokens as TBlockToken[]));
                break;
            }

            case 'list': {
                const listState = this._buildListState(token);
                const previous = parentList[0][parentList[0].length - 1];
                if (afterBlankLine && previous && isAnyListState(previous))
                    listState.meta.blankLineBefore = true;
                state = listState;
                parentList[0].push(state);
                parentList.unshift(state.children);
                tokens.unshift({ type: 'block-end', tokenType: 'list' });
                tokens.unshift(...(token.items as TBlockToken[]));
                break;
            }

            case 'list_item': {
                const { listItemType, checked, orderMarker } = token;
                let itemState: IListItemState | ITaskListItemState;
                if (listItemType === 'task') {
                    itemState = {
                        name: 'task-list-item',
                        meta: {
                            checked: Boolean(checked),
                            ...(orderMarker ? { orderMarker } : {}),
                        },
                        children: [],
                    };
                }
                else {
                    itemState = {
                        name: 'list-item',
                        ...(orderMarker ? { meta: { orderMarker } } : {}),
                        children: [],
                    };
                }

                state = itemState;
                parentList[0].push(state);
                parentList.unshift(state.children);
                tokens.unshift({ type: 'block-end', tokenType: 'list-item' });
                tokens.unshift(...(token.tokens as TBlockToken[]));
                break;
            }

            case 'footnote': {
                // The footnote extension (utils/marked/extensions/footnote.ts)
                // emits a parent token whose `tokens` array holds nested
                // block tokens. Mirror that into a `footnote` container
                // state and recurse via tokens.unshift / block-end.
                const { identifier } = token;
                state = {
                    name: 'footnote' as const,
                    meta: { identifier },
                    children: [],
                };
                parentList[0].push(state);
                parentList.unshift(state.children);
                tokens.unshift({ type: 'block-end', tokenType: 'footnote' });
                tokens.unshift(...(token.tokens as TBlockToken[]));
                break;
            }
        }
    }

    private _buildListState(
        token: Extract<TBlockToken, { type: 'list' }>,
    ): IOrderListState | IBulletListState | ITaskListState {
        const { listType, loose, start } = token;
        const bulletMarkerOrDelimiter = token.items[0].bulletMarkerOrDelimiter;
        const ordered = token.ordered === true;
        // Resolved by `compatibleTaskList` (list's first marker + run offset).
        const orderStart
            = typeof start === 'number' && Number.isFinite(start) ? start : 1;
        const sourceMarkers = token.items.map((item: ListItemToken) => item.orderMarker);
        const markers = sourceMarkers.every((marker): marker is string => !!marker)
            ? { sourceMarkers }
            : {};
        const delimiter = token.delimiter ?? toListDelimiter(bulletMarkerOrDelimiter);
        const style = token.style && token.style !== 'decimal' ? { style: token.style } : {};

        if (listType === 'order') {
            return {
                name: 'order-list',
                meta: {
                    loose,
                    start: orderStart,
                    delimiter,
                    ...style,
                    ...markers,
                },
                children: [],
            };
        }

        if (listType === 'task') {
            return ordered
                ? {
                        name: 'task-list',
                        meta: {
                            ordered: true,
                            loose,
                            start: orderStart,
                            delimiter,
                            ...style,
                            ...markers,
                        },
                        children: [],
                    }
                : {
                        name: 'task-list',
                        meta: { loose, marker: bulletMarkerOrDelimiter || '-' },
                        children: [],
                    };
        }

        return {
            name: 'bullet-list',
            meta: { loose, marker: bulletMarkerOrDelimiter || '-' },
            children: [],
        };
    }

    private _handleLeafToken(
        token: TBlockToken,
        parentList: TState[][],
        tokens: TBlockToken[],
        trimUnnecessaryCodeBlockEmptyLines: boolean,
    ) {
        let state: TState;
        let value: string;
        switch (token.type) {
            case 'frontmatter': {
                const { lang, style, text } = token;
                value = text.replace(/\n$/, '');

                state = {
                    name: 'frontmatter' as const,
                    meta: {
                        lang,
                        style,
                    },
                    text: value,
                };

                parentList[0].push(state);
                break;
            }

            case 'hr': {
                state = {
                    name: 'thematic-break' as const,
                    text: token.raw.replace(/\n+$/, ''),
                };

                parentList[0].push(state);
                break;
            }

            case 'heading': {
                const { headingStyle, depth } = token;
                const raw = token.raw.replace(/\n+$/, '');

                if (headingStyle === 'atx') {
                    const atxState: IAtxHeadingState = {
                        name: 'atx-heading',
                        meta: { level: depth },
                        text: raw,
                    };
                    state = atxState;
                }
                else {
                    const underlineStart = raw.lastIndexOf('\n');
                    const setextState: ISetextHeadingState = {
                        name: 'setext-heading',
                        meta: { level: depth, underline: raw.slice(underlineStart + 1) },
                        text: raw.slice(0, underlineStart),
                    };
                    state = setextState;
                }

                parentList[0].push(state);
                break;
            }

            case 'code': {
                const { codeBlockStyle, text, lang: infoString = '', raw = '' } = token;
                // The serializer supplies the final newline for both kinds of code block.
                const codeText = text.replace(/\n$/, '');
                const marker = /^ {0,3}(`{3,}|~{3,})/.exec(raw)?.[1];
                parentList[0].push(
                    this._buildCodeState(codeText, infoString, codeBlockStyle, trimUnnecessaryCodeBlockEmptyLines, marker),
                );
                break;
            }

            case 'table': {
                const { header, align, rows } = token;
                const tableState: ITableState = {
                    name: 'table',
                    children: [],
                };

                tableState.children.push({
                    name: 'table.row',
                    children: header.map((h, i) => ({
                        name: 'table.cell' as const,
                        meta: { align: align[i] || 'none' },
                        text: h.text,
                    })),
                });

                tableState.children.push(
                    ...rows.map(row => ({
                        name: 'table.row' as const,
                        children: row.map((c, i) => ({
                            name: 'table.cell' as const,
                            meta: { align: align[i] || 'none' },
                            text: c.text,
                        })),
                    })),
                );

                state = tableState;
                parentList[0].push(state);
                break;
            }

            case 'html': {
                const text = token.text.trim();
                // TODO: Treat html state which only contains one img as paragraph, we maybe add image state in the future.
                const isSingleImage = /^<img[^<>]+>$/.test(text);
                if (isSingleImage) {
                    state = {
                        name: 'paragraph' as const,
                        text,
                    };
                    parentList[0].push(state);
                }
                else {
                    state = {
                        name: 'html-block' as const,
                        text,
                    };
                    parentList[0].push(state);
                }
                break;
            }

            case 'multiplemath': {
                const text = token.text.trim();
                const { mathStyle = '' } = token;
                const marker = mathStyle === 'gfm' ? /^ {0,3}(`{3,}|~{3,})/.exec(token.raw)?.[1] : undefined;
                const state = {
                    name: 'math-block' as const,
                    text,
                    meta: { mathStyle, ...fenceMeta(marker?.length, marker?.[0]) },
                };
                parentList[0].push(state);
                break;
            }

            case 'text': {
                value = token.text;
                while (tokens[0]?.type === 'text') {
                    const next = tokens.shift() as Extract<TBlockToken, { type: 'text' }>;
                    value += `\n${next.text}`;
                }
                state = {
                    name: 'paragraph',
                    text: value,
                };
                parentList[0].push(state);
                break;
            }

            case 'paragraph': {
                value = token.text;
                state = {
                    name: 'paragraph' as const,
                    text: value,
                };
                parentList[0].push(state);
                break;
            }

            case 'space': {
                break;
            }

            case 'def': {
                // Marked v16 hoists `[label]: url "title"` reference
                // definitions to block-level `def` tokens. Lower them back
                // to paragraph state nodes so the rest of the pipeline —
                // `InlineRenderer.collectReferenceDefinitions` (regex scan
                // over paragraph text) and round-trip serialization —
                // keeps working without a dedicated state node.
                // Aligns with marktext's "definition is paragraph text"
                // model. See plan section 13 (PR-16).
                state = {
                    name: 'paragraph' as const,
                    text: token.raw.replace(/\n+$/, ''),
                };
                parentList[0].push(state);
                break;
            }

            default:
                debug.warn(`Unknown type ${token.type}`);
                break;
        }
    }

    private _buildCodeState(
        text: string,
        infoString: string,
        codeBlockStyle: 'indented' | undefined,
        trimUnnecessaryCodeBlockEmptyLines: boolean,
        marker?: string,
    ): TState {
        let value = text;
        // Fix: #1265.
        if (
            trimUnnecessaryCodeBlockEmptyLines
            && (value.endsWith('\n') || value.startsWith('\n'))
        ) {
            value = value.replace(/\n+$/, '').replace(/^\n+/, '');
        }

        const fence = fenceMeta(marker?.length, marker?.[0]);
        const diagram = diagramFromFence(infoString, value, fence);
        if (diagram)
            return diagram;

        // walkTokens (utils/marked/walkTokens.ts) writes
        // codeBlockStyle = 'fenced' for fenced blocks and
        // leaves 'indented' for indented blocks. marked's
        // type widens the field to `'indented' | undefined`,
        // but `'fenced'` reaches us at runtime via the
        // walkTokens assignment — hence the cast.
        const isFenced = (codeBlockStyle as 'indented' | 'fenced' | undefined) === 'fenced';
        return {
            name: 'code-block' as const,
            meta: {
                type: isFenced ? 'fenced' : 'indented',
                // The full info string verbatim (empty for indented blocks); the
                // language is its first word — see `firstWordOfInfo`.
                lang: infoString,
                ...(isFenced ? fence : {}),
            },
            text: value,
        };
    }
}
