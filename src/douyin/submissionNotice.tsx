import * as React from "react";
import { createRoot, Root } from "react-dom/client";
import compileConfig from "../../config.json";
import NoticeComponent from "../components/NoticeComponent";
import type { Category } from "../types";
import { categoryDisplayName, DEFAULT_CATEGORY } from "../utils/categoryUtils";
import { getFormattedTime } from "../utils/formating";
import { PreviewState } from "./submissionPreview";

const idSuffix = "DouyinSubmissionNotice";
const stylesheetFiles = ["content.css", "shared.css"];
let sharedStyles: Promise<string> | undefined;
const previewMessages: Record<PreviewState, string> = {
    required: "请先完整预览一次片段的跳过效果，再提交。",
    playing: "正在预览跳过效果…",
    interrupted: "预览已中断，请重新预览。",
    complete: "预览完成，可以提交。",
};

interface SubmissionState {
    segment: [number, number];
    categories: Category[];
    category: Category | null;
    preview: PreviewState;
    submitting: boolean;
    error: string | null;
}

interface SubmissionActions {
    selectCategory: (value: string) => void;
    preview: () => void;
    submit: (event: MouseEvent) => void;
    clear: () => void;
    close: () => void;
}

function CategoryPicker({ categories, category, submitting, selectCategory }:
    Pick<SubmissionState, "categories" | "category" | "submitting"> & Pick<SubmissionActions, "selectCategory">) {
    const [expanded, setExpanded] = React.useState(false);
    const trigger = React.useRef<HTMLButtonElement>(null);
    const disabled = submitting || categories.length === 0;
    const open = expanded && !disabled;
    const label = chrome.i18n.getMessage(DEFAULT_CATEGORY);

    function closeMenu(): void {
        setExpanded(false);
        trigger.current?.focus({ preventScroll: true });
    }

    return (
        <div className="douyin-category" onBlur={(event) => {
            if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setExpanded(false);
        }} onKeyDown={(event) => {
            if (event.key !== "Escape" || !open) return;
            event.preventDefault();
            event.stopPropagation();
            closeMenu();
        }}>
            <button type="button" ref={trigger} className="sponsorTimeEditSelector sponsorTimeCategories"
                disabled={disabled} aria-expanded={open} aria-controls="douyinCategories"
                onClick={() => setExpanded(!open)}>
                {category ? categoryDisplayName(category) || category : categories.length ? label : "节点暂无可选分类"}
                <span aria-hidden="true">▾</span>
            </button>
            <div id="douyinCategories" className="douyin-category-options" role="group" aria-label={label} hidden={!open}>
                {categories.map((option) => (
                    <button type="button" key={option} data-category={option} aria-pressed={category === option}
                        onClick={() => { selectCategory(option); closeMenu(); }}>
                        {categoryDisplayName(option) || option}
                    </button>
                ))}
            </div>
        </div>
    );
}

