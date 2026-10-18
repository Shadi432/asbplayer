// Fill the Word field from a mouse selection in the subtitles when a mine shortcut fires.
// Everything for this feature lives here so call sites stay one-liners.

import type { Message } from '@project/common';

// Subtitle containers: the on-video overlay (extension), the subtitle list (side panel and
// website player) and the website player's on-video subtitles.
export const SUBTITLE_SELECTION_CONTAINER_SELECTOR = [
    '.asbplayer-subtitles-container-bottom',
    '.asbplayer-subtitles-container-top',
    '.asbplayer-subtitles',
    '.asbplayer-fullscreen-subtitles',
    '.asb-subtitles',
].join(', ');

// Sent from the side panel to the video page so that extension shortcuts, which the video
// page handles, can see a selection made in the side panel's subtitle list.
export const SUBTITLE_SELECTION_CHANGED_COMMAND = 'subtitle-selection-changed';

export interface SubtitleSelectionChangedMessage extends Message {
    readonly command: typeof SUBTITLE_SELECTION_CHANGED_COMMAND;
    readonly text: string;
}

export const SELECTION_NOT_IN_SENTENCE_LOC_KEY = 'info.subtitleSelectionNotInSentence';
export const SELECTION_NOT_IN_SENTENCE_TEXT = "Selection isn't in the mined subtitle; Word left blank.";

export type SubtitleSelection =
    | { readonly status: 'none' }
    | { readonly status: 'matched'; readonly word: string }
    | { readonly status: 'mismatched' };

const cjk = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3000-\u303f\uff00-\uffef]/u;
const lineBreak = /[^\S\r\n]*(?:\r\n|\r|\n)\s*/g;

/**
 * Selected text to a single-line chunk. A line break between two CJK characters is
 * removed, any other becomes a space; whitespace runs collapse. Nothing else changes.
 */
export const normaliseSelectionText = (raw: string): string =>
    raw
        .replace(lineBreak, (match: string, offset: number, whole: string) => {
            const before = whole.charAt(offset - 1);
            const after = whole.charAt(offset + match.length);
            return before && after && cjk.test(before) && cjk.test(after) ? '' : ' ';
        })
        .replace(/\s+/g, ' ')
        .trim();

const insideSubtitleContainer = (node: Node | null): boolean => {
    if (node === null) {
        return false;
    }

    const element = node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
    return element?.closest(SUBTITLE_SELECTION_CONTAINER_SELECTOR) != null;
};

// Chrome exposes the selection inside a shadow root only through ShadowRoot.getSelection();
// document.getSelection() reports the shadow host instead.
const selectionIn = (root: Document | ShadowRoot): Selection | null => {
    const getSelection = (root as { getSelection?: () => Selection | null }).getSelection;
    return typeof getSelection === 'function' ? getSelection.call(root) : null;
};

/**
 * The normalised text of a selection that lies wholly inside a subtitle container, or
 * undefined. A subtitle selection is cleared once read so the next mine can't reuse it;
 * any other selection is left alone. Call before any UI opens or focus moves.
 */
export const captureSubtitleSelection = (roots: (Document | ShadowRoot)[] = [document]): string | undefined => {
    for (const root of roots) {
        const selection = selectionIn(root);

        if (
            selection === null ||
            selection.isCollapsed ||
            selection.rangeCount === 0 ||
            !insideSubtitleContainer(selection.anchorNode) ||
            !insideSubtitleContainer(selection.focusNode)
        ) {
            continue;
        }

        const text = normaliseSelectionText(selection.toString());
        selection.removeAllRanges();
        return text || undefined;
    }

    return undefined;
};

/** A drag selection is contiguous text from one line, so it must appear verbatim in the sentence. */
export const matchSelectionToSentence = (chunk: string | undefined, sentence: string): SubtitleSelection => {
    if (!chunk) {
        return { status: 'none' };
    }

    return normaliseSelectionText(sentence).includes(chunk)
        ? { status: 'matched', word: chunk }
        : { status: 'mismatched' };
};

/** Read, clear and check the subtitle selection against the sentence being mined. */
export const readSubtitleSelection = (sentence: string, roots?: (Document | ShadowRoot)[]): SubtitleSelection =>
    matchSelectionToSentence(captureSubtitleSelection(roots), sentence);

/** The roots to read from for an element: its shadow root first (if any), then the document. */
export const selectionRootsFor = (element: Element | undefined): (Document | ShadowRoot)[] => {
    const root = element?.getRootNode();
    return root instanceof ShadowRoot ? [root, document] : [document];
};

/** This document, then the parent's when embedded same-origin (the website's subtitle list). */
export const selectionRootsForWindow = (): Document[] => {
    const roots = [document];

    try {
        if (window.parent !== window && window.parent.document) {
            roots.push(window.parent.document);
        }
    } catch {
        // Cross-origin parent: only this document can be read.
    }

    return roots;
};

/**
 * Report subtitle selections in this document as they change, for the side panel. Calls
 * onChange with the normalised text, or '' when the selection leaves the subtitles. Only
 * reports changes. Returns an unsubscribe function.
 */
export const watchSubtitleSelection = (onChange: (text: string) => void): (() => void) => {
    let last = '';
    const listener = () => {
        const selection = document.getSelection();
        const text =
            selection !== null &&
            !selection.isCollapsed &&
            insideSubtitleContainer(selection.anchorNode) &&
            insideSubtitleContainer(selection.focusNode)
                ? normaliseSelectionText(selection.toString())
                : '';

        if (text !== last) {
            last = text;
            onChange(text);
        }
    };
    document.addEventListener('selectionchange', listener);
    return () => document.removeEventListener('selectionchange', listener);
};
