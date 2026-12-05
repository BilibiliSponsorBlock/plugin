import * as React from "react";
import { PreviewBarOption } from "../types";
import { shortCategoryName } from "../utils/categoryUtils";
import { ct, uiLocaleTag } from "./i18n";
import { CONTRIBUTION_DISPLAY_DEFAULTS as defaults, duration, number, segmentTime, segmentVideoUrl } from "./model";
import { ContributionDashboardData, SegmentDetail, UserProfileInfo, UserStatsBreakdown } from "./serverAdapter";

const ACTION_TYPES = ["skip", "mute", "full", "poi"] as const;

const defaultActionLabel = (actionType: string): string => {
    switch (actionType) {
        case "skip":
            return ct("contribAction_skip", "跳过");
        case "mute":
            return ct("contribAction_mute", "静音");
        case "full":
            return ct("contribAction_full", "全片");
        case "poi":
            return ct("contribAction_poi", "高能");
        default:
            return actionType;
    }
};

export function NoServerSetup({
    localSkips,
    localMinutesSaved,
}: {
    localSkips: number;
    localMinutesSaved: number;
}) {
    const safeMinutes = Math.max(0, Number.isFinite(localMinutesSaved) ? localMinutesSaved : 0);
    const safeSkips = Math.max(0, Math.floor(Number.isFinite(localSkips) ? localSkips : 0));

    return (
        <div className="no-server-layout">
            <section className="panel no-server-card">
                <h2>{ct("contribNoServerTitle", "尚未配置后端服务器")}</h2>
                <p>
                    {ct(
                        "contribNoServerDesc",
                        "商店版默认不内置任何第三方服务器地址。请先前往设置手动填写或导入服务器配置，或从实验功能拉取社区节点后再查看云端贡献数据。"
                    )}
                </p>
                <div className="no-server-actions">
                    <a className="btn-primary" href="../options/options.html#advanced">
                        {ct("contribOpenAdvancedSettings", "前往服务器设置")}
                    </a>
                    <a className="btn-secondary" href="../options/options.html#experiment">
                        {ct("contribOpenExperimentalSettings", "从实验功能拉取节点")}
                    </a>
                </div>
            </section>
            <section className="summary-grid single-card-grid" aria-label={ct("contribLocalOnlyAria", "本地观看统计")}>
                <article className="summary-card local-card">
                    <span>{ct("contribLocalSavedTitle", "自己已节省")}</span>
                    <strong>{duration(Math.round(safeMinutes * 60000))}</strong>
                    <small>
                        {ct(
                            "contribLocalSkippedSummary",
                            `累计已跳过 ${number(safeSkips)} 个片段`,
                            number(safeSkips)
                        )}
                    </small>
                </article>
            </section>
        </div>
    );
}

