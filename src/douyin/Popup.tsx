import * as React from "react";
import { categoryDisplayName } from "../utils/categoryUtils";
import { getFormattedTime } from "../utils/formating";
import { DouyinPlayerStatus, DouyinResponse, DouyinSegment, DouyinTabRequest, getDouyinVideoID } from "./protocol";
import { getDouyinSettings } from "./settings";

function sendPlayerMessage<T extends DouyinPlayerStatus | DouyinResponse>(tabID: number, request: DouyinTabRequest): Promise<T | undefined> {
    return new Promise((resolve) => {
        chrome.tabs.sendMessage(tabID, request, { frameId: 0 }, (response: T) => {
            resolve(chrome.runtime.lastError ? undefined : response);
        });
    });
}

function OwnedSegments({ tabID, videoID }: { tabID: number; videoID: string }): React.ReactElement {
    const [segments, setSegments] = React.useState<DouyinSegment[] | null>(null);
    const [selected, setSelected] = React.useState<string | null>(null);
    const [withdrawing, setWithdrawing] = React.useState(false);
    const [status, setStatus] = React.useState("正在读取我的片段…");

    React.useEffect(() => {
        let cancelled = false;
        void sendPlayerMessage<DouyinResponse>(tabID, { message: "douyin/getOwnedSegments", videoID }).then((response) => {
            if (cancelled) return;
            if (response?.ok) {
                setSegments(response.segments ?? []);
                setStatus("");
            } else {
                setStatus(response && response.ok === false ? response.message : "无法读取我的片段，请重新打开扩展弹窗。");
            }
        });
        return () => { cancelled = true; };
    }, [tabID, videoID]);

    async function withdraw(UUID: string): Promise<void> {
        if (withdrawing) return;
        setWithdrawing(true);
        setStatus("正在撤回标记…");
        const response = await sendPlayerMessage<DouyinResponse>(tabID, { message: "douyin/withdrawSegment", videoID, UUID });
        if (response?.ok) {
            setSegments((current) => current.filter((segment) => segment.UUID !== UUID));
            setSelected(null);
            setStatus("标记已撤回。");
        } else {
            setStatus(response && response.ok === false ? response.message : "撤回结果未确认，请重试。");
        }
        setWithdrawing(false);
    }

    return (
        <section className="douyin-owned">
            <h3>我的片段</h3>
            {segments?.length === 0 && <p>你还没有可撤回的片段。</p>}
            {segments?.length > 0 && <ul className="douyin-owned-list">
                {segments.map(({ UUID, category, segment: [start, end] }) => (
                    <li key={UUID}>
                        <div className="douyin-owned-row">
                            <span>
                                <span>{categoryDisplayName(category) || category}</span><br />
                                <span>{getFormattedTime(start, true)} – {getFormattedTime(end, true)}</span>
                            </span>
                            {selected !== UUID && <button type="button" disabled={withdrawing}
                                onClick={() => { setSelected(UUID); setStatus(""); }}>撤回标记</button>}
                        </div>
                        {selected === UUID && <>
                            <p>确认从社区列表撤回这段标记？</p>
                            <div className="douyin-popup-actions">
                                <button type="button" disabled={withdrawing} onClick={() => void withdraw(UUID)}>确认撤回</button>
                                <button type="button" disabled={withdrawing} onClick={() => { setSelected(null); setStatus(""); }}>取消</button>
                            </div>
                        </>}
                    </li>
                ))}
            </ul>}
            {status && <p role="status">{status}</p>}
        </section>
    );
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

            const response = await sendPlayerMessage<DouyinPlayerStatus>(tab.id, { message: "douyin/playerStatus", videoID });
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
        const result = await sendPlayerMessage<DouyinPlayerStatus>(tab.id, { message: "douyin/openPlayerPanel", videoID });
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
            {videoID && status.ready && <OwnedSegments key={`${tab.id}:${videoID}`} tabID={tab.id} videoID={videoID} />}
        </main>
    );
}
