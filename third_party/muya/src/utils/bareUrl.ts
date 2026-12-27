// Keep Chinese sentence punctuation and adjacent parenthesized addresses
// outside bare web links in both Muya and Marked. Explicit destinations and
// <autolinks> delimit themselves and must keep their full spelling.
export const bareWebPrefix = /^(?:https?:\/\/|www\.)/i;
export const cjkUrlBoundary = '（【《「『“‘，。！？；：、';

export function bareUrlSource(src: string): string {
    if (!bareWebPrefix.test(src))
        return src;
    const end = src.search(/[\s<，。！？；：、）】》」』”’]|\)\((?=https?:\/\/|www\.)/i);
    return end < 0 ? src : src.slice(0, end);
}
