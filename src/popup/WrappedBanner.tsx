import * as React from "react";
import Config from "../config";
import { ct } from "../contributions/i18n";
import { wrappedWindowYear } from "../wrapped/model";

/** Shown only in January (Taipei time) until the user opens or dismisses that year's review. */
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
