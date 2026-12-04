import { describe, expect, it, jest } from '@jest/globals';
import type { IndexedSubtitleModel, HubPlan, HubPlanResponse } from '@project/common';
import type { ExternalTarget } from '@project/common/playback/plan/external-plan';
import HubPlanController, {
    hubPlanFailure,
    hubVideoUrl,
} from '@project/extension/src/controllers/hub-plan-controller';
import { hubPlanUrl } from '@project/extension/src/handlers/video/hub-plan-handler';

const sub = (index: number, start: number, text: string): IndexedSubtitleModel => ({
    index,
    text,
    start,
    end: start + 1000,
    originalStart: start,
    originalEnd: start + 1000,
    track: 0,
});

const plan = (lines: HubPlan['lines']): HubPlan => ({
    item_id: 1,
    title: 'Video',
    status: 'llm',
    llm: true,
    grammar_lines: 0,
    source: { kind: 'analysis' },
    lines,
});

const line = (start_ms: number, text: string, word: string) => ({
    start_ms,
    text,
    word,
    key: word,
    llm: true,
});

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const setup = (response: HubPlanResponse, initialSubtitles: IndexedSubtitleModel[]) => {
    let subtitles = initialSubtitles;
    let pageUrl = 'https://www.youtube.com/watch?v=IeEPwVMfD5E';
    const applied: (ReadonlyMap<number, ExternalTarget> | undefined)[] = [];
    const statuses: (string | undefined)[] = [];
    const requestPlan = jest.fn(async (videoUrl: string) => {
        void videoUrl;
        return response;
    });
    const controller = new HubPlanController({
        subtitles: () => subtitles,
        pageUrl: () => pageUrl,
        requestPlan,
        applyTargets: (targets) => applied.push(targets),
        status: (text) => statuses.push(text),
    });
    return {
        controller,
        applied,
        statuses,
        requestPlan,
        setSubtitles: (value: IndexedSubtitleModel[]) => (subtitles = value),
        setPageUrl: (value: string) => (pageUrl = value),
    };
};

const yt = 'https://www.youtube.com/watch?v=IeEPwVMfD5E';
const bv = 'https://www.bilibili.com/video/BV1GJ411x7h7';

describe('hubVideoUrl', () => {
    it.each([
        ['https://www.youtube.com/watch?v=IeEPwVMfD5E&t=5s', yt],
        ['https://m.youtube.com/shorts/IeEPwVMfD5E', yt],
        ['https://youtu.be/IeEPwVMfD5E', yt],
        ['https://www.bilibili.com/video/BV1GJ411x7h7/?spm_id_from=333.1007&vd_source=abc', bv],
        ['https://www.bilibili.com/video/BV1GJ411x7h7?p=1', bv],
        ['https://m.bilibili.com/video/BV1GJ411x7h7?p=3', `${bv}?p=3`],
        ['https://www.bilibili.com/list/watchlater?bvid=BV1GJ411x7h7&oid=1', bv],
        ['https://www.bilibili.tv/en/play/1048837/11272845?bstar_from=x', 'https://www.bilibili.tv/en/play/1048837/11272845'],
        ['https://www.bilibili.tv/th/video/2041863208', 'https://www.bilibili.tv/th/video/2041863208'],
        ['https://www.mgtv.com/b/335313/3870349.html?fpa=1', 'https://www.mgtv.com/b/335313/3870349.html'],
        ['https://www.bilibili.com/', undefined],
        ['https://www.youtube.com/', undefined],
        ['https://www.netflix.com/watch/123456', undefined],
        ['not a url', undefined],
    ])('%s -> %s', (url, canonical) => expect(hubVideoUrl(url)).toBe(canonical));
});

describe('hubPlanUrl', () => {
    it('builds the plan URL only for an http(s) Hub and a video the Hub tracks', () => {
        expect(hubPlanUrl('http://127.0.0.1:8790/', `${bv}?p=2`)).toBe(
            `http://127.0.0.1:8790/api/asbplayer/plan?url=${encodeURIComponent(`${bv}?p=2`)}`
        );
        expect(hubPlanUrl('', yt)).toBeUndefined();
        expect(hubPlanUrl('file:///etc', yt)).toBeUndefined();
        expect(hubPlanUrl('http://127.0.0.1:8790', 'http://127.0.0.1:8791/admin')).toBeUndefined();
    });
});

