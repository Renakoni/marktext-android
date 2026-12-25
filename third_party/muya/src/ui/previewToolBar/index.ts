import type { VNode } from 'snabbdom';
import type HTMLBlock from '../../block/commonMark/html';
import type MathBlock from '../../block/extra/math';
import type { Muya } from '../../index';
import { hide } from '@floating-ui/dom';
import { ScrollPage } from '../../block/scrollPage';
import { BLOCK_DOM_PROPERTY } from '../../config';
import { isMouseEvent, throttle } from '../../utils';
import { h, patch } from '../../utils/snabbdom';
import BaseFloat from '../baseFloat';
import ICONS from './config';

import './index.css';

const defaultOptions = {
    placement: 'right-start' as const,
    offsetOptions: {
        mainAxis: -95,
        crossAxis: 5,
        alignmentAxis: 0,
    },
    showArrow: false,
};

export class PreviewToolBar extends BaseFloat {
    static pluginName = 'previewTools';
    private _cancelHover?: () => void;
    private _hoverId = '';
    private _oldVNode: VNode | null = null;
    private _block: HTMLBlock | MathBlock | null = null;
    private _iconContainer: HTMLDivElement = document.createElement('div');

    constructor(muya: Muya, options = {}) {
        const name = 'mu-preview-tools';
        const opts = Object.assign({}, defaultOptions, options);
        super(muya, name, opts);
        this.options = opts;
        this.container?.appendChild(this._iconContainer);
        this.floatBox?.classList.add('mu-preview-tools-container');
        this.listen();
    }

    override listen() {
        const { eventCenter } = this.muya;
        super.listen();

        const handler = throttle((event: Event) => {
            if (!isMouseEvent(event))
                return;

            const { domNode } = this.muya;
            const container = document.elementsFromPoint(event.x, event.y).find((ele) => {
                const block = ele[BLOCK_DOM_PROPERTY] as HTMLBlock | MathBlock | undefined;
                return domNode.contains(ele) && (block?.blockName === 'html-block' || block?.blockName === 'math-block');
            });
            const block = container?.[BLOCK_DOM_PROPERTY] as HTMLBlock | MathBlock | undefined;
            if (!container || !block || block.active || domNode.dataset.textDragging
                || (block.blockName === 'html-block' && this.muya.options.disableHtml)) {
                if (this.status)
                    this.hide();
                return;
            }

            this._block = block;
            this.show(container);
            this.render();
        }, 300);

        this._hoverId = eventCenter.attachDOMEvent(document.body, 'mousemove', handler);
        this._cancelHover = handler.cancel;
    }

    protected override getPositionMiddleware() {
        return [...super.getPositionMiddleware(), hide()];
    }

    override hide() {
        this._cancelHover?.();
        this._block = null;
        super.hide();
    }

    override destroy() {
        this.muya.eventCenter.detachDOMEvent(this._hoverId);
        this.hide();
        super.destroy();
    }

    render() {
        const { _iconContainer: iconContainer, _oldVNode: oldVNode } = this;
        const children = ICONS.map((i) => {
            const iconWrapperSelector = 'div.icon-wrapper';
            const icon = h(
                'i.icon',
                h(
                    'i.icon-inner',
                    {
                        style: {
                            'background': `url(${i.icon}) no-repeat`,
                            'background-size': '100%',
                        },
                    },
                    '',
                ),
            );
            const iconWrapper = h(iconWrapperSelector, icon);

            const itemSelector = `li.item.${i.type}`;

            return h(
                itemSelector,
                {
                    attrs: {
                        title: `${i.tooltip}`,
                    },
                    on: {
                        click: (event) => {
                            this.selectItem(event, i);
                        },
                    },
                },
                [iconWrapper],
            );
        });

        const vnode = h('ul', children);

        if (oldVNode)
            patch(oldVNode, vnode);
        else
            patch(iconContainer, vnode);

        this._oldVNode = vnode;
    }

    selectItem(event: Event, i: typeof ICONS[number]) {
        event.preventDefault();
        const { _block: block } = this;
        // The preview may have been removed or re-rendered since hover.
        if (!block?.parent || block.active || !block.domNode?.isConnected
            || !this.muya.domNode.contains(block.domNode) || block.domNode[BLOCK_DOM_PROPERTY] !== block) {
            this.hide();
            return;
        }
        let cursorBlock = null;
        switch (i.type) {
            case 'edit': {
                cursorBlock = block.firstContentInDescendant();
                break;
            }

            case 'delete': {
                const state = {
                    name: 'paragraph',
                    text: '',
                };

                const newBlock = ScrollPage.loadBlock('paragraph').create(
                    this.muya,
                    state,
                );
                block.replaceWith(newBlock);
                cursorBlock = newBlock.firstContentInDescendant();
                break;
            }
        }

        if (cursorBlock)
            cursorBlock.setCursor(0, 0);

        this.hide();
    }
}
