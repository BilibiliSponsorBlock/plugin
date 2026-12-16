import { readResponseText } from "../requests/readResponseText";
import { ActionType } from "../types";
import { chromeP } from "../utils/browserApi";
import { getHash } from "../utils/hash";
import { DOUYIN_API, DouyinRequest, DouyinResponse, getDouyinSkipCategories, getDouyinVideoID, isValidDouyinRange,
    readDouyinSegmentRows, readDouyinSegments } from "./protocol";
import { DOUYIN_SETTINGS_KEY, DOUYIN_SITE_PERMISSION, DOUYIN_USER_KEY, douyinServerPermission, getDouyinSettings, supportsDouyinRegistration } from "./settings";

const contentScript = {
    id: "bsb-douyin",
    js: ["js/douyin.js"],
    matches: [DOUYIN_SITE_PERMISSION],
    runAt: "document_idle" as const,
    persistAcrossSessions: true,
};
let registration = Promise.resolve();

function syncRegistration(): Promise<void> {
    registration = registration.catch(() => undefined).then(async () => {
        const settings = await getDouyinSettings();
        const enabled = settings.enabled && await chromeP.permissions.contains({
            origins: [DOUYIN_SITE_PERMISSION, douyinServerPermission(settings.serverOrigin)],
        });
        const registered = await chromeP.scripting.getRegisteredContentScripts({ ids: [contentScript.id] });
        if (enabled && !registered.length) await chromeP.scripting.registerContentScripts([contentScript]);
        if (!enabled && registered.length) await chromeP.scripting.unregisterContentScripts({ ids: [contentScript.id] });
        if (!enabled && settings.enabled) await chromeP.storage.local.set({ [DOUYIN_SETTINGS_KEY]: { ...settings, enabled: false } });
    });
    return registration;
}

export function setupDouyinBackground(): void {
    if (!supportsDouyinRegistration()) return;

    const reconcile = () => void syncRegistration().catch((error) => console.warn("[BSB] Douyin registration", error));
    chromeP.permissions.onRemoved.addListener(reconcile);
    chromeP.runtime.onInstalled.addListener(reconcile);
    chromeP.runtime.onStartup.addListener(reconcile);

    chromeP.runtime.onMessage.addListener((request: DouyinRequest, sender, sendResponse) => {
        if (!request || (request.message !== "douyin/getSegments" && request.message !== "douyin/submitSegment" &&
            request.message !== "douyin/getOwnedSegments" && request.message !== "douyin/withdrawSegment" &&
            request.message !== "douyin/syncRegistration")) return false;

        const handle = async (): Promise<DouyinResponse> => {
            if (request.message === "douyin/syncRegistration") {
                if (sender.url?.split(/[?#]/, 1)[0] !== chromeP.runtime.getURL("options/options.html")) {
                    return { ok: false, message: "请从扩展设置启用抖音支持。" };
                }
                await syncRegistration();
                return { ok: true };
            }

            if (sender.frameId !== 0 || getDouyinVideoID(sender.url ?? "") !== request.videoID) {
                return { ok: false, message: "作品页面已切换，请重试。" };
            }
            return handleDouyinRequest(request);
        };

        void handle().then(sendResponse).catch((error: unknown) => {
            sendResponse({ ok: false, message: error instanceof Error ? error.message : "无法连接抖音片段服务器。" });
        });
        return true;
    });
    reconcile();
}

async function handleDouyinRequest(request: Exclude<DouyinRequest, { message: "douyin/syncRegistration" }>): Promise<DouyinResponse> {
    const settings = await getDouyinSettings();
    if (!settings.enabled || !await chromeP.permissions.contains({
        origins: [DOUYIN_SITE_PERMISSION, douyinServerPermission(settings.serverOrigin)],
    })) throw new Error("请在扩展设置中启用抖音支持并授权节点。");

    const capability = await requestJSON(`${settings.serverOrigin}/api/capabilities`) as {
        services?: { Douyin?: { read?: boolean; write?: boolean; withdraw?: boolean; skipCategories?: unknown } };
    } | null;
    const origin = settings.serverOrigin;
    const skipCategories = getDouyinSkipCategories(capability?.services?.Douyin?.skipCategories);
    if (request.message === "douyin/getSegments") {
        if (capability?.services?.Douyin?.read !== true) throw new Error("节点尚未开放抖音标记查询。");
        const prefix = (await getHash(request.videoID, 1)).slice(0, 4);
        const payload = await requestJSON(origin + DOUYIN_API + "/" + prefix);
        return { ok: true, skipCategories, segments: readDouyinSegments(payload, request.videoID, skipCategories) };
    }

    const userID = (await chromeP.storage.local.get(DOUYIN_USER_KEY))[DOUYIN_USER_KEY];
    if (typeof userID !== "string") throw new Error("请在扩展设置中重新启用抖音支持。");
    if (request.message === "douyin/getOwnedSegments" || request.message === "douyin/withdrawSegment") {
        if (capability?.services?.Douyin?.withdraw !== true) throw new Error("当前节点未开放抖音标记撤回。");
        if (request.message === "douyin/getOwnedSegments") {
            const payload = await requestJSON(origin + DOUYIN_API + "/owned", { videoID: request.videoID, userID });
            return { ok: true, segments: readDouyinSegmentRows(payload) };
        }
        if (typeof request.UUID !== "string" || !/^[0-9a-f]{64}7$/.test(request.UUID)) throw new Error("片段编号有误。");
        const result = await requestJSON(origin + DOUYIN_API + "/withdraw", {
            videoID: request.videoID, UUID: request.UUID, userID,
        }) as { ok?: boolean } | null;
        if (result?.ok !== true) throw new Error("服务器未确认撤回标记。");
        return { ok: true };
    }

    if (capability?.services?.Douyin?.write !== true) throw new Error("节点尚未开放抖音投稿。");
    if (!skipCategories.includes(request.category)) throw new Error("请选择当前节点支持的片段分类。");
    if (!isValidDouyinRange(request.segment, request.videoDuration)) throw new Error("请选择有效的片段区间。");
    const result = await requestJSON(origin + DOUYIN_API, {
        videoID: request.videoID,
        videoDuration: request.videoDuration,
        userID,
        segments: [{ segment: request.segment, category: request.category, actionType: ActionType.Skip }],
    });
    const saved = Array.isArray(result) ? result[0] : undefined;
    if (typeof saved?.UUID !== "string" || !saved.UUID || saved.category !== request.category) {
        throw new Error("服务器未确认写入标记。");
    }
    return { ok: true, segments: [{
        UUID: saved.UUID, category: request.category, segment: request.segment, videoDuration: request.videoDuration,
    }] };
}

async function requestJSON(url: string, data?: object): Promise<unknown> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10_000);
    try {
        const response = await fetch(url, {
            method: data ? "POST" : "GET",
            headers: data ? { "Content-Type": "application/json" } : undefined,
            body: data ? JSON.stringify(data) : undefined,
            cache: "no-store",
            credentials: "omit",
            redirect: "error",
            signal: controller.signal,
        }).catch(() => {
            throw new Error(controller.signal.aborted ? "等待抖音节点响应超时，请重试。" : "无法连接抖音节点，请检查节点地址和服务器状态。");
        });
        const body = await readResponseText(response, 512 * 1024);
        if (!response.ok) {
            const detail = !body.trimStart().startsWith("<") ? body.trim().slice(0, 180) : "";
            throw new Error(detail || `抖音节点请求失败（${response.status}）。`);
        }
        return JSON.parse(body);
    } finally {
        clearTimeout(timeout);
    }
}
