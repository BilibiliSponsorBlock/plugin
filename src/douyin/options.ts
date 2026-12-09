import { getHash } from "../utils/hash";
import { chromeP } from "../utils/browserApi";
import { sendDouyinMessage } from "./protocol";
import { DOUYIN_SETTINGS_KEY, DOUYIN_SITE_PERMISSION, DOUYIN_USER_KEY, douyinServerPermission, getDouyinSettings, parseDouyinServerOrigin, supportsDouyinRegistration } from "./settings";

export async function initializeDouyinOptions(): Promise<void> {
    const section = document.querySelector<HTMLElement>("#douyin-settings");
    if (!section || !supportsDouyinRegistration()) return;

    const form = section.querySelector<HTMLFormElement>("form");
    const enable = form.querySelector<HTMLInputElement>("#douyin-enable");
    const server = form.querySelector<HTMLInputElement>("#douyin-server");
    const autoSkip = form.querySelector<HTMLInputElement>("#douyin-auto-skip");
    const save = form.querySelector<HTMLButtonElement>("button");
    const publicID = form.querySelector<HTMLInputElement>("#douyin-public-id");
    const status = form.querySelector<HTMLElement>("[role=status]");

    const settings = await getDouyinSettings();
    enable.checked = settings.enabled;
    server.value = settings.serverOrigin;
    autoSkip.checked = settings.autoSkip;

    form.addEventListener("submit", (event) => {
        event.preventDefault();
        const serverOrigin = parseDouyinServerOrigin(server.value);
        if (enable.checked && !serverOrigin) {
            status.textContent = "请输入 HTTPS 节点地址。可用 HTTP 访问本地测试节点。";
            return;
        }

        const next = { enabled: enable.checked, serverOrigin: serverOrigin ?? "", autoSkip: autoSkip.checked };
        const grant = next.enabled
            ? chromeP.permissions.request({ origins: [DOUYIN_SITE_PERMISSION, douyinServerPermission(next.serverOrigin)] })
            : Promise.resolve(true);
        save.disabled = true;
        status.textContent = "正在保存…";
        void grant.then(async (granted) => {
            if (!granted) throw new Error("请授权抖音及所选节点。");
            if (next.enabled) {
                const currentID = (await chromeP.storage.local.get(DOUYIN_USER_KEY))[DOUYIN_USER_KEY];
                const userID = typeof currentID === "string" ? currentID : crypto.randomUUID();
                await chromeP.storage.local.set({ [DOUYIN_USER_KEY]: userID });
                publicID.value = await getHash(userID);
            }
            await chromeP.storage.local.set({ [DOUYIN_SETTINGS_KEY]: next });
            const response = await sendDouyinMessage({ message: "douyin/syncRegistration" });
            if (!response) throw new Error("无法连接扩展后台，请重试。");
            if (response.ok === false) throw new Error(response.message);
            status.textContent = next.enabled ? "已保存。重新打开抖音视频详情页。" : "抖音支持已停用。";
        }).catch((error: unknown) => {
            status.textContent = error instanceof Error ? error.message : "保存失败，请重试。";
        }).finally(() => { save.disabled = false; });
    });
    section.hidden = false;

    const identity = (await chromeP.storage.local.get(DOUYIN_USER_KEY))[DOUYIN_USER_KEY];
    if (typeof identity === "string") publicID.value = await getHash(identity);
}
