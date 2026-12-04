import type { SubtitleModel, Token } from '@project/common';
import { TokenStatus } from '@project/common/settings';

/**
 * An external playback plan: lines chosen outside asbplayer (e.g. a video's N+1 lines as analysed
 * by a comprehension service) that rule-based playback features follow instead of counting word statuses.
 */
export interface ExternalPlanLine {
    readonly startMs: number;
    readonly text: string;
    /** The one new word, as written in the line. */
    readonly word: string;
}

/** Where the plan's word sits in a matched subtitle's text: [start, end) character offsets. */
export interface ExternalTarget {
    readonly start: number;
    readonly end: number;
}

/** Plan lines and subtitles can come from different sources (OCR vs captions), so times are only a guide. */
export const externalPlanMatchWindowMs = 15000;
/** Minimum character-bigram similarity for a subtitle that is not an exact text match. */
export const externalPlanMinimumSimilarity = 0.5;

const normalize = (text: string) =>
    text
        .normalize('NFKC')
        .replace(/[\s\p{P}\p{S}]/gu, '')
        .toLowerCase();

const bigrams = (text: string): Map<string, number> => {
    const chars = Array.from(text);
    const grams = new Map<string, number>();
    if (chars.length === 1) grams.set(chars[0], 1);
    for (let i = 0; i < chars.length - 1; i++) {
        const gram = chars[i] + chars[i + 1];
        grams.set(gram, (grams.get(gram) ?? 0) + 1);
    }
    return grams;
};

/** Dice coefficient over character bigrams of normalized text: 1 is identical, 0 shares nothing. */
export const textSimilarity = (left: string, right: string): number => {
    const a = bigrams(normalize(left));
    const b = bigrams(normalize(right));
    let total = 0;
    let shared = 0;
    for (const count of a.values()) total += count;
    for (const [gram, count] of b) {
        total += count;
        shared += Math.min(count, a.get(gram) ?? 0);
    }
    return total === 0 ? 0 : (2 * shared) / total;
};

/**
 * Matches each plan line to one subtitle: the closest-in-time subtitle within the window whose text contains
 * the word and is either the same text (ignoring spaces and punctuation) or similar enough. Exact text beats
 * similarity, and similarity beats time. Lines that match nothing are dropped; a subtitle keeps its first target.
 */
export function matchExternalPlan<T extends SubtitleModel & { readonly index: number }>(
    subtitles: readonly T[],
    lines: readonly ExternalPlanLine[],
    windowMs = externalPlanMatchWindowMs
): Map<number, ExternalTarget> {
    const targets = new Map<number, ExternalTarget>();
    for (const line of lines) {
        const lineText = normalize(line.text);
        let best: { subtitle: T; exact: boolean; similarity: number; distance: number } | undefined;
        for (const subtitle of subtitles) {
            const distance = Math.abs(subtitle.start - line.startMs);
            if (distance > windowMs || !line.word || !subtitle.text.includes(line.word)) continue;
            const exact = normalize(subtitle.text) === lineText;
            const similarity = exact ? 1 : textSimilarity(subtitle.text, line.text);
            if (!exact && similarity < externalPlanMinimumSimilarity) continue;
            const better =
                best === undefined ||
                (exact && !best.exact) ||
                (exact === best.exact &&
                    (similarity > best.similarity || (similarity === best.similarity && distance < best.distance)));
            if (better) best = { subtitle, exact, similarity, distance };
        }
        if (best === undefined || targets.has(best.subtitle.index)) continue;
        const start = best.subtitle.text.indexOf(line.word);
        targets.set(best.subtitle.index, { start, end: start + line.word.length });
    }
    return targets;
}

/**
 * The token that stands for a subtitle's external target. When the subtitle has been tokenized, the word
 * token overlapping the target is used as-is, so its position matches a rendered token (selection on pause
 * finds tokens by their start). Before tokenization, or when no token overlaps, a stand-in token is made.
 */
export function externalTargetToken(tokens: readonly Token[], target: ExternalTarget | undefined): Token | undefined {
    if (target === undefined) return undefined;
    const overlapping = tokens.find((token) => token.pos[0] < target.end && token.pos[1] > target.start);
    return (
        overlapping ?? {
            pos: [target.start, target.end],
            states: [],
            status: TokenStatus.UNCOLLECTED,
            readings: [],
        }
    );
}
