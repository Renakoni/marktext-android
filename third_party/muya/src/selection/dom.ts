// utils used in selection/index.js
import type Content from '../block/base/content';
import type { IAnchorFocusInfo } from './types';
import { CLASS_NAMES } from '../config';
import { isElement, lineBounds } from '../utils';
import { getBlock } from '../utils/dom';

export function isContentDOM(element: HTMLElement) {
    return (
        element
        && element.tagName === 'SPAN'
        && element.classList.contains('mu-content')
    );
}

export function findContentDOM(node: Node | null | undefined) {
    if (!node)
        return null;

    do {
        if (node instanceof HTMLElement && isContentDOM(node))
            return node;

        node = node.parentNode;
    } while (node);

    return null;
}

export function resolveEndpoint(node: Node, offset: number): IAnchorFocusInfo | null {
    const contentDOM = findContentDOM(node);
    if (!contentDOM)
        return null;

    const block = getBlock(contentDOM);
    if (!block?.isContent() || !block.outMostBlock)
        return null;

    return {
        offset: getSelectionOffset(node, offset, contentDOM),
        block,
        path: block.path,
    };
}

function caretAt(doc: Document, x: number, y: number): IAnchorFocusInfo | null {
    const position = doc.caretPositionFromPoint?.(x, y);
    if (position)
        return resolveEndpoint(position.offsetNode, position.offset);

    const range = doc.caretRangeFromPoint?.(x, y);

    return range ? resolveEndpoint(range.startContainer, range.startOffset) : null;
}

export function lineAtPoint(
    doc: Document,
    x: number,
    y: number,
): { block: Content; start: number; end: number } | null {
    const clicked = caretAt(doc, x, y);
    if (!clicked)
        return null;

    const { block, offset } = clicked;
    const [start, end] = lineBounds(block.text, offset);

    return { block, start, end };
}

/**
 * Nearest offset on `block`'s first (`top`) or last (`bottom`) visual line at
 * viewport x `x`; `null` when no caret can be placed there.
 */
export function offsetInBlockAtPoint(
    doc: Document,
    block: Content,
    x: number,
    edge: 'top' | 'bottom',
): number | null {
    const dom = block.domNode;
    if (!dom?.isConnected)
        return null;

    const rect = dom.getBoundingClientRect();
    if (rect.height === 0)
        return null;

    // One pixel inside the first/last line box keeps the probe on that line
    // without depending on a numeric line-height (`normal` has none).
    const y = edge === 'top' ? rect.top + 1 : rect.bottom - 1;
    const resolved = caretAt(doc, x, y);
    if (!resolved || resolved.block !== block)
        return null;

    return Math.min(Math.max(resolved.offset, 0), block.text.length);
}

export function compareParagraphsOrder(paragraph1: HTMLElement, paragraph2: HTMLElement) {
    return (
        paragraph1.compareDocumentPosition(paragraph2)
        & Node.DOCUMENT_POSITION_FOLLOWING
    );
}

export function getTextContent(node: Node, blackList: string[] = []): string {
    if (node.nodeType === Node.TEXT_NODE || blackList.length === 0)
        return node.textContent!;

    if (
        isElement(node)
        && blackList.some(
            className => node.classList && node.classList.contains(className),
        )
    ) {
        return '';
    }

    // A browser can anchor the caret inside the image container, immediately
    // after the img. It occupies the full source range even without text nodes.
    if (node.nodeName === 'IMG' && node.parentElement?.classList.contains(CLASS_NAMES.MU_IMAGE_CONTAINER))
        return node.parentElement.parentElement?.getAttribute('data-raw') ?? '';

    if (isElement(node) && node.classList.contains(CLASS_NAMES.MU_INLINE_IMAGE)) {
        const container = node.querySelector(`.${CLASS_NAMES.MU_IMAGE_CONTAINER}`);
        if (!container?.querySelector('img'))
            return node.getAttribute('data-raw') ?? '';
        return getTextContent(container, blackList);
    }

    let text = '';
    for (const child of node.childNodes)
        text += getTextContent(child, blackList);

    return text;
}

