import SBObject from "./config";
import {
    BilibiliResponse,
    BiliPlayInfo,
    BiliVideoDetail,
    BiliVideoDetailForEvent,
} from "./requests/type/BilibiliRequestType";
import { AID, BVID, CID } from "./types";
declare global {
    // Injected by webpack DefinePlugin when building store packages (--env store=true).
    const __STORE_BUILD__: boolean | undefined;
    const __BROWSER_TARGET__: string | undefined;
    const __BSB_LOCAL_AI_SUPPORTED__: boolean;
    const __BSB_LOCAL_AI_HOST__: "offscreen" | "inline-worker" | null;
    const __BSB_LOCAL_AI_WASM_ALLOWED__: boolean;
    const __BSB_ORT_ASSETS__: { readonly mjs: string; readonly wasm: string } | null;
    const __BSB_LOCAL_AI_PROTOCOL__: number;
    const __BSB_LOCAL_AI_MOCK_HOST__: boolean;

    interface SponsorBlockLifecycleLogEntry {
        time: string;
        stage: string;
        hidden?: boolean;
        readyState?: DocumentReadyState;
        details: Record<string, unknown>;
    }

    interface SponsorBlockLifecycleStageSummary {
        count: number;
        firstTime: string;
        lastTime: string;
        hiddenTransitions: number;
        readyStates: DocumentReadyState[];
    }

    interface Window {
        SB: typeof SBObject;
        SBLogs: {
            debug: string[];
            warn: string[];
            lifecycle: SponsorBlockLifecycleLogEntry[];
            lifecycleSummary: Record<string, SponsorBlockLifecycleStageSummary>;
        };
        __INITIAL_STATE__?: {
            bvid: BVID;
            toBvid: BVID;
            aid: AID;
            cid: CID;
            upData: { mid: string };
            videoData: BiliVideoDetail;
            videoInfo: BiliVideoDetailForEvent;
        };
        __playinfo__?: BilibiliResponse<BiliPlayInfo>;
        player?: {
            getManifest?: () => { aid: AID | null; cid: CID | null; bvid: BVID | null; p: number };
            setPlaybackRate?: (rate: number) => void;
            getPlaybackRate?: () => number;
        };
    }
}
