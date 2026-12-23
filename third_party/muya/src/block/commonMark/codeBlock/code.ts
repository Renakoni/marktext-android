import type I18n from '../../../i18n';
import type { Muya } from '../../../muya';
import type { CodeContentState, TState } from '../../../state/types';
import type { Nullable } from '../../../types';
import type CodeBlock from './index';
import copyIcon from '../../../assets/icons/copy/2.png';
import { CopyType } from '../../../clipboard/types';
import { LINE_NUMBERS_ROWS_CLASS, lineNumbersWrapperHTML } from '../../../utils/codeBlockLineNumbers';
import { beginCopyFeedback } from '../../../utils/copyFeedback';
import logger from '../../../utils/logger';
import { h, toHTML } from '../../../utils/snabbdom';
import Parent from '../../base/parent';
import { ScrollPage } from '../../scrollPage';

const debug = logger('code:');

function renderCopyButton(i18n: I18n) {
    const selector = 'button.mu-code-copy';
    const iconVnode = h(
        'i.icon',
        h(
            'i.icon-inner',
            {
                style: {
                    'background': `url(${copyIcon}) no-repeat`,
                    'background-size': '100%',
                },
            },
            '',
        ),
    );

    return h(
        selector,
        {
            attrs: {
                'type': 'button',
                'aria-label': i18n.t('Copy content'),
                'title': i18n.t('Copy content'),
                'contenteditable': 'false',
            },
        },
        iconVnode,
    );
}

class Code extends Parent {
    public override parent: Nullable<CodeBlock> = null;
    // Cached reference to the gutter wrapper so CodeBlockContent.update() does
    // not pay a querySelector on every keystroke.
    public lineNumbersWrapper: HTMLElement | null = null;
    public copyButton: HTMLButtonElement | null = null;

    static override blockName = 'code';

    static create(muya: Muya, state: CodeContentState) {
        const code = new Code(muya, state.name === 'code-block');

        code.append(ScrollPage.loadBlock('codeblock.content').create(muya, state));
        if (code.copyButton)
            code.copyButton.hidden = !state.text;

        return code;
    }

    override get path() {
        const { path: pPath } = this.parent!;

        return [...pPath];
    }

    constructor(muya: Muya, isCodeBlock = false) {
        super(muya);
        this.tagName = 'code';
        this.classList = ['mu-code'];
        this.attributes = { spellcheck: 'false' };
        this.createDomNode();
        // Math, diagrams and front matter also use Code for their source.
        if (isCodeBlock) {
            this._createCopyNode();
            this._listen();
        }
    }

    override getState(): TState {
        debug.warn('You can never call `getState` in code');
        return {} as TState;
    }

    // Create the copy button at the top-right; when codeBlockLineNumbers is on
    // AND this Code is hosted inside a real code-block (not frontmatter / math /
    // diagram / html), also create an empty line-numbers wrapper and cache
    // its element so CodeBlockContent.update() can sync rows without a
    // querySelector per keystroke.
    private _createCopyNode() {
        const { i18n, options } = this.muya;
        const withLineNumbers = options.codeBlockLineNumbers;
        let html = toHTML(renderCopyButton(i18n));
        if (withLineNumbers)
            html += lineNumbersWrapperHTML();
        this.domNode!.innerHTML = html;
        this.copyButton = this.domNode!.querySelector<HTMLButtonElement>('.mu-code-copy');
        this.lineNumbersWrapper = withLineNumbers
            ? this.domNode!.querySelector<HTMLElement>(`.${LINE_NUMBERS_ROWS_CLASS}`)
            : null;
    }

    private _listen() {
        const { editor } = this.muya;

        const button = this.copyButton;
        if (!button)
            return;

        // Copy code content to clipboard.
        const clickHandler = (event: Event) => {
            event.preventDefault();
            event.stopPropagation();

            const codeContent = this.firstContentInDescendant();

            if (codeContent == null) {
                debug.error('Has no code content');
                return;
            }

            if (!codeContent.text)
                return;
            const writer = this.muya.options.clipboardWriteText;
            if (!writer) {
                editor.clipboard.copy(CopyType.COPY_CODE_CONTENT, codeContent.text);
                return;
            }
            const { i18n } = this.muya;
            const onCopied = beginCopyFeedback(button, i18n.t('Copy content'), i18n);
            void writer(codeContent.text).then(onCopied, () => onCopied(false));
        };

        button.addEventListener('click', clickHandler);
        button.addEventListener('mousedown', event => event.preventDefault());
        button.addEventListener('keydown', (event) => {
            if (event.key === 'Enter' || event.key === ' ')
                event.stopPropagation();
        });
    }
}

export default Code;
