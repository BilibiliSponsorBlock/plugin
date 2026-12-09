import * as React from "react";
import { DouyinPlayerStatus, DouyinTabRequest, getDouyinVideoID } from "./protocol";
import { getDouyinSettings } from "./settings";

function sendPlayerMessage(tabID: number, request: DouyinTabRequest): Promise<DouyinPlayerStatus | undefined> {
    return new Promise((resolve) => {
        chrome.tabs.sendMessage(tabID, request, { frameId: 0 }, (response: DouyinPlayerStatus) => {
            resolve(chrome.runtime.lastError ? undefined : response);
        });
    });
}

export default function DouyinPopup({ tab }: { tab: chrome.tabs.Tab }): React.ReactElement {
    const videoID = getDouyinVideoID(tab.url);
    const [status, setStatus] = React.useState<DouyinPlayerStatus>({ ready: false, text: "正在检查抖音播放器…" });

    React.useEffect(() => {
        let cancelled = false;
        let timer: ReturnType<typeof setTimeout>;
        async function refresh(): Promise<void> {
            const settings = await getDouyinSettings();
            if (cancelled) return;
            if (!settings.enabled) {
                setStatus({ ready: false, text: "请先在设置中启用抖音支持并填写节点地址。" });
                return;
            }
            if (!videoID) {
                setStatus({ ready: false, text: "请打开抖音视频详情页或个人页中的作品。" });
                return;
            }

            const response = await sendPlayerMessage(tab.id, { message: "douyin/playerStatus", videoID });
            if (cancelled) return;
            setStatus(response ?? { ready: false, text: "播放器脚本尚未连接。请确认站点授权并刷新抖音页面。" });
            timer = setTimeout(check, 700);
        }
        function check(): void {
            void refresh().catch(() => {
                if (!cancelled) setStatus({ ready: false, text: "无法读取抖音扩展状态。" });
            });
        }
        check();
        return () => { cancelled = true; clearTimeout(timer); };
    }, [tab.id, videoID]);

    async function openPanel(): Promise<void> {
        const result = await sendPlayerMessage(tab.id, { message: "douyin/openPlayerPanel", videoID });
        if (result?.ready) window.close();
    }

    return (
        <main className="douyin-popup">
            <h2>抖音空降</h2>
            {videoID && <p>作品 ID {videoID}</p>}
            <p role="status">{status.text}</p>
            <div className="douyin-popup-actions">
                {status.ready && <button onClick={() => void openPanel()}>打开播放器面板</button>}
                <button onClick={() => chrome.runtime.sendMessage({ message: "openConfig", hash: "advanced" })}>抖音设置</button>
            </div>
        </main>
    );
}
