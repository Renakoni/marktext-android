/// <reference types="vite/client" />
import components from 'prismjs/components.js';
import getLoader from 'prismjs/dependencies';
import { languageId } from './languageIds';

export interface ILangLoadStatus {
    lang: string;
    status: 'noexist' | 'cached' | 'loaded';
}
/**
 * The set of all languages which have been loaded using the below function.
 *
 * @type {Set<string>}
 */
export const loadedLanguages = new Set([
    'markup',
    'css',
    'clike',
    'javascript',
]);

const { languages } = components;
// Two glob shapes on purpose: the importer path differs between Muya's own
// vitest/build context (three levels up to third_party/muya/node_modules) and
// the Android app build, where this file compiles from the installed
// @muyajs/core copy and prismjs resolves five levels up beside it in the
// pnpm store. Each shape matches nothing in the other context, so keep them
// as separate globs (one array poisons resolution for both) and merge.
const languageModules = {
    ...import.meta.glob([
        '../../../../../prismjs/components/prism-*.js',
        '!../../../../../prismjs/components/prism-*.min.js',
    ]),
    ...import.meta.glob([
        '../../../node_modules/prismjs/components/prism-*.js',
        '!../../../node_modules/prismjs/components/prism-*.min.js',
    ]),
} as Record<string, () => Promise<unknown>>;

function getLanguageModule(lang: string) {
    const modulePath = `../../../node_modules/prismjs/components/prism-${lang}.js`;
    return languageModules[modulePath]
        ?? Object.entries(languageModules).find(([path]) => path.endsWith(`/prism-${lang}.js`))?.[1];
}

export function transformAliasToOrigin(langs: string[]) {
    return langs.map(lang => languageId(lang) ?? lang);
}

// Minimal Prism surface this module needs — full Prism typings live in
// prismjs's external @types package, but we only read `languages` here.
interface IPrismLike {
    languages: Record<string, unknown>;
}

function initLoadLanguage(Prism: IPrismLike) {
    return async function loadLanguages(langs?: string[] | string) {
    // If no argument is passed, load all components
        if (!langs)
            langs = Object.keys(languages).filter(lang => lang !== 'meta');

        if (langs && !langs.length) {
            return Promise.reject(
                new Error(
                    'The first parameter should be a list of load languages or single language.',
                ),
            );
        }

        if (!Array.isArray(langs))
            langs = [langs];

        const statuses: ILangLoadStatus[] = [];
        // The user might have loaded languages via some other way or used `prism.js` which already includes some
        // We don't need to validate the ids because `getLoader` will ignore invalid ones
        const loaded = [...loadedLanguages, ...Object.keys(Prism.languages)];
        const loadComponent = async (lang: string): Promise<void> => {
            if (loadedLanguages.has(lang)) {
                statuses.push({ lang, status: 'cached' });
                return;
            }

            delete Prism.languages[lang];
            const loadLanguageModule = getLanguageModule(lang);
            if (!loadLanguageModule) {
                throw new Error(`Prism language module not found: ${lang}`);
            }

            await loadLanguageModule();
            loadedLanguages.add(lang);
            statuses.push({ lang, status: 'loaded' });
        };

        const known = new Set<string>();
        for (const lang of langs) {
            const id = languageId(lang);
            if (id)
                known.add(id);
            else
                statuses.push({ lang, status: 'noexist' });
        }
        if (known.size === 0)
            return statuses;

        await getLoader(components, [...known], loaded).load(loadComponent, {
            series: (before: Promise<void>, after: () => Promise<void>) =>
                before.then(after),
            parallel: (values: Promise<void>[]) => Promise.all(values),
        });

        return statuses;
    };
}

export default initLoadLanguage;
