import type { VNode } from 'snabbdom';
import type Format from '../../block/base/format';
import type { IRenderCursor } from '../../selection/types';
import type { H, HTMLTagToken, ImageToken, ISyntaxRenderOptions, Token } from '../types';
import type Renderer from './index';
import { BLOCK_TYPE6, CLASS_NAMES } from '../../config';
import { snakeToCamel } from '../../utils';
import sanitize, { isValidAttribute } from '../../utils/dompurify';

function renderHtmlTagChildren(
    renderer: Renderer,
    h: H,
    cursor: IRenderCursor,
    block: Format,
    token: HTMLTagToken,
): VNode[] | '' {
    const { tag, children } = token;

    return Array.isArray(children) && children.length && tag !== 'ruby' // important
        ? children.reduce((acc: VNode[], to: Token) => {
                // The original passed a `className` field here too, but
                // receivers read `outerClass` — so the field was
                // silently dropped under the previous `as any` cast.
                // Preserve that runtime behavior: don't propagate it.
                const chunk = renderer.dispatch(snakeToCamel(to.type), {
                    h,
                    cursor,
                    block,
                    token: to,
                });

                return Array.isArray(chunk) ? [...acc, ...chunk] : [...acc, chunk];
            }, [])
        : '';
}

function buildRawHtmlTag(
    token: HTMLTagToken,
    tagClassName: string,
    openContent: (string | VNode)[],
    closeContent: (string | VNode)[] | '',
    anchor: VNode[] | '',
    h: H,
): VNode[] {
    const { tag, attrs } = token;
    const { start, end } = token.range;

    // if  tag is a block level element, use a inline element `span` to instead.
    // Because we can not nest a block level element in span element(line is span element)
    // we also recommand user not use block level element in paragraph. use block element in html block.
    // Use code !sanitize(`<${tag}>`) to filter some malicious tags. for example: <embed>.
    const selector
        = BLOCK_TYPE6.includes(tag) || !sanitize(`<${tag}>`) ? 'span' : tag;
    // Snabbdom parses dots, slashes and hashes in selectors. Keep raw ids
    // and class names in the escaped attribute path instead.
    const data = {
        attrs: { class: `${CLASS_NAMES.MU_INLINE_RULE} ${CLASS_NAMES.MU_RAW_HTML}` } as Record<string, string>,
        dataset: {
            start: String(start),
            end: String(end),
            raw: token.raw,
        },
    };

    // Disable spell checking for these tags
    if (tag === 'code' || tag === 'kbd')
        Object.assign(data.attrs, { spellcheck: 'false' });

    if (attrs.class)
        data.attrs.class += ` ${attrs.class}`;

    for (const [attr, value] of Object.entries(attrs)) {
        if (attr !== 'class' && value && isValidAttribute(tag, attr, value))
            data.attrs[attr] = value;
    }

    return [
        h(
            `span.${tagClassName}.${CLASS_NAMES.MU_OUTPUT_REMOVE}`,
            {
                attrs: {
                    spellcheck: 'false',
                },
            },
            openContent,
        ),
        h(selector, data, anchor),
        h(
            `span.${tagClassName}.${CLASS_NAMES.MU_OUTPUT_REMOVE}`,
            {
                attrs: {
                    spellcheck: 'false',
                },
            },
            closeContent,
        ),
    ];
}

export default function htmlTag(
    this: Renderer,
    {
        h,
        cursor,
        block,
        token,
        outerClass,
    }: ISyntaxRenderOptions & { token: HTMLTagToken },
) {
    const { tag, openTag, closeTag, children } = token;

    const isBreak = tag.toLowerCase() === 'br';
    const className = children?.length || isBreak
        ? this.getClassName(outerClass, block, token, cursor)
        : CLASS_NAMES.MU_GRAY;
    const tagClassName
        = className === CLASS_NAMES.MU_HIDE ? className : CLASS_NAMES.MU_HTML_TAG;
    const { start, end } = token.range;
    const openContent = this.highlight(
        h,
        block,
        start,
        start + openTag.length,
        token,
    );
    const closeContent = closeTag
        ? this.highlight(h, block, end - closeTag.length, end, token)
        : '';

    const anchor = renderHtmlTagChildren(this, h, cursor, block, token);

    if (isBreak) {
        // The line break stays visible when the editable marker is hidden.
        const marker = h(
            `span.${tagClassName}.${CLASS_NAMES.MU_OUTPUT_REMOVE}`,
            { attrs: { spellcheck: 'false' } },
            openContent,
        );
        return [h(`span.${CLASS_NAMES.MU_HTML_TAG}`, [marker, h('br')])];
    }

    switch (tag) {
    // Handle html img.
        case 'img': {
            // `<img>` html_tag tokens and markdown image tokens overlap on the
            // fields `image()` actually reads (`raw`, `range`, `attrs.src/alt/
            // title/width/height/'data-align'`), but their static shapes
            // diverge — HTMLTagToken.attrs is `Record<string, string | null>`,
            // ImageToken.attrs is the strict `{ src; title; alt }`. Routing
            // html `<img>` through `image()` is a deliberate runtime contract;
            // express the structural pun in one place.
            // eslint-disable-next-line no-restricted-syntax
            return this.image({ h, cursor, block, token: token as unknown as ImageToken, outerClass });
        }

        default:
            // handle void html tag
            if (!closeTag) {
                return [h(`span.${CLASS_NAMES.MU_HTML_TAG}`, openContent)];
            }
            else if (tag === 'ruby') {
                return this.htmlRuby({
                    h,
                    cursor,
                    block,
                    token,
                    outerClass,
                });
            }
            else {
                return buildRawHtmlTag(
                    token,
                    tagClassName,
                    openContent,
                    closeContent,
                    anchor,
                    h,
                );
            }
    }
}
