import { afterEach, describe, expect, it } from '@jest/globals';
import {
    captureSubtitleSelection,
    matchSelectionToSentence,
    normaliseSelectionText,
    readSubtitleSelection,
} from '@project/common/selection/subtitle-selection';

const select = (node: Node, start: number, end: number) => {
    const range = document.createRange();
    range.setStart(node, start);
    range.setEnd(node, end);
    const selection = document.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
};

const overlay = (text: string) => {
    const container = document.createElement('div');
    container.className = 'asbplayer-subtitles-container-bottom';
    const content = document.createElement('div');
    content.className = 'asbplayer-subtitles';
    content.textContent = text;
    container.appendChild(content);
    document.body.appendChild(container);
    return content.firstChild!;
};

afterEach(() => {
    document.getSelection()?.removeAllRanges();
    document.body.innerHTML = '';
});

describe('normaliseSelectionText', () => {
    it('removes a line break between two CJK characters', () => {
        expect(normaliseSelectionText('他一下\n子就明白了')).toBe('他一下子就明白了');
        expect(normaliseSelectionText('一下 \r\n 子')).toBe('一下子');
    });

    it('turns other line breaks into a space and collapses whitespace', () => {
        expect(normaliseSelectionText('  give\nup   on\tit ')).toBe('give up on it');
        expect(normaliseSelectionText('好\nOK')).toBe('好 OK');
    });

    it('does not split or alter the text otherwise', () => {
        expect(normaliseSelectionText('一下子')).toBe('一下子');
    });
});

describe('matchSelectionToSentence', () => {
    it('matches a chunk that appears verbatim in the normalised sentence', () => {
        expect(matchSelectionToSentence('一下子', '他一下子\n就明白了。')).toEqual({
            status: 'matched',
            word: '一下子',
        });
    });

    it('reports a chunk from another line as mismatched', () => {
        expect(matchSelectionToSentence('还是', '他一下子就明白了。')).toEqual({ status: 'mismatched' });
    });

    it('reports no selection as none', () => {
        expect(matchSelectionToSentence(undefined, 'x')).toEqual({ status: 'none' });
        expect(matchSelectionToSentence('', 'x')).toEqual({ status: 'none' });
    });
});

describe('captureSubtitleSelection', () => {
    it('reads and clears a selection inside the subtitle overlay', () => {
        const text = overlay('他一下子就明白了。');
        select(text, 1, 4);

        expect(captureSubtitleSelection()).toBe('一下子');
        expect(document.getSelection()!.isCollapsed).toBe(true);
        expect(captureSubtitleSelection()).toBeUndefined();
    });

    it('ignores and keeps a selection outside the subtitles', () => {
        overlay('他一下子就明白了。');
        const paragraph = document.createElement('p');
        paragraph.textContent = 'page text';
        document.body.appendChild(paragraph);
        select(paragraph.firstChild!, 0, 4);

        expect(captureSubtitleSelection()).toBeUndefined();
        expect(document.getSelection()!.toString()).toBe('page');
    });

    it('reads the subtitle list used by the side panel and website player', () => {
        const cell = document.createElement('td');
        cell.className = 'asb-subtitles';
        const span = document.createElement('span');
        span.textContent = '我还是觉得你说得对。';
        cell.appendChild(span);
        document.body.appendChild(cell);
        select(span.firstChild!, 1, 3);

        expect(readSubtitleSelection('我还是觉得你说得对。')).toEqual({ status: 'matched', word: '还是' });
    });
});
