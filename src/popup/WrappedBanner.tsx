import * as React from "react";
import Config from "../config";
import { ct } from "../contributions/i18n";
import { wrappedWindowYear } from "../wrapped/model";

/** Shown from 31 December until the Spring Festival holiday ends (Taipei time), until opened or dismissed that year. */
export default function WrappedBanner() {
    const year = wrappedWindowYear();
    const [dismissed, setDismissed] = React.useState(() => Config.local.wrappedDismissedYear === year);
    if (year === null || dismissed || !Config.config.userID) return null;

    const dismiss = () => {
        Config.local.wrappedDismissedYear = year;
        setDismissed(true);
    };
    return <div className="sbWrappedBanner">
        <button className="sbWrappedBannerOpen" onClick={() => {
            dismiss();
            void chrome.runtime.sendMessage({ message: "openPage", url: `wrapped/index.html?year=${year}` });
        }}>
            <strong>{ct("wrappedBannerTitle", `你的 ${year} 空降年度回顾来了`, String(year))}</strong>
            <span>{ct("wrappedBannerText", "看看这一年你帮大家跳过了多少")}</span>
        </button>
        <button className="sbWrappedBannerClose" aria-label={ct("wrappedBannerDismiss", "关闭年度回顾提示")}
            onClick={dismiss}>×</button>
    </div>;
}
