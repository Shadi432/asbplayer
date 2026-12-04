import { describe, expect, it } from '@jest/globals';
import { PlayMode } from '@project/common';
import type { IndexedSubtitleModel, Token } from '@project/common';
import type { DictionaryPlaybackConfig } from '@project/common/settings';
import { defaultSettings, TokenStatus } from '@project/common/settings';
import { externalTargetToken, matchExternalPlan, textSimilarity } from '@project/common/playback/plan/external-plan';
import { buildPlaybackPlan } from '@project/common/playback/plan/playback-plan';
import { makePlaybackPlanInput, makeSubtitle } from '@project/common/playback/playback-test-utils';

const token = (start: number, end: number, status: TokenStatus): Token => ({
    pos: [start, end],
    states: [],
    status,
    readings: [],
});

const sub = (index: number, start: number, text: string, tokens?: Token[]): IndexedSubtitleModel =>
    makeSubtitle({
        index,
        text,
        start,
        end: start + 1000,
        originalStart: start,
        originalEnd: start + 1000,
        ...(tokens ? { tokenization: { tokens } } : {}),
    });

describe('matchExternalPlan', () => {
    it('matches by text ignoring spaces and punctuation, and places the target on the word', () => {
        const subtitles = [sub(0, 1000, '你好。'), sub(1, 5000, '我 喜欢猫！')];
        const targets = matchExternalPlan(subtitles, [{ startMs: 5200, text: '我喜欢猫', word: '猫' }]);
        expect([...targets]).toEqual([[1, { start: 4, end: 5 }]]);
    });

    it('prefers exact text over a closer similar line, and similarity over time', () => {
        const subtitles = [sub(0, 4900, '我喜欢猫吗'), sub(1, 9000, '我喜欢猫'), sub(2, 5000, '猫')];
        expect([...matchExternalPlan(subtitles, [{ startMs: 5000, text: '我喜欢猫', word: '猫' }]).keys()]).toEqual([
            1,
        ]);
        const noExact = [sub(0, 5000, '猫'), sub(1, 9000, '我喜欢猫吗')];
        expect([...matchExternalPlan(noExact, [{ startMs: 5000, text: '我喜欢猫', word: '猫' }]).keys()]).toEqual([1]);
    });

    it('drops lines outside the time window, without the word, or too different', () => {
        const subtitles = [sub(0, 60000, '我喜欢猫'), sub(1, 5000, '我喜欢狗'), sub(2, 6000, '猫在哪里呢朋友')];
        expect(matchExternalPlan(subtitles, [{ startMs: 5000, text: '我喜欢猫', word: '猫' }]).size).toBe(0);
    });

    it('keeps the first target when two lines land on one subtitle', () => {
        const subtitles = [sub(0, 1000, '我喜欢猫和狗')];
        const targets = matchExternalPlan(subtitles, [
            { startMs: 1000, text: '我喜欢猫和狗', word: '猫' },
            { startMs: 1000, text: '我喜欢猫和狗', word: '狗' },
        ]);
        expect(targets.get(0)).toEqual({ start: 3, end: 4 });
    });

    it('scores similarity on character bigrams', () => {
        expect(textSimilarity('我喜欢猫', '我喜欢猫')).toBe(1);
        expect(textSimilarity('abc', 'xyz')).toBe(0);
    });
});

describe('externalTargetToken', () => {
    it('uses the overlapping word token so selection finds the rendered token', () => {
        const tokens = [token(0, 1, TokenStatus.MATURE), token(1, 3, TokenStatus.MATURE)];
        expect(externalTargetToken(tokens, { start: 2, end: 3 })).toBe(tokens[1]);
    });

    it('stands in a token before tokenization', () => {
        expect(externalTargetToken([], { start: 2, end: 3 })?.pos).toEqual([2, 3]);
        expect(externalTargetToken([], undefined)).toBeUndefined();
    });
});

describe('playback plan with an external plan', () => {
    // The i+1 mining recipe: condensed and auto-pause on exactly one Uncollected word, selecting it on pause.
    const iPlusOne = (): DictionaryPlaybackConfig => {
        const config: DictionaryPlaybackConfig = JSON.parse(
            JSON.stringify(defaultSettings.dictionaryTracks[0].dictionaryPlaybackConfig)
        );
        for (const feature of [config.condensed, config.autoPause]) {
            feature.onStatuses[TokenStatus.UNCOLLECTED].enabled = true;
            feature.rules.minWords = 1;
            feature.rules.maxWords = 1;
        }
        config.selectOnPause.onStatuses[TokenStatus.UNCOLLECTED].enabled = true;
        return config;
    };
    const tracks = (config: DictionaryPlaybackConfig) => [
        { ...defaultSettings.dictionaryTracks[0], dictionaryPlaybackConfig: config },
        ...defaultSettings.dictionaryTracks.slice(1),
    ];
    // Subtitle 0 is i+1 by asbplayer's count, subtitle 1 is not, and subtitle 2 is still being annotated.
    const subtitles = [
        sub(0, 1000, 'ab', [token(0, 1, TokenStatus.UNCOLLECTED), token(1, 2, TokenStatus.MATURE)]),
        sub(1, 3000, 'cde', [
            token(0, 1, TokenStatus.UNCOLLECTED),
            token(1, 2, TokenStatus.UNCOLLECTED),
            token(2, 3, TokenStatus.MATURE),
        ]),
        sub(2, 5000, 'fg'),
    ];
    const plan = (externalTargets?: ReadonlyMap<number, { start: number; end: number }>) =>
        buildPlaybackPlan(
            makePlaybackPlanInput(subtitles, {
                durationMs: 8000,
                playModes: new Set([PlayMode.condensed, PlayMode.autoPause]),
                dictionaryTracks: tracks(iPlusOne()),
                externalTargets,
            })
        );

    it('counts word statuses without a plan', () => {
        const result = plan();
        expect(result.timelineSubtitles.condensedBlocks?.map((b) => b.subtitleIndexes)).toEqual([[0], [2]]);
        expect([...result.tokenSelection.onPause]).toEqual([
            [0, 0],
            [1, 0],
        ]);
    });

    it('follows the plan instead: its subtitles, its word, and no waiting for annotations', () => {
        const result = plan(new Map([[1, { start: 1, end: 2 }]]));
        expect(result.timelineSubtitles.condensedBlocks?.map((b) => b.subtitleIndexes)).toEqual([[1]]);
        expect(result.timelineSubtitles.actionBlocks.map((b) => b.subtitleIndexes)).toEqual([[1]]);
        expect([...result.tokenSelection.onPause]).toEqual([[1, 1]]);
        expect([...result.tokenSelection.onAutoPause!]).toEqual([[1, 1]]);
    });

    it('skips everything when the plan is loaded but empty', () => {
        expect(plan(new Map()).timelineSubtitles.condensedBlocks).toEqual([]);
    });
});
