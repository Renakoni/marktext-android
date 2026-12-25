import type {
    IAtxHeadingState,
    IBlockQuoteState,
    IBulletListState,
    ICodeBlockState,
    IDiagramState,
    IFootnoteBlockState,
    IFrontmatterState,
    IHtmlBlockState,
    IListItemState,
    IMathBlockState,
    IOrderListState,
    IParagraphState,
    ISetextHeadingState,
    ITableState,
    ITaskListItemState,
    ITaskListState,
    IThematicBreakState,
    TState,
} from './types';
/* eslint-disable no-fallthrough */
/**
 * Hi contributors!
 *
 * Before you edit or update codes in this file,
 * make sure you have read this bellow:
 * Commonmark Spec: https://spec.commonmark.org/0.29/
 * GitHub Flavored Markdown Spec: https://github.github.com/gfm/
 * Pandoc Markdown: https://pandoc.org/MANUAL.html#pandocs-markdown
 * The output markdown needs to obey the standards of these Spec.
 */
import { deepClone } from '../utils';
import { codeFenceLength } from '../utils/diagram/fence';
import { githubAlertMarker } from '../utils/githubAlerts';
import { indentationWidth, indentToTabStop, indentWithTabs, removeIndent } from '../utils/indentation';
import { continuesList, formatListMarker, minSpacesAfterMarker, parseListMarker } from '../utils/listMarker';
import logger from '../utils/logger';
import stringWidth from '../utils/stringWidth';
import { BlockBoundaryResolver } from './blockBoundary';
import { isAnyListState } from './types';

const debug = logger('export markdown: ');

type TListMeta = IBulletListState['meta'] | IOrderListState['meta'] | ITaskListState['meta'];

function wouldMergeAdjacentLists(previous: TListMeta, meta: TListMeta): boolean {
    if ('delimiter' in previous && 'delimiter' in meta) {
        return continuesList(
            { style: previous.style ?? 'decimal', delimiter: previous.delimiter },
            { value: meta.start, style: meta.style ?? 'decimal', delimiter: meta.delimiter },
            meta.sourceMarkers?.[0],
        );
    }

    return 'marker' in previous && 'marker' in meta && previous.marker === meta.marker;
}

function escapeText(str: string) {
    return str.replace(/(?<!\\)\|/g, '\\|');
}

export interface IExportMarkdownOptions {
    listIndentation?: number | string;
    fancyLists?: boolean;
}

export default class ExportMarkdown {
    private _blockBoundary = new BlockBoundaryResolver();

    // Open list metadata stack; innermost settings control nested item serialization.
    private _listType: TListMeta[];

    private _isLooseParentList: boolean;
    private _listIndentation: string;
    private _listIndentationCount: number;
    private _fancyLists: boolean;

    constructor(
        {
            listIndentation,
            fancyLists = false,
        }: IExportMarkdownOptions = {
            listIndentation: 1,
        },
    ) {
        this._listType = []; // 'ul' or 'ol'
        // helper to translate the first tight item in a nested list
        this._isLooseParentList = true;
        this._fancyLists = fancyLists;

        // set and validate settings
        this._listIndentation = 'number';
        if (listIndentation === 'tab') {
            this._listIndentation = 'tab';
            this._listIndentationCount = 4;
        }
        else if (listIndentation === 'dfm') {
            this._listIndentation = 'dfm';
            this._listIndentationCount = 4;
        }
        else if (typeof listIndentation === 'number') {
            this._listIndentationCount = Math.min(Math.max(listIndentation, 1), 4);
        }
        else {
            this._listIndentationCount = 1;
        }
    }

    generate(states: TState[]) {
        this._blockBoundary.reset();
        return this._convertStatesToMarkdown(states);
    }

    private _convertStatesToMarkdown(
        states: TState[],
        indent = '',
        listIndent = '',
        tightListItem = false,
    ): string {
        const result: string[] = [];
        let previousState: TState | undefined;

        for (let state of states) {
            if (isAnyListState(state)) {
                this._serializeListBlock(state, result, indent, listIndent, previousState);
            }
            else if (state.name === 'list-item' || state.name === 'task-list-item') {
                this._serializeListItemBlock(state, result, indent, listIndent, previousState === undefined);
            }
            else {
                const separation = previousState
                    ? this._blockBoundary.resolve(previousState, state, { tightListItem })
                    : 'adjacent';
                // Blank lines alone would combine two indented code blocks.
                if (separation === 'rewrite-required' && state.name === 'code-block')
                    state = { ...state, meta: { ...state.meta, type: 'fenced' } };
                if (separation === 'blank-line' || (separation === 'rewrite-required' && !tightListItem))
                    this._insertLineBreak(result, indent);
                this._serializeSimpleBlock(state, result, indent);
            }

            previousState = state;
        }

        return result.join('');
    }