export function ProfileSummaryGrid({
    data,
    localSkips,
    localMinutesSaved,
}: {
    data: ContributionDashboardData;
    localSkips: number;
    localMinutesSaved: number;
}) {
    const { profile, extended } = data;
    const totalSkips = extended?.lifetime ? extended.lifetime.skips : profile.viewCount;
    const totalSavedMs = extended?.lifetime ? extended.lifetime.savedMs : Math.round(profile.minutesSaved * 60000);
    const totalSubmissions = extended?.lifetime ? extended.lifetime.submissions : profile.segmentCount;
    const today = extended?.impact.find((point) => point.date === extended.today);

    const safeLocalMinutes = Math.max(0, Number.isFinite(localMinutesSaved) ? localMinutesSaved : 0);
    const safeLocalSkips = Math.max(0, Math.floor(Number.isFinite(localSkips) ? localSkips : 0));

    return (
        <section
            className="summary-grid four-col lifetime-summary"
            aria-label={ct("contribLifetimeAria", "累计贡献")}
        >
            <article className="summary-card">
                <span>{ct("contribTotalSkips", "累计被跳过")}</span>
                <strong>
                    {number(totalSkips)} <small>{ct("contribUnitTimes", "次")}</small>
                </strong>
                {today && today.skips !== null && today.skips >= defaults.todaySkips ? (
                    <small>{ct("contribTodayDeltaSkips", `今日 +${number(today.skips)} 次`, number(today.skips))}</small>
                ) : profile.ignoredViewCount > 0 ? (
                    <small>
                        {ct(
                            "contribIgnoredViewsNote",
                            `含 ${number(profile.ignoredViewCount)} 次已忽略跳过不计入`,
                            number(profile.ignoredViewCount)
                        )}
                    </small>
                ) : null}
            </article>

            <article className="summary-card accent">
                <span>{ct("contribSavedForOthers", "累计为大家节省")}</span>
                <strong>{duration(totalSavedMs)}</strong>
                {today && today.savedMs !== null && today.savedMs >= defaults.todaySavedMs && (
                    <small>
                        {ct("contribTodayDeltaTime", `今日 +${duration(today.savedMs)}`, duration(today.savedMs))}
                    </small>
                )}
            </article>

            <article className="summary-card">
                <span>{ct("contribTotalSubmissions", "累计提交")}</span>
                <strong>
                    {number(totalSubmissions)} <small>{ct("contribUnitSegments", "个片段")}</small>
                </strong>
                {extended?.lifetime && extended.lifetime.skipSegments > 0 && (
                    <small>
                        {ct(
                            "contribUsedSkipSegmentsRatio",
                            `${number(extended.lifetime.usedSegments)} / ${number(extended.lifetime.skipSegments)} 个跳过片段被使用`,
                            [number(extended.lifetime.usedSegments), number(extended.lifetime.skipSegments)]
                        )}
                    </small>
                )}
                {extended && extended.todaySubmissions >= defaults.todaySubmissions ? (
                    <small>
                        {ct(
                            "contribTodayDeltaSubmissions",
                            `今日 +${number(extended.todaySubmissions)} 个片段`,
                            number(extended.todaySubmissions)
                        )}
                    </small>
                ) : !extended && profile.ignoredSegmentCount > 0 ? (
                    <small>
                        {ct(
                            "contribIgnoredSegmentsNote",
                            `另有 ${number(profile.ignoredSegmentCount)} 个片段被折叠/忽略`,
                            number(profile.ignoredSegmentCount)
                        )}
                    </small>
                ) : null}
            </article>

            <article className="summary-card local-card">
                <span>{ct("contribLocalSavedTitle", "自己已节省")}</span>
                <strong>{duration(Math.round(safeLocalMinutes * 60000))}</strong>
                <small>
                    {ct(
                        "contribLocalSkippedSummary",
                        `累计已跳过 ${number(safeLocalSkips)} 个片段`,
                        number(safeLocalSkips)
                    )}
                </small>
            </article>
        </section>
    );
}