export function createDouyinSubmissionNotice(player: HTMLElement, actions: SubmissionActions) {
    const doc = player.ownerDocument;
    const host = doc.createElement("div");
    host.setAttribute("data-bsb-douyin-submission", "");
    const shadow = host.attachShadow({ mode: "open" });
    const baseStyle = doc.createElement("style");
    const stylesheetURLs = stylesheetFiles.map((file) => chrome.runtime.getURL(file));
    baseStyle.textContent = stylesheetURLs.map((url) => `@import url("${url}");`).join("\n");
    sharedStyles ??= Promise.all(stylesheetURLs.map((url) => fetch(url).then((response) => response.text())))
        .then((styles) => styles.join("\n"));
    void sharedStyles.then((css) => { baseStyle.textContent = css; }).catch(() => undefined);
    const style = doc.createElement("style");
    style.textContent = `
        :host {
            position: absolute; inset: 0; z-index: 20; pointer-events: none;
            --sb-dark-outline: rgba(6, 80, 111, .9);
        }
        #submissionNoticeContainer { position: relative; height: 100%; }
        .sponsorSkipNoticeParent {
            pointer-events: auto; width: max-content; max-width: calc(100% - 32px);
            font: 14px/1.4 system-ui, sans-serif;
        }
        .sponsorSkipNoticeFirstRow .noticeLeftIcon { padding-right: 22px; }
        @supports (-moz-appearance: none) {
            /* Occlude Firefox's video overlay so its Picture-in-Picture toggle can't intercept clicks. */
            .sponsorSkipNoticeTableContainer { background-color: #1c1c1c; }
        }
        .sponsorTimeMessagesRow { max-height: min(300px, 40vh); }
        .segment { text-align: center; }
        .douyin-category .sponsorTimeCategories {
            display: inline-flex; align-items: center; justify-content: space-between; gap: 12px;
            border-style: solid; font: inherit; cursor: pointer;
        }
        .douyin-category-options {
            max-height: min(140px, 24vh); overflow: auto; text-align: left;
            background: #1c1c1c; border: 1px solid var(--sb-dark-outline); border-radius: 4px;
        }
        .douyin-category-options button {
            display: block; width: 100%; text-align: left; padding: 4px 8px; border: 0;
            color: inherit; background: transparent; font: inherit; cursor: pointer;
        }
        .douyin-category-options button:hover, .douyin-category-options button[aria-pressed="true"] {
            background: #164359;
        }
        .sponsorTimeEditButton {
            color: inherit; background: transparent; border: 0; padding: 0;
        }
        button:disabled { opacity: .5; cursor: default; }
        .sponsorSkipNoticeButton:disabled:hover { background: none; }
        .review-status { margin: 8px 0 0; font-size: 12px; overflow-wrap: anywhere; }
    `;
    const mount = doc.createElement("div");
    mount.id = "submissionNoticeContainer";
    mount.setAttribute("role", "dialog");
    mount.setAttribute("aria-labelledby", "sponsorSkipMessage" + idSuffix);
    shadow.append(baseStyle, style, mount);
    for (const eventType of ["pointerdown", "mousedown", "click"]) {
        host.addEventListener(eventType, (event) => event.stopPropagation());
    }
    host.addEventListener("keydown", (event) => {
        event.stopPropagation();
        if (event.key === "Escape") actions.close();
    });

    let root: Root | null = null;
    const message = (key: string) => chrome.i18n.getMessage(key);

    return {
        get open() { return root !== null; },
        mount(): void {
            if (root && host.parentElement !== player) player.prepend(host);
        },
        render({ segment: [start, end], categories, category, preview, submitting, error }: SubmissionState): void {
            if (!root) {
                player.prepend(host);
                root = createRoot(mount);
            }
            root.render(
                <NoticeComponent noticeTitle={message("confirmNoticeTitle")} idSuffix={idSuffix}
                    closeListener={actions.close} zIndex={5000} maxCountdownTime={() => 0}>
                    <tr className="sponsorTimeMessagesRow" onMouseDown={(event) => event.stopPropagation()}>
                        <td className="segment" style={{ width: "100%" }}>
                            <div className="sponsorTimeDisplay">{getFormattedTime(start, true)} – {getFormattedTime(end, true)}</div>
                            <CategoryPicker categories={categories} category={category} submitting={submitting}
                                selectCategory={actions.selectCategory} />
                            <div style={{ marginTop: "8px" }}>
                                <button className="sponsorTimeEditButton" type="button" onClick={actions.clear} disabled={submitting}>
                                    {message("delete")}
                                </button>
                                <button className="sponsorTimeEditButton" type="button" onClick={actions.preview}
                                    disabled={submitting || preview === "playing"}>
                                    {message("preview")}
                                </button>
                            </div>
                            <p className="review-status" role="status">
                                {submitting ? "正在提交标记…" : error ??
                                    (preview === "complete" && !category ? "预览完成，请选择片段分类。" : previewMessages[preview])}
                            </p>
                        </td>
                    </tr>
                    <tr>
                        <td className="sponsorSkipNoticeRightSection" style={{ position: "relative" }}>
                            <button className="sponsorSkipObject sponsorSkipNoticeButton sponsorSkipNoticeRightButton" type="button"
                                onClick={() => window.open(compileConfig.wikiLinks.guidelines, "_blank", "noopener,noreferrer")}>
                                {message("guidelines")}
                            </button>
                            <button className="sponsorSkipObject sponsorSkipNoticeButton sponsorSkipNoticeRightButton" type="button"
                                onClick={(event) => actions.submit(event.nativeEvent)}
                                disabled={submitting || !category || preview !== "complete"}>
                                {message("submit")}
                            </button>
                        </td>
                    </tr>
                </NoticeComponent>
            );
        },
        close(): void {
            root?.unmount();
            root = null;
            host.remove();
        },
    };
}