    private _serializeSimpleBlock(state: TState, result: string[], indent: string) {
        switch (state.name) {
            case 'frontmatter':
                result.push(this._serializeFrontMatter(state));
                break;

            case 'paragraph':

            case 'thematic-break':
                result.push(this._serializeTextParagraph(state, indent));
                break;

            case 'atx-heading':
                result.push(this._serializeAtxHeading(state, indent));
                break;

            case 'setext-heading':
                result.push(this._serializeSetextHeading(state, indent));
                break;

            case 'code-block':
                result.push(this._serializeCodeBlock(state, indent));
                break;

            case 'html-block':
                result.push(this._serializeHtmlBlock(state, indent));
                break;

            case 'math-block':
                result.push(this._serializeMathBlock(state, indent));
                break;

            case 'diagram':
                result.push(this._serializeDiagramBlock(state, indent));
                break;

            case 'github-alert': {
                const prefix = `${indent}> `;
                const body = this._convertStatesToMarkdown(state.children, prefix);
                result.push(`${prefix}${githubAlertMarker(state.meta)}\n${state.meta.blankLineAfterMarker && body.trim() ? `${prefix}\n` : ''}${body}`);
                break;
            }

            case 'block-quote':
                result.push(this._serializeBlockquote(state, indent));
                break;

            case 'table':
                result.push(this._serializeTable(state, indent));
                break;

            case 'footnote':
                result.push(this._serializeFootnote(state, indent));
                break;

            default: {
                debug.warn(
                    'convertStatesToMarkdown: Unknown state type:',
                    state.name,
                );
                break;
            }
        }
    }

    private _serializeListBlock(
        state: IOrderListState | IBulletListState | ITaskListState,
        result: string[],
        indent: string,
        listIndent: string,
        previous: TState | undefined,
    ) {
        const looseParent = this._isLooseParentList;
        let insertNewLine = looseParent;
        this._isLooseParentList = true;
        const meta = deepClone(state.meta);
        // Insertions, removals and moves invalidate the original numbering.
        if (state.name !== 'bullet-list' && 'sourceMarkers' in meta && meta.sourceMarkers) {
            const markers = meta.sourceMarkers;
            if (markers.length !== state.children.length
                || !state.children.every((child, index) => child.meta?.orderMarker === markers[index]))
                delete meta.sourceMarkers;
        }
        if (previous?.name === 'paragraph' && previous.text.trim() !== '') {
            // Empty items and non-1 ordered lists cannot interrupt a paragraph.
            const first = state.children[0]?.children[0];
            const empty = !first || (first.name === 'paragraph' && first.text.trim() === '');
            // Fancy markers starting at one can interrupt text inside a list item.
            // Decimal non-1 starts still need a separator to survive Marked's parser.
            const ordered = 'start' in meta && (meta.style || meta.delimiter === '()'
                ? looseParent || meta.start !== 1
                : meta.sourceMarkers ? !/^1[.)]$/.test(meta.sourceMarkers[0]) : meta.start !== 1);
            if (ordered || (state.name !== 'task-list' && empty))
                insertNewLine = true;
        }

        // A tight list can be split into plain and task lists by the parser.
        // Preserve a separator only if it was present or the shared list is loose.
        const previousList = previous && isAnyListState(previous) ? previous : undefined;
        const wouldMergeLists = previousList && wouldMergeAdjacentLists(previousList.meta, meta);
        if (previousList)
            insertNewLine = !!meta.blankLineBefore || (!!wouldMergeLists && (previousList.meta.loose || meta.loose));

        const needsListSeparator = this._fancyLists && wouldMergeLists
            && previousList?.name === state.name && 'delimiter' in meta;
        // Blank lines cannot preserve independent lists whose markers would merge
        // on reparse. See https://pandoc.org/MANUAL.html#ending-a-list.
        if (needsListSeparator) {
            this._insertLineBreak(result, indent);
            result.push(`${indent}<!-- -->\n`);
            insertNewLine = true;
        }

