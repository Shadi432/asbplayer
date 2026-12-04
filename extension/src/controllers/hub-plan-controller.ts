import type { IndexedSubtitleModel, HubPlan, HubPlanResponse } from '@project/common';
import { matchExternalPlan } from '@project/common/playback/plan/external-plan';
import type { ExternalTarget } from '@project/common/playback/plan/external-plan';
import { asbTrace } from '@project/common/util/log';

/**
 * The canonical URL of a video on a site the Hub's Library tracks (YouTube, Bilibili, bilibili.tv, MangoTV),
 * in the form the Hub stores, or undefined for other pages. Two URLs of the same video (timestamps, tracking
 * parameters) give the same string, so it also tells when the page moved to another video.
 */
export const hubVideoUrl = (pageUrl: string): string | undefined => {
    let url: URL;
    try {
        url = new URL(pageUrl);
    } catch {
        return undefined;
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined;
    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    const path = url.pathname;

    if (['youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be'].includes(host)) {
        const id =
            host === 'youtu.be'
                ? path.split('/')[1]
                : path === '/watch'
                  ? url.searchParams.get('v')
                  : path.match(/^\/(shorts|live|embed)\/([\w-]+)/)?.[2];
        return id && /^[\w-]{6,20}$/.test(id) ? `https://www.youtube.com/watch?v=${id}` : undefined;
    }

    if (host === 'bilibili.com' || host === 'm.bilibili.com') {
        // /video/BV…, or a list / watch-later / festival page that names the video in ?bvid=.
        const bv = path.match(/\/video\/(BV[0-9A-Za-z]{10})/)?.[1] ?? url.searchParams.get('bvid')?.match(/^BV[0-9A-Za-z]{10}$/)?.[0];
        if (!bv) return undefined;
        const page = Number.parseInt(url.searchParams.get('p') ?? '1', 10);
        return page > 1 ? `https://www.bilibili.com/video/${bv}?p=${page}` : `https://www.bilibili.com/video/${bv}`;
    }

    if (host === 'bilibili.tv') {
        const episode = path.match(/^\/(\w+)\/play\/(\d+)\/(\d+)/);
        if (episode) return `https://www.bilibili.tv/${episode[1]}/play/${episode[2]}/${episode[3]}`;
        const video = path.match(/^\/(\w+)\/video\/(\d+)/);
        return video ? `https://www.bilibili.tv/${video[1]}/video/${video[2]}` : undefined;
    }

    if (host === 'mgtv.com' || host.endsWith('.mgtv.com')) {
        const match = path.match(/^\/([bv])\/((?:[^/]+\/)*)(\d+)\.html/);
        return match ? `https://${host === 'mgtv.com' ? 'www.mgtv.com' : host}/${match[1]}/${match[2]}${match[3]}.html` : undefined;
    }

    return undefined;
};

const sameTargets = (
    left: ReadonlyMap<number, ExternalTarget> | undefined,
    right: ReadonlyMap<number, ExternalTarget> | undefined
) =>
    left === right ||
    (left !== undefined &&
        right !== undefined &&
        left.size === right.size &&
        [...left].every(([index, t]) => right.get(index)?.start === t.start && right.get(index)?.end === t.end));

/** Why there is no plan, in words for the on-video notice. */
export const hubPlanFailure = (response: Extract<HubPlanResponse, { ok: false }>): string => {
    switch (response.code) {
        case 'not_in_library':
            return 'this video is not in the Library';
        case 'not_analysed':
            return 'this video has not been analysed (Library → Analyse)';
        case 'comprehension_down':
            return 'the Comprehension Service is not running';
    }
    if (response.status === 404) return 'no plan endpoint (restart the Hub)'; // A Hub older than the endpoint.
    if (response.status === undefined) return `could not reach the Hub (${response.error})`;
    return response.error;
};

export interface HubPlanControllerContext {
    readonly subtitles: () => readonly IndexedSubtitleModel[];
    readonly pageUrl: () => string;
    /** Asks the Hub for the plan of a video, by its canonical URL (from hubVideoUrl). */
    readonly requestPlan: (videoUrl: string) => Promise<HubPlanResponse>;
    readonly applyTargets: (targets: ReadonlyMap<number, ExternalTarget> | undefined) => void;
    /** The badge text on the video; undefined hides it (no Hub URL, or not a video the Hub tracks). */
    readonly status: (text: string | undefined) => void;
}

const fallback = ' · asbplayer rules';

/**
 * Keeps the playback engine's external plan in step with the Language Hub's analysis of the video on the
 * page (YouTube, Bilibili, bilibili.tv or MangoTV): its N+1 lines with today's knowledge. Fetches the plan
 * when the video (or Hub URL) changes, and rematches its lines to the subtitles whenever they change. Videos that are not analysed, or whose
 * lines match no subtitle, get no plan, so asbplayer's own word-status rules apply as usual. A badge on the
 * video always says which of these is happening.
 */
export default class HubPlanController {
    private readonly context: HubPlanControllerContext;
    private hubUrl = '';
    private videoUrl?: string;
    private plan?: HubPlan;
    private failure?: string;
    private targets?: ReadonlyMap<number, ExternalTarget>;
    private statusText?: string;
    private subtitlesKey?: string;

    constructor(context: HubPlanControllerContext) {
        this.context = context;
    }

    /** Call when the subtitles, the page URL or the Hub URL setting may have changed. */
    refresh(hubUrl: string): void {
        const videoUrl = hubUrl ? hubVideoUrl(this.context.pageUrl()) : undefined;
        // A different set of subtitles (e.g. the Hub just loaded them from a watch order) asks again, since
        // where the video was opened from decides the plan. Annotation updates keep the same key.
        const subtitles = this.context.subtitles();
        const subtitlesKey = subtitles.length
            ? `${subtitles.length}|${subtitles[0].originalStart}|${subtitles[0].text}`
            : undefined;
        const newSubtitles = subtitlesKey !== undefined && subtitlesKey !== this.subtitlesKey;
        this.subtitlesKey = subtitlesKey;
        if (videoUrl !== this.videoUrl || hubUrl !== this.hubUrl || (newSubtitles && videoUrl !== undefined)) {
            const sameVideo = videoUrl === this.videoUrl && hubUrl === this.hubUrl;
            this.hubUrl = hubUrl;
            this.videoUrl = videoUrl;
            if (!sameVideo) {
                // Keep the current plan while asking again for the same video, so playback doesn't flicker.
                this.plan = undefined;
                this.failure = undefined;
            }
            if (videoUrl !== undefined) void this.fetch(hubUrl, videoUrl);
        }
        this.rematch();
    }

    private async fetch(hubUrl: string, videoUrl: string): Promise<void> {
        const response = await this.context.requestPlan(videoUrl);
        if (this.videoUrl !== videoUrl || this.hubUrl !== hubUrl) return; // Navigated away meanwhile.
        if (response.ok) {
            this.plan = response.plan;
            this.failure = undefined;
        } else {
            this.plan = undefined;
            asbTrace('hub-plan', 'No Hub plan', { videoUrl, ...response });
            this.failure = hubPlanFailure(response);
        }
        this.rematch();
    }

    private rematch(): void {
        const subtitles = this.context.subtitles();
        const lines = (this.plan?.lines ?? []).map((line) => ({
            startMs: line.start_ms,
            text: line.text,
            word: line.word,
        }));
        const matched = this.plan && subtitles.length ? matchExternalPlan(subtitles, lines) : undefined;
        // Nothing matched (e.g. different subtitles): fall back to asbplayer's own rules rather than skip it all.
        const targets = matched?.size ? matched : undefined;
        this.setStatus(this.describe(lines.length, subtitles.length, matched?.size ?? 0));
        if (sameTargets(targets, this.targets)) return;
        this.targets = targets;
        this.context.applyTargets(targets);
    }

    private describe(lineCount: number, subtitleCount: number, matchedCount: number): string | undefined {
        if (this.videoUrl === undefined) return undefined;
        if (this.failure !== undefined) return `Hub: ${this.failure}${fallback}`;
        if (this.plan === undefined) return 'Hub: loading…';
        if (!lineCount) {
            return this.plan.source?.kind === 'watch_order'
                ? `Hub${this.sourceLabel()}: no words left in this step${fallback}`
                : `Hub: no N+1 word lines in this video${fallback}`;
        }
        if (!subtitleCount) return `Hub: ${lineCount} N+1 lines · waiting for subtitles`;
        const checked = this.plan.llm ? '' : ' · not AI-checked yet';
        return matchedCount
            ? `Hub i+1${this.sourceLabel()}: ${matchedCount} of ${lineCount} lines${checked}`
            : `Hub: 0 of ${lineCount} lines match these subtitles${fallback}`;
    }

    /** Names the watch order (and step) when the plan comes from one; the video's own analysis needs no label. */
    private sourceLabel(): string {
        const source = this.plan?.source;
        if (source?.kind !== 'watch_order') return '';
        const name = source.name ? `"${source.name}"` : 'watch order';
        const stale = source.stale ? ' (stale)' : '';
        return ` · ${name} step ${source.position}${stale}`;
    }

    private setStatus(text: string | undefined): void {
        if (text === this.statusText) return;
        this.statusText = text;
        this.context.status(text);
    }
}