export function trailingBlankLine(paragraph: HTMLElement) {
    const last = paragraph.lastElementChild;
    if (!last?.classList.contains(CLASS_NAMES.MU_LINE_END) || last.textContent !== '\n')
        return null;
    if (last.classList.contains(CLASS_NAMES.MU_SOFT_LINE_BREAK)
        && paragraph.closest(`.${CLASS_NAMES.MU_SOFT_BREAK_AS_SPACE}`))
        return null;
    return last;
}

const renderedContent = [CLASS_NAMES.MU_MATH_RENDER, CLASS_NAMES.MU_RUBY_RENDER];

export function getSelectionOffset(node: Node, offset: number, paragraph: HTMLElement): number {
    // Chromium can place the caret on either side of the newline in the
    // final blank row. During composition the span may hold real text.
    const last = trailingBlankLine(paragraph);
    if (last?.contains(node))
        return getOffsetOfParagraph(last, paragraph) + 1;

    let position = getOffsetOfParagraph(node, paragraph);
    if (node.nodeType !== Node.ELEMENT_NODE)
        return position + offset;

    // After native deletion the caret can be between children of an element.
    const children = node.childNodes;
    const end = Math.min(offset, children.length);
    for (let i = 0; i < end; i++)
        position += getTextContent(children[i], renderedContent).length;
    return position;
}

export function getOffsetOfParagraph(node: Node, paragraph: HTMLElement): number {
    let offset = 0;
    let preSibling: Node | null = node;

    if (node === paragraph)
        return offset;

    do {
        preSibling = preSibling.previousSibling;
        if (preSibling)
            offset += getTextContent(preSibling, renderedContent).length;
    } while (preSibling);

    return node === paragraph || node.parentNode === paragraph
        ? offset
        : offset + getOffsetOfParagraph(node.parentNode!, paragraph);
}

export function getNodeAndOffset(
    node: Node,
    offset: number,
): { node: Node; offset: number } {
    if (node.nodeType === Node.TEXT_NODE) {
        return {
            node,
            offset,
        };
    }

    const childNodes = node.childNodes;
    const len = childNodes.length;
    let i;
    let count = 0;

    for (i = 0; i < len; i++) {
        const child = childNodes[i];
        const textContent = getTextContent(child, renderedContent);
        const textLength = textContent.length;

        // Fix #1460 - put the cursor at the next text node or element if it can be put at the last of /^\n$/ or the next text node/element.
        if (
            /^\n$/.test(textContent) && i !== len - 1
                ? count + textLength > offset
                : count + textLength >= offset
        ) {
            if (
                isElement(child)
                && child.classList
                && child.classList.contains(`${CLASS_NAMES.MU_INLINE_IMAGE}`)
            ) {
                const imageContainer = child.querySelector(
                    `.${CLASS_NAMES.MU_IMAGE_CONTAINER}`,
                )!;
                const hasImg = imageContainer.querySelector('img');

                if (!hasImg) {
                    return {
                        node: child,
                        offset: 0,
                    };
                }

                if (count + textLength === offset) {
                    if (child.nextElementSibling) {
                        return {
                            node: child.nextElementSibling,
                            offset: 0,
                        };
                    }
                    else {
                        return {
                            node: imageContainer,
                            offset: 1,
                        };
                    }
                }
                else if (count === offset && count === 0) {
                    return {
                        node: imageContainer,
                        offset: 0,
                    };
                }
                else {
                    return {
                        node: child,
                        offset: 0,
                    };
                }
            }
            else {
                return getNodeAndOffset(child, offset - count);
            }
        }
        else {
            count += textLength;
        }
    }

    return { node, offset };
}

export function getLegalOffset(node: Node, offset: number): number {
    if (!node || typeof offset !== 'number' || !Number.isFinite(offset) || offset < 0)
        return 0;

    const max = node.nodeType === Node.TEXT_NODE
        ? (node as Text).length
        : node.childNodes.length;

    return Math.min(offset, max);
}
