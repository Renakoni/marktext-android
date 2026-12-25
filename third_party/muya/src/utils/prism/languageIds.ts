import { languages } from 'prismjs/components.js';

if (languages.cpp) {
    const existing = languages.cpp.alias;
    // components.languages survives test/HMR module reloads, so aliases must
    // not be appended again each time this module is evaluated.
    const alias = Array.isArray(existing) ? [...existing] : existing ? [existing] : [];
    for (const name of ['c++', 'h++']) {
        if (!alias.includes(name))
            alias.push(name);
    }
    languages.cpp.alias = alias;
}

// Build once for both the interactive loader and the synchronous exporter.
const ids = new Map<string, string>();
for (const name of Object.keys(languages)) {
    if (name === 'meta')
        continue;
    ids.set(name, name);
    const alias = languages[name].alias;
    if (alias) {
        for (const id of Array.isArray(alias) ? alias : [alias]) {
            if (!ids.has(id))
                ids.set(id, name);
        }
    }
}

export function languageId(label: string) {
    return ids.get(label.toLowerCase());
}
