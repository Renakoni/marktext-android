import { loadedLanguages, transformAliasToOrigin } from './index';

export function getLoadedGrammar(language: string) {
    const resolved = language && transformAliasToOrigin([language])[0];
    return loadedLanguages.has(resolved) ? resolved : '';
}
