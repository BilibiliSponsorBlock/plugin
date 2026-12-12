import { getRuleRuntime } from "./skipRules/bridge";
import Config from "../config";
import SkipNotice, { SkipNoticeUpdate } from "../render/SkipNotice";
import { SponsorTime } from "../types";
import { getContentApp } from "./app";
import { CONTENT_EVENTS } from "./app/events";
import { contentState } from "./state";
import { getSkipNoticeContentContainer } from "./skipNoticeContentContainer";
import { SkipButtonControlBar } from "../js-components/skipButtonControlBar";
import type { PlayerUIReadySnapshot } from "./playerUi";

function getSkipButtonControlBar() {
    return getContentApp().ui.getState().skipButtonControlBar;
}

function setupSkipButtonControlBar(snapshot?: PlayerUIReadySnapshot): void {
    const { skipButtonControlBar } = getContentApp().ui.getState();
    if (!skipButtonControlBar) {
        const nextSkipButtonControlBar = new SkipButtonControlBar({
            skip: (segment) => void getContentApp().commands.execute("skip/reskip", { segment, forceSeek: true }),
            selectSegment: (UUID) => void getContentApp().commands.execute("segments/select", { UUID }),
        });
        getContentApp().ui.patchState({ skipButtonControlBar: nextSkipButtonControlBar });
    }

    if (snapshot) getSkipButtonControlBar()?.attachToPage(snapshot);
}

function selectNoticeTarget(preferred?: SkipNotice): void {
    const actionable = contentState.skipNotices.filter(notice => notice.actionable);
    const target = actionable.find(notice => notice.focused) ?? actionable.find(notice => notice.hovered) ?? preferred ?? actionable[actionable.length - 1]
        ?? (getSkipButtonControlBar()?.isEnabled() ? getSkipButtonControlBar() : null);
    if (target === contentState.activeSkipKeybindElement) return;
    contentState.activeSkipKeybindElement?.setShowKeybindHint(false);
    contentState.activeSkipKeybindElement = target;
    target?.setShowKeybindHint(target instanceof SkipNotice ? Config.config.skipKeybind != null : Config.config.skipToHighlightKeybind != null);
}

function removeSkipNotice(notice: SkipNotice): void {
    const index = contentState.skipNotices.indexOf(notice);
    if (index >= 0) contentState.skipNotices.splice(index, 1);
    if (contentState.activeSkipKeybindElement === notice) selectNoticeTarget();
}

function closeAdvanceSkipNotices(): void {
    for (const notice of [...contentState.skipNotices]) if (notice.upcoming) notice.close();
}

function closeSkipNotices(includeAdvance = false, dismiss = false): void {
    for (const notice of [...contentState.skipNotices]) {
        if (!includeAdvance && notice.upcoming) continue;
        if (dismiss) getRuleRuntime().action({ kind: "dismiss", id: notice.segments[0].UUID });
        notice.close();
    }
}

function dontShowNoticeAgain(): void {
    Config.config.dontShowNotice = true;
    closeSkipNotices(true);
}

function showNotice(update: SkipNoticeUpdate): void {
    const { segments: skippingSegments, autoSkip, upcoming, ruleCard } = update;
    if (skippingSegments.length > 1) {
        for (const segment of [...skippingSegments].sort((a, b) => a.segment[0] - b.segment[0])) {
            showNotice({ ...update, segments: [segment] });
        }
        return;
    }
    const existing = contentState.skipNotices.find(notice => !notice.closed && notice.isCurrentVideo() &&
        (notice.sameNotice(skippingSegments) || (!upcoming && notice.upcoming && notice.contains(skippingSegments))));
    if (existing && existing.upcoming === upcoming && existing.props.autoSkip === autoSkip && JSON.stringify(existing.props.ruleCard) === JSON.stringify(ruleCard)) return;
    if (existing) {
        existing.update(update);
        selectNoticeTarget(existing);
        return;
    }
    const notice = new SkipNotice(update, getSkipNoticeContentContainer, removeSkipNotice, () => selectNoticeTarget());
    if (notice.closed) return;
    contentState.skipNotices.push(notice);
    selectNoticeTarget(notice);
}

function applySkipButtonState(enabled: boolean, segment: SponsorTime | null): void {
    if (!enabled || !segment) {
        const skipButtonControlBar = getSkipButtonControlBar();
        skipButtonControlBar?.disable();
        if (skipButtonControlBar && contentState.activeSkipKeybindElement === skipButtonControlBar) {
            selectNoticeTarget();
        }
        return;
    }

    // State can arrive before hydration or the control hosts. Keep it on the
    // detached instance; the shared readiness event handles mounting later.
    setupSkipButtonControlBar();
    const skipButtonControlBar = getSkipButtonControlBar();
    skipButtonControlBar.enable(segment);
    if (!skipButtonControlBar.isEnabled()) {
        if (contentState.activeSkipKeybindElement === skipButtonControlBar) selectNoticeTarget();
        return;
    }
    skipButtonControlBar.setShowKeybindHint(Config.config.skipToHighlightKeybind != null);
    contentState.activeSkipKeybindElement?.setShowKeybindHint(false);
    contentState.activeSkipKeybindElement = skipButtonControlBar;
}

export function registerSkipUIManager(): void {
    const app = getContentApp();
    app.bus.on(CONTENT_EVENTS.PLAYER_UI_READY, ({ snapshot }) => setupSkipButtonControlBar(snapshot));

    app.commands.register("skip/closeNotices", ({ includeAdvance, dismiss }) => closeSkipNotices(includeAdvance, dismiss));
    app.commands.register("skip/dontShowNoticeAgain", () => dontShowNoticeAgain());

    app.bus.on(CONTENT_EVENTS.SKIP_NOTICE_REQUESTED, ({ noticeKind, skippingSegments, autoSkip, ruleCard, noticeClock }) => {
        const upcoming = noticeKind === "advance";
        if (Config.config.dontShowNotice || (upcoming && (!Config.config.advanceSkipNotice || Config.config.skipNoticeDurationBefore <= 0))) return;
        showNotice({ segments: skippingSegments, autoSkip, upcoming, ruleCard, noticeClock });
    });

    app.bus.on(CONTENT_EVENTS.CONFIG_CHANGED, ({ changes }) => {
        if ("dontShowNotice" in changes && Config.config.dontShowNotice) {
            closeSkipNotices(true);
        } else if (("advanceSkipNotice" in changes || "skipNoticeDurationBefore" in changes) &&
            (!Config.config.advanceSkipNotice || Config.config.skipNoticeDurationBefore <= 0) ||
            ("disableSkipping" in changes && Config.config.disableSkipping)) {
            closeAdvanceSkipNotices();
        }
    });

    app.bus.on(CONTENT_EVENTS.SKIP_BUTTON_STATE_CHANGED, ({ enabled, segment }) => {
        applySkipButtonState(enabled, segment);
    });
}