export function CategoryBreakdownPanel({
    breakdown,
    categoryColors,
}: {
    breakdown: UserStatsBreakdown | null;
    categoryColors?: Record<string, PreviewBarOption>;
}) {
    const categories = Object.entries(breakdown?.categoryCount ?? {})
        .filter(([, count]) => count > 0)
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));

    const total = categories.reduce((sum, [, count]) => sum + count, 0);
    const maxCount = categories[0]?.[1] ?? 1;

    const actionEntries = ACTION_TYPES.map((action) => ({
        action,
        count: breakdown?.actionTypeCount?.[action] ?? 0,
    })).filter((entry) => entry.count > 0);

    return (
        <section className="panel category-panel category-breakdown">
            <div className="section-head">
                <h2>{ct("contribCategoryBreakdownTitle", "提交分类分布")}</h2>
                {total > 0 && (
                    <span className="section-meta">
                        {number(total)} {ct("contribUnitSegments", "个片段")}
                    </span>
                )}
            </div>

            {categories.length === 0 ? (
                <p className="empty-detail">{ct("contribCategoryEmpty", "暂无有效提交分类记录")}</p>
            ) : (
                <div className="category-bars">
                    {categories.map(([category, count]) => {
                        const pct = total > 0 ? Math.round((count / total) * 100) : 0;
                        const widthPct = maxCount > 0 ? Math.max(4, Math.round((count / maxCount) * 100)) : 0;
                        const color = categoryColors?.[category]?.color || "var(--accent)";
                        return (
                            <div className="category" key={category}>
                                <div>
                                    <strong>{shortCategoryName(category) || category}</strong>
                                    <span className="category-values">
                                        {ct("contribCategoryShare", `${number(count)} 个 · ${pct}%`, [
                                            number(count),
                                            String(pct),
                                        ])}
                                    </span>
                                </div>
                                <div className="bar">
                                    <i style={{ width: `${widthPct}%`, backgroundColor: color }} />
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}

            {actionEntries.length > 0 && (
                <div className="action-breakdown">
                    <span className="action-breakdown-label">
                        {ct("contribActionBreakdownLabel", "按动作类型")}
                    </span>
                    <div className="action-pills">
                        {actionEntries.map(({ action, count }) => (
                            <span className="action-pill" key={action}>
                                {defaultActionLabel(action)} <b>{number(count)}</b>
                            </span>
                        ))}
                    </div>
                </div>
            )}
        </section>
    );
}

export function AccountStandingPanel({
    profile,
    latestSegment,
    showLatestSegment,
}: {
    profile: UserProfileInfo;
    latestSegment: SegmentDetail | null;
    showLatestSegment: boolean;
}) {
    const permissionEntries = Object.entries(profile.permissions);
    const segmentUrl = latestSegment
        ? segmentVideoUrl(latestSegment.videoID, latestSegment.startTime, null)
        : null;

    const statusBadge = latestSegment
        ? latestSegment.hidden || latestSegment.shadowHidden || latestSegment.votes <= -2
            ? { className: "status-pill muted", label: ct("contribStatusHidden", "已隐藏") }
            : latestSegment.locked
              ? { className: "status-pill locked", label: ct("contribStatusLocked", "已锁定") }
              : { className: "status-pill active", label: ct("contribStatusVisible", "正常生效") }
        : null;

    return (
        <section className="panel standing-panel">
            {showLatestSegment && (
                <div className="latest-segment-block">
                    <div className="section-head">
                        <h2>{ct("contribLatestSubmissionTitle", "最近一次提交")}</h2>
                        {statusBadge && <span className={statusBadge.className}>{statusBadge.label}</span>}
                    </div>
                    {latestSegment ? (
                        <div className="latest-segment-card">
                            <div className="latest-segment-title">
                                {segmentUrl ? (
                                    <a href={segmentUrl} target="_blank" rel="noopener noreferrer">
                                        {latestSegment.videoID} ↗
                                    </a>
                                ) : (
                                    <span>{latestSegment.videoID}</span>
                                )}
                                <small>
                                    {shortCategoryName(latestSegment.category) || latestSegment.category} ·{" "}
                                    {defaultActionLabel(latestSegment.actionType)}
                                    {latestSegment.actionType !== "full"
                                        ? ` · ${segmentTime(latestSegment.startTime)}–${segmentTime(latestSegment.endTime)}`
                                        : ""}
                                </small>
                            </div>
                            <div className="latest-segment-meta">
                                <span>
                                    {ct(
                                        "contribLatestSkips",
                                        `跳过 ${number(latestSegment.views)} 次`,
                                        number(latestSegment.views)
                                    )}
                                </span>
                                <span>
                                    {ct(
                                        "contribLatestVotes",
                                        `投票 ${latestSegment.votes}`,
                                        String(latestSegment.votes)
                                    )}
                                </span>
                                {latestSegment.timeSubmitted > 0 && (
                                    <span>
                                        {new Date(latestSegment.timeSubmitted).toLocaleDateString(uiLocaleTag(), {
                                            timeZone: "Asia/Shanghai",
                                        })}
                                    </span>
                                )}
                            </div>
                        </div>
                    ) : (
                        <p className="empty-detail">
                            {ct(
                                "contribLatestSubmissionEmpty",
                                "还没有提交过片段。在 Bilibili 播放器点击「标记片段」即可参与贡献！"
                            )}
                        </p>
                    )}
                </div>
            )}

            <div className={showLatestSegment ? "standing-block with-divider" : "standing-block"}>
                <div className="section-head">
                    <h2>{ct("contribAccountStandingTitle", "账户状态与权限")}</h2>
                    <span className="reputation-pill">
                        {ct("contribReputationLabel", `声望 ${profile.reputation}`, String(profile.reputation))}
                    </span>
                </div>

                {profile.banned && (
                    <div className="standing-alert danger" role="alert">
                        {ct(
                            "contribBannedNotice",
                            "当前账户处于封禁或影子隐藏状态，部分新提交不会向其他用户展示。"
                        )}
                    </div>
                )}

                {profile.warnings > 0 && (
                    <div className="standing-alert warning" role="alert">
                        <strong>
                            {ct(
                                "contribWarningNotice",
                                `当前有 ${number(profile.warnings)} 条生效警告`,
                                number(profile.warnings)
                            )}
                        </strong>
                        {profile.warningReason && (
                            <small>
                                {ct(
                                    "contribWarningReasonPrefix",
                                    `原因：${profile.warningReason}`,
                                    profile.warningReason
                                )}
                            </small>
                        )}
                    </div>
                )}

                <div className="permissions-block">
                    <span className="permissions-title">
                        {ct("contribPermissionsTitle", "分类提交权限")}
                    </span>
                    {permissionEntries.length === 0 ? (
                        <p className="empty-detail">
                            {ct("contribPermissionsEmpty", "暂未返回细粒度权限信息")}
                        </p>
                    ) : (
                        <div className="permissions-grid">
                            {permissionEntries.map(([category, allowed]) => (
                                <span
                                    key={category}
                                    className={`perm-chip ${allowed ? "allowed" : "denied"}`}
                                >
                                    {shortCategoryName(category) || category}
                                </span>
                            ))}
                        </div>
                    )}
                </div>
            </div>
        </section>
    );
}
