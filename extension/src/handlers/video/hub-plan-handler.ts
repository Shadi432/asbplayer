import type { Command, Message, HubPlanMessage, HubPlanResponse } from '@project/common';
import type { SettingsProvider } from '@project/common/settings';
import { asbWarn } from '@project/common/util/log';
import { hubVideoUrl } from '@project/extension/src/controllers/hub-plan-controller';

/**
 * The plan URL for a video, or undefined when the Hub URL is unset or not http(s), or the video URL is
 * not one the Hub tracks. The video URL is canonicalised again here, so only that form is ever sent.
 */
export const hubPlanUrl = (hubUrl: string, videoUrl: string): string | undefined => {
    const base = hubUrl.trim().replace(/\/+$/, '');
    const video = hubVideoUrl(videoUrl);
    if (!/^https?:\/\//i.test(base) || video === undefined) return undefined;
    return `${base}/api/asbplayer/plan?url=${encodeURIComponent(video)}`;
};

/**
 * Fetches the Language Hub's N+1 plan for a video. The Hub's address comes from settings, never from
 * the page, so a page cannot use this to reach other local services.
 */
export default class HubPlanHandler {
    private readonly settings: SettingsProvider;

    constructor(settings: SettingsProvider) {
        this.settings = settings;
    }

    get sender() {
        return 'asbplayer-video';
    }

    get command() {
        return 'hub-plan';
    }

    handle(command: Command<Message>, sender: Browser.runtime.MessageSender, sendResponse: (r?: any) => void) {
        const { videoUrl } = command.message as HubPlanMessage;
        void this.fetchPlan(videoUrl).then(sendResponse);
        return true;
    }

    private async fetchPlan(videoUrl: string): Promise<HubPlanResponse> {
        const hubUrl = await this.settings.getSingle('languageHubUrl');
        const url = hubPlanUrl(hubUrl, videoUrl);
        if (url === undefined) {
            return { ok: false, error: hubUrl.trim() ? 'not a video the Hub tracks' : 'Language Hub URL is not set' };
        }
        try {
            const response = await fetch(url);
            const body = await response.json().catch(() => ({}));
            if (!response.ok) {
                return {
                    ok: false,
                    status: response.status,
                    code: body?.code,
                    error: body?.detail ?? `HTTP ${response.status}`,
                };
            }
            return { ok: true, plan: body };
        } catch (e) {
            asbWarn('hub-plan', 'Could not reach the Language Hub', e);
            return { ok: false, error: e instanceof Error ? e.message : String(e) };
        }
    }
}