        if (insertNewLine)
            this._insertLineBreak(result, indent);

        this._listType.push(meta);
        result.push(this._serializeList(state, indent, listIndent));
        this._listType.pop();
    }

    private _serializeListItemBlock(
        state: IListItemState | ITaskListItemState,
        result: string[],
        indent: string,
        listIndent: string,
        firstItem: boolean,
    ) {
        const { loose } = this._listType[this._listType.length - 1];

        // helper variable to correct the first tight item in a nested list
        this._isLooseParentList = loose;
        if (loose)
            this._insertLineBreak(result, indent);

        // An item of a tight list keeps its direct children blank-line free
        // unless a pair of them genuinely needs a separator.
        result.push(this._serializeListItem(state, indent + listIndent, !loose, firstItem));
        this._isLooseParentList = true;
    }

    private _insertLineBreak(result: unknown[], indent: string) {
        if (!result.length)
            return;
        // Blank lines inside a list item should be empty, not carry the
        // item's indent as trailing whitespace. For blockquote-style indents
        // like `> ` we keep the `>` so the quote stays continuous — only
        // strip the trailing run of plain spaces.
        result.push(`${indent.replace(/ +$/, '')}\n`);
    }

    private _serializeFrontMatter(state: IFrontmatterState) {
        let startToken;
        let endToken;
        switch (state.meta.lang) {
            case 'yaml':
                startToken = '---\n';
                endToken = '---\n';
                break;

            case 'toml':
                startToken = '+++\n';
                endToken = '+++\n';
                break;

            case 'json':
                if (state.meta.style === ';') {
                    startToken = ';;;\n';
                    endToken = ';;;\n';
                }
                else {
                    startToken = '{\n';
                    endToken = '}\n';
                }
                break;
        }

        const result = [];
        result.push(startToken);
        const { text } = state;
        const lines = text.split('\n');

        for (const line of lines)
            result.push(`${line}\n`);

        result.push(endToken);

        return result.join('');
    }

    private _serializeTextParagraph(
        state: IParagraphState | IThematicBreakState,
        indent: string,
    ) {
        const { text } = state;
        const lines = text.split('\n');

        return `${lines.map(line => `${indent}${line}`).join('\n')}\n`;
    }

    private _serializeAtxHeading(state: IAtxHeadingState, indent: string) {
        return `${indent}${state.text}\n`;
    }

    private _serializeSetextHeading(state: ISetextHeadingState, indent: string) {
        const { text, meta } = state;
        const { underline } = meta;
        const lines = text.split('\n');

        return (
            `${lines.map(line => `${indent}${line}`).join('\n')
            }\n${indent}${underline}\n`
        );
    }

    private _serializeCodeBlock(state: ICodeBlockState, indent: string) {
        const result = [];
        const { text, meta } = state;
        const textList = text.split('\n');
        // `meta.lang` holds the full info string verbatim, so emit it as-is.
        const { type, lang } = meta;

        if (type === 'fenced') {
            const marker = meta.fenceChar === '~' || lang.includes('`') ? '~' : '`';
            const fence = marker.repeat(codeFenceLength(textList, marker, meta.fenceLength));
            result.push(`${indent}${lang ? `${fence}${lang}\n` : `${fence}\n`}`);
            textList.forEach((text) => {
                result.push(`${indent}${text}\n`);
            });
            result.push(`${indent}${fence}\n`);
        }
        else {
            textList.forEach((text) => {
                result.push(`${indent}    ${text}\n`);
            });
        }

        return result.join('');
    }

    private _serializeHtmlBlock(state: IHtmlBlockState, indent: string) {
        const result = [];
        const { text } = state;
        const lines = text.split('\n');

        for (const line of lines)
            result.push(`${indent}${line}\n`);

        return result.join('');
    }

    private _serializeMathBlock(state: IMathBlockState, indent: string) {
        const { mathStyle, fenceLength, fenceChar } = state.meta;
        if (mathStyle) {
            return this._serializeCodeBlock({
                name: 'code-block',
                meta: { type: 'fenced', lang: 'math', fenceLength, fenceChar },
                text: state.text,
            }, indent);
        }
        const body = state.text.split('\n').map(line => indent + line).join('\n');
        return `${indent}$$\n${body}\n${indent}$$\n`;
    }

    private _serializeDiagramBlock(state: IDiagramState, indent: string) {
        const { type, infoSuffix = '', fenceLength, fenceChar } = state.meta;
        return this._serializeCodeBlock({
            name: 'code-block',
            meta: { type: 'fenced', lang: type + infoSuffix, fenceLength, fenceChar },
            text: state.text,
        }, indent);
    }

    private _serializeBlockquote(state: IBlockQuoteState, indent: string) {
        const { children, meta } = state;

        if (meta?.style === 'fenced') {
            const inner = this._convertStatesToMarkdown(children, indent);
            return `${indent}>>>\n${inner}${indent}>>>\n`;
        }

        const newIndent = `${indent}> `;
        return this._convertStatesToMarkdown(children, newIndent);
    }

    private _serializeFootnote(state: IFootnoteBlockState, indent: string) {
        // Footnote definitions render as
        //   [^id]: first paragraph
        //
        //       continuation block indented by 4 spaces
        // i.e. the `[^id]: ` prefix sits on the first child's first line and
        // subsequent content (including blank lines between paragraphs) is
        // indented by four spaces past the surrounding `indent`.
        const { meta, children } = state;
        const innerIndent = `${indent}    `;
        const inner = this._convertStatesToMarkdown(children, innerIndent);
        const prefix = `${indent}[^${meta.identifier}]: `;
        // Strip the inner indent off the first non-empty line so the prefix
        // sits flush, leaving subsequent lines at the four-space indent.
        const stripped = inner.replace(innerIndent, '');
        return `${prefix}${stripped}`;
    }

    private _serializeTable(state: ITableState, indent: string) {
        const result: string[] = [];
        const row = state.children.length;
        const tableData = [];

        for (const rowState of state.children) {
            tableData.push(
                rowState.children.map(cell => escapeText(cell.text.replace(/^[ \t]+|(?<![ \t])[ \t]+$/g, ''))),
            );
        }

        const columnWidth = state.children[0].children.map(th => ({
            width: 5,
            align: th.meta.align,
        }));

        let i;
        let j;

        for (i = 0; i < row; i++) {
            const cells = Math.min(tableData[i].length, columnWidth.length);
            for (j = 0; j < cells; j++) {
                columnWidth[j].width = Math.max(
                    columnWidth[j].width,
                    stringWidth(tableData[i][j]) + 2,
                ); // add 2, because have two space around text
            }
        }

        tableData.forEach((r, i) => {
            const rs
                = `${indent
                }|${
                    r
                        .slice(0, columnWidth.length)
                        .map((cell, j) => {
                            // Pad by visual column width, not code-unit length,
                            // so combining marks and wide characters stay
                            // aligned (#1983). One leading space + cell + fill.
                            const fill = columnWidth[j].width - 1 - stringWidth(cell);

                            return ` ${cell}${' '.repeat(Math.max(fill, 0))}`;
                        })
                        .join('|')
                }|`;
            result.push(rs);
            if (i === 0) {
                const cutOff
                    = `${indent
                    }|${
                        columnWidth
                            .map(({ width, align }) => {
                                let raw = '-'.repeat(width - 2);
                                switch (align) {
                                    case 'left':
                                        raw = `:${raw} `;
                                        break;

                                    case 'center':
                                        raw = `:${raw}:`;
                                        break;

                                    case 'right':
                                        raw = ` ${raw}:`;
                                        break;
                                    default:
                                        raw = ` ${raw} `;
                                        break;
                                }

                                return raw;
                            })
                            .join('|')
                    }|`;
                result.push(cutOff);
            }
        });

        return `${result.join('\n')}\n`;
    }

    private _serializeList(
        state: IBulletListState | IOrderListState | ITaskListState,
        indent: string,
        listIndent: string,
    ) {
        const { children } = state;

        return this._convertStatesToMarkdown(children, indent, listIndent);
    }

    private _serializeListItem(
        state: IListItemState | ITaskListItemState,
        indent: string,
        tightListItem: boolean,
        firstItem: boolean,
    ) {
        const listInfo = this._listType[this._listType.length - 1];
        // `listInfo` is one of three list-meta shapes (bullet / order / task).
        // bullet & task carry `marker`; order carries `delimiter` + `start`.
        // We discriminate on presence of `marker` to pick the right fields.
        const marker = 'marker' in listInfo ? listInfo.marker : undefined;
        const isUnorderedList = !!marker;
        const { children, name } = state;
        let itemMarker;

        if (isUnorderedList) {
            itemMarker = marker ? `${marker} ` : '- ';
        }
        else if ('start' in listInfo) {
            const firstText = name === 'list-item' && children[0]?.name === 'paragraph' ? children[0].text : '';
            itemMarker = this._orderedItemMarker(listInfo, firstText, firstItem, listInfo.sourceMarkers ? state.meta?.orderMarker : undefined);
        }
        else {
            itemMarker = '- ';
        }

        const layout = this._listItemIndent(indent, itemMarker);
        indent = layout.indent;
        const { newIndent, container, contentColumn } = layout;

        // Extra indentation for a NESTED list, added on top of the parent
        // item's content column — `newIndent` above already advanced by the
        // marker width, i.e. the CommonMark-minimal nest (a child list must
        // sit at least past the parent marker to parse as nested). The nested
        // marker therefore lands at: itemMarker.length + (listIndentationCount - 1).
        //
        // So a numeric "N spaces" is an indentation LEVEL relative to the
        // content column, NOT an absolute column count: for a `- ` marker
        // (width 2), N=1 -> 2 cols (tightest), N=4 -> 5 cols. Only `dfm` pins a
        // hard 4-column nest regardless of marker width (4 - itemMarker.length).
        // This matches the legacy muyajs serializer byte-for-byte
        // (muyajs/lib/utils/exportMarkdown.js `normalizeListItem`).
        let listIndent = '';
        const { _listIndentation: listIndentation } = this;
        if (listIndentation === 'dfm')
            listIndent = ' '.repeat(Math.max(0, 4 - itemMarker.length));
        else if (listIndentation === 'number')
            listIndent = ' '.repeat(this._listIndentationCount - 1);

        if (name === 'task-list-item')
            itemMarker += state.meta.checked ? '[x] ' : '[ ] ';

        if (!children.length)
            return `${indent}${itemMarker}\n`;

        const content = this._convertStatesToMarkdown(children, newIndent, listIndent, tightListItem);
        // Joining an indented heading to the marker moves the continuation column.
        const first = children[0];
        if ((first.name === 'setext-heading' || first.name === 'atx-heading') && /^[ \t]/.test(first.text))
            return `${indent}${itemMarker.trimEnd()}\n${content}`;

        const firstContent = content.startsWith(newIndent)
            ? content.slice(newIndent.length)
            : removeIndent(content.slice(container.length), contentColumn, indentationWidth(container));
        return `${indent}${itemMarker}${firstContent}`;
    }

    // The next item's marker with the spaces after it; advances the list's count.
    private _orderedItemMarker(listInfo: Extract<TListMeta, { start: number }>, firstText: string, firstItem: boolean, preservedMarker?: string): string {
        const style = listInfo.style ?? 'decimal';
        // NOTE: GitHub and Bitbucket limit the list count to 99 but this is nowhere defined.
        //  We limit the number to 99 for Daring Fireball Markdown to prevent indentation issues.
        let n = listInfo.start++;
        if (style === 'decimal' && ((this._listIndentation === 'dfm' && n > 99) || n > 999999999))
            n = 1;
        const orderMarker = (preservedMarker && parseListMarker(preservedMarker, style))
            || { value: n, style, delimiter: listInfo.delimiter };

        return `${preservedMarker || formatListMarker(orderMarker, firstItem ? 'first' : 'continuation')}${' '.repeat(minSpacesAfterMarker(orderMarker, firstText))}`;
    }

    private _listItemIndent(indent: string, itemMarker: string) {
        const quoteEnd = indent.lastIndexOf('>');
        const container = quoteEnd < 0 ? '' : `${indent.slice(0, quoteEnd + 1)} `;
        const startColumn = indentationWidth(container);
        if (this._listIndentation === 'tab') {
            const prefix = indent.slice(container.length);
            // Marked restarts tab columns after each "> "; satisfy that origin too.
            const quotePadding = container && prefix ? Math.max(0, 2 - startColumn % 4) : 0;
            indent = container + (container
                ? indentWithTabs(indentationWidth(prefix, startColumn) + quotePadding, startColumn)
                : indentToTabStop(prefix));
        }
        const contentColumn = indentationWidth(indent.slice(container.length) + itemMarker, startColumn);
        const newIndent = this._listIndentation === 'tab'
            ? container + indentWithTabs(contentColumn, startColumn)
            : indent + ' '.repeat(itemMarker.length);
        return { indent, newIndent, container, contentColumn };
    }
}