describe('HubPlanController', () => {
    it('does nothing while the Hub URL is empty', () => {
        const { controller, requestPlan, applied, statuses } = setup({ ok: false, error: 'x' }, [
            sub(0, 1000, '我喜欢猫'),
        ]);
        controller.refresh('');
        expect(requestPlan).not.toHaveBeenCalled();
        expect(applied).toEqual([]);
        expect(statuses).toEqual([]);
    });

    it('fetches once per video, matches lines to subtitles and reports what it found', async () => {
        const s = setup({ ok: true, plan: plan([line(5000, '我喜欢猫', '猫'), line(9000, '没有这句', '这')]) }, [
            sub(0, 1000, '你好'),
            sub(1, 5100, '我喜欢猫'),
        ]);
        s.controller.refresh('http://hub');
        s.controller.refresh('http://hub');
        await flush();
        expect(s.requestPlan).toHaveBeenCalledTimes(1);
        expect(s.requestPlan).toHaveBeenCalledWith(yt);
        expect(s.applied.map((t) => t && [...t])).toEqual([[[1, { start: 3, end: 4 }]]]);
        expect(s.statuses).toEqual(['Hub: loading…', 'Hub i+1: 1 of 2 lines']);

        // Same subtitles again (e.g. annotations updated): no new targets pushed.
        s.controller.refresh('http://hub');
        expect(s.applied).toHaveLength(1);
    });

    it('falls back to no plan when nothing matches or the video is not analysed', async () => {
        const unmatched = setup({ ok: true, plan: plan([line(5000, '我喜欢猫', '猫')]) }, [sub(0, 1000, '你好')]);
        unmatched.controller.refresh('http://hub');
        await flush();
        expect(unmatched.applied).toEqual([]);
        expect(unmatched.statuses.at(-1)).toBe('Hub: 0 of 1 lines match these subtitles · asbplayer rules');

        const missing = setup({ ok: false, status: 404, code: 'not_analysed', error: 'x' }, [sub(0, 1, '你好')]);
        missing.controller.refresh('http://hub');
        await flush();
        expect(missing.applied).toEqual([]);
        expect(missing.statuses.at(-1)).toBe(
            'Hub: this video has not been analysed (Library → Analyse) · asbplayer rules'
        );
    });

    it('names the watch order, and asks again when different subtitles are loaded', async () => {
        const s = setup(
            {
                ok: true,
                plan: {
                    ...plan([line(5000, '我喜欢猫', '猫')]),
                    source: {
                        kind: 'watch_order',
                        graph_id: 7,
                        name: 'December',
                        position: 3,
                        stale: false,
                        done_words: 2,
                    },
                },
            },
            [sub(1, 5000, '我喜欢猫')]
        );
        s.controller.refresh('http://hub');
        await flush();
        expect(s.statuses.at(-1)).toBe('Hub i+1 · "December" step 3: 1 of 1 lines');
        s.controller.refresh('http://hub'); // annotations updated: same subtitles
        expect(s.requestPlan).toHaveBeenCalledTimes(1);
        s.setSubtitles([sub(1, 5000, '我喜欢猫'), sub(2, 8000, '好')]); // the Hub loaded its subtitles
        s.controller.refresh('http://hub');
        expect(s.requestPlan).toHaveBeenCalledTimes(2);
        expect(s.statuses.at(-1)).toBe('Hub i+1 · "December" step 3: 1 of 1 lines'); // kept while asking
    });

    it('waits for subtitles, and hides the badge on sites the Hub does not track', async () => {
        const s = setup({ ok: true, plan: { ...plan([line(5000, '我喜欢猫', '猫')]), llm: false } }, []);
        s.controller.refresh('http://hub');
        await flush();
        expect(s.statuses.at(-1)).toBe('Hub: 1 N+1 lines · waiting for subtitles');
        s.setSubtitles([sub(1, 5000, '我喜欢猫')]);
        s.controller.refresh('http://hub');
        expect(s.statuses.at(-1)).toBe('Hub i+1: 1 of 1 lines · not AI-checked yet');
        s.setPageUrl('https://www.netflix.com/watch/1');
        s.controller.refresh('http://hub');
        expect(s.statuses.at(-1)).toBeUndefined();
    });

    it.each([
        [{ ok: false, status: 404, code: 'not_in_library', error: 'x' }, 'this video is not in the Library'],
        [
            { ok: false, status: 503, code: 'comprehension_down', error: 'x' },
            'the Comprehension Service is not running',
        ],
        [{ ok: false, status: 404, error: 'Not Found' }, 'no plan endpoint (restart the Hub)'],
        [{ ok: false, error: 'Failed to fetch' }, 'could not reach the Hub (Failed to fetch)'],
        [{ ok: false, status: 502, error: 'Bad gateway' }, 'Bad gateway'],
    ] as const)('explains a missing plan: %j', (response, reason) => {
        expect(hubPlanFailure(response)).toBe(reason);
    });

    it('asks for a Bilibili video by its canonical URL and shows the badge', async () => {
        const s = setup({ ok: true, plan: plan([line(5000, '我喜欢猫', '猫')]) }, [sub(1, 5000, '我喜欢猫')]);
        s.setPageUrl(`${bv}/?p=2&spm_id_from=333.1007`);
        s.controller.refresh('http://hub');
        await flush();
        expect(s.requestPlan).toHaveBeenCalledWith(`${bv}?p=2`);
        expect(s.statuses.at(-1)).toBe('Hub i+1: 1 of 1 lines');
    });

    it('clears the plan when navigating to another video and ignores the old reply', async () => {
        const s = setup({ ok: true, plan: plan([line(5000, '我喜欢猫', '猫')]) }, [sub(1, 5000, '我喜欢猫')]);
        s.controller.refresh('http://hub');
        await flush();
        expect(s.applied).toHaveLength(1);

        s.setPageUrl('https://www.youtube.com/watch?v=bbbbbbbbbbb');
        s.controller.refresh('http://hub');
        expect(s.applied[1]).toBeUndefined(); // Cleared straight away, before the new reply.
        expect(s.requestPlan).toHaveBeenLastCalledWith('https://www.youtube.com/watch?v=bbbbbbbbbbb');
    });
});
