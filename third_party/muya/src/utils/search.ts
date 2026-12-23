import type { IMatch, ISearchOption } from '../search/types';

export interface IStringMatch {
    match: string;
    subMatches: (string | undefined)[];
    index: number;
}

const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter() : null;

// Check only the ends of matches. A paragraph can contain an entire image
// data URL and need no per-character table of grapheme boundaries.
function collectMatches(text: string, regexp: RegExp, expand: boolean): IStringMatch[] {
    const matches: IStringMatch[] = [];
    const segments = /[\u0300-\uFFFF]|\r\n/.test(text) ? segmenter?.segment(text) : null;
    for (const result of text.matchAll(regexp)) {
        const { index } = result;
        const end = index + result[0].length;
        const first = segments?.containing(index);
        const last = segments?.containing(end);

        // WebViews without Segmenter still need to keep UTF-16 pairs intact.
        const start = first?.index ?? (text.codePointAt(index - 1)! > 0xFFFF ? index - 1 : index);
        const stop = last
            ? (last.index < end ? last.index + last.segment.length : end)
            : (text.codePointAt(end - 1)! > 0xFFFF ? end + 1 : end);
        if ((start !== index || stop !== end) && (!expand || end === index))
            continue;

        // Regex matches can grow into the same character. Replace it once.
        const previous = matches[matches.length - 1];
        if (previous && start < previous.index + previous.match.length) {
            if (stop > previous.index + previous.match.length)
                previous.match = text.slice(previous.index, stop);
            continue;
        }

        matches.push({ index: start, match: text.slice(start, stop), subMatches: result.slice(1) });
    }

    return matches;
}

// User patterns get the Unicode flag so `.` and character classes match an
// emoji whole. Patterns that are only valid without it (e.g. `\-`) fall back to
// the plain flags.
function createSearchRegExp(source: string, flags: string, isRegexp: boolean): RegExp | null {
    const candidates = isRegexp ? [`${flags}u`, flags] : [flags];
    for (const candidate of candidates) {
        try {
            return new RegExp(source, candidate);
        }
        catch {
            // Not a valid pattern with these flags; try the next set.
        }
    }

    return null;
}

export function matchString(text: string, value: string, options: ISearchOption): IStringMatch[] {
    const { isCaseSensitive, isWholeWord, isRegexp = false } = options;
    const source = isRegexp ? value : value.replace(/[[\]\\^$.|?*+(){}/]/g, '\\$&');
    const pattern = isWholeWord ? '\\b' + source + '\\b' : source;
    const regexp = createSearchRegExp(pattern, isCaseSensitive ? 'g' : 'gi', isRegexp);

    return regexp ? collectMatches(text, regexp, isRegexp) : [];
}

// `$nn` is read as in VS Code's find widget: group nn when the pattern has one,
// otherwise group n followed by a literal digit. A replacer function, not a
// replacement string: the latter would read `$$` and `$&` inside the captured
// text as patterns instead of inserting them.
export function buildRegexValue(match: IMatch, value: string) {
    const groups = [match.match, ...match.subMatches];

    return value.replace(/(?<!\\)\$(0|[1-9]\d?)/g, (reference, digits: string) => {
        const index = Number(digits);
        if (index < groups.length)
            return groups[index] ?? '';

        const leading = Number(digits[0]);
        if (leading < groups.length)
            return (groups[leading] ?? '') + digits.slice(1);

        return reference;
    });
}
