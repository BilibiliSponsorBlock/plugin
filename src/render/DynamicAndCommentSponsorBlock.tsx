import Config from "../config";
import { waitForPageReady } from "../content/pageReadiness";
import { getPageLoaded } from "../content/state";
import { DynamicSponsorOption, DynamicSponsorSelection } from "../types";
import { addCleanupListener } from "../utils/cleanup";
import { createSBIconElement, insertSBIconDefinition, labelSponsorStyle } from "../utils/sponsorLabel";
import { matchSponsorRules } from "../utils/sponsorRegex";
import { getEffectiveSponsorRegexRules } from "../config/sponsorRegexOTA";

export { DynamicListener, CommentListener };

const pendingPageListeners = new Map<() => void, AbortController>();

function pageReadyFor(listener: () => void): boolean {
    if (getPageLoaded()) return true;
    if (!pendingPageListeners.has(listener)) {
        const controller = new AbortController();
        pendingPageListeners.set(listener, controller);
        addCleanupListener(() => controller.abort());
        void waitForPageReady(undefined, controller.signal).then(() => {
            pendingPageListeners.delete(listener);
            if (!controller.signal.aborted) listener();
        }).catch(() => pendingPageListeners.delete(listener));
    }
    return false;
}

let scanDynamics: (() => void) | null = null;

function DynamicListener() {
    if (!pageReadyFor(DynamicListener)) return;
    if (scanDynamics) {
        scanDynamics();
        return;
    }
    const scan = () => {
        if (document.hidden || !Config.config.dynamicAndCommentSponsorBlocker || !Config.config.dynamicSponsorBlock) return;
        for (const element of document.querySelectorAll<HTMLElement>(".bili-dyn-list__items > *")) {
            if (element.querySelector("#dynamicSponsorLabel")) continue;

            let category = isSponsor(element);
            const action = getCategorySelection(category)?.option;
            let matchedKeywords: string[] = [];
            let meetsKeywordThreshold = true;
            if (category === "dynamicSponsor_suspicion_sponsor") {
                const result = matchSponsorRules(
                    isDynamicSponsorSuspicionSponsor(element),
                    getEffectiveSponsorRegexRules(),
                    Config.config.dynamicAndCommentSponsorRegexFlags,
                    Config.config.dynamicAndCommentSponsorRegexPatternKeywordNumber
                );
                matchedKeywords = result.matches;
                meetsKeywordThreshold = result.matched;
                category = matchedKeywords.length > 0 ? "dynamicSponsor_suspicion_sponsor" : null;
            }
            if (category === null || action === DynamicSponsorOption.Disabled) continue;
            const showMatchedKeywords = category === "dynamicSponsor_suspicion_sponsor" &&
                Config.config.dynamicSponsorBlockerDebug;

            const upId = element.querySelector('.bili-dyn-item__avatar')?.getAttribute('bilisponsor-userid');
            const upIdOrigin = element?.querySelector('.dyn-orig-author__face')?.getAttribute('bilisponsor-userid');
            if ((!(Config.config.whitelistedChannels.some(ch => ch.id === upId) ||
                Config.config.whitelistedChannels?.some(ch => ch.id === upIdOrigin)) ||
                Config.config.dynamicAndCommentSponsorWhitelistedChannels) &&
                !(!Config.config.dynamicSpaceSponsorBlocker &&
                window.location.href.includes("space.bilibili.com"))
            ) {
                const title = element.querySelector<HTMLElement>('.bili-dyn-title__text');
                if (!title) continue;
                labelSponsorStyle({
                    id: "dynamicSponsorLabel",
                    anchor: title,
                    category,
                    subtitle: showMatchedKeywords
                        ? chrome.i18n.getMessage("DynamicSponsorMatch") + matchedKeywords.join(",")
                        : undefined,
                });
                if (action !== DynamicSponsorOption.Hide) continue;
                if (!meetsKeywordThreshold) continue;

                const bodyElement = element.querySelector('.bili-dyn-content') as HTMLElement;
                const actionButton = element.querySelectorAll<HTMLElement>('.bili-dyn-item__action')[2];
                if (bodyElement && actionButton) hideSponsorContent(bodyElement, actionButton);
            }
        }
    };
    scanDynamics = scan;
    const containsList = (node: Node) => node instanceof Element &&
        (node.matches(".bili-dyn-list__items") || !!node.querySelector(".bili-dyn-list__items"));
    const observer = new MutationObserver((records) => {
        // Lists can appear after login or be replaced by a feed filter. Existing
        // cards must also be scanned after hydration, without waiting for a click.
        if (records.some((record) => {
            const target = record.target instanceof Element ? record.target : record.target.parentElement;
            if (target?.closest("#dynamicSponsorLabel, #showDynamicSponsor")) return false;
            return !!target?.closest(".bili-dyn-list__items") ||
                [...record.addedNodes, ...record.removedNodes].some(containsList);
        })) scan();
    });
    observer.observe(document.documentElement, {
        childList: true, subtree: true, characterData: true,
        attributes: true, attributeFilter: ["bilisponsor-userid"],
    });
    document.addEventListener("visibilitychange", scan);
    addCleanupListener(() => {
        observer.disconnect();
        document.removeEventListener("visibilitychange", scan);
        scanDynamics = null;
    });
    scan();
}

let scanComments: (() => void) | null = null;
let commentCompensationScheduled = false;

function CommentListener() {
    if (!pageReadyFor(CommentListener)) return;
    if (scanComments) {
        scanComments();
        return;
    }

    const observers = new Map<HTMLElement, { shadow: ShadowRoot; observer: MutationObserver }>();
    const scan = () => {
        for (const [root, entry] of observers) {
            if (!root.isConnected) {
                entry.observer.disconnect();
                observers.delete(root);
            }
        }
        if (document.hidden || !Config.config.dynamicAndCommentSponsorBlocker || !Config.config.commentSponsorBlock) return;

        const observeComments = (host: HTMLElement) => {
            const shadow = host.shadowRoot;
            if (!shadow) return;
            if (observers.get(host)?.shadow !== shadow) {
                observers.get(host)?.observer.disconnect();
                const observer = new MutationObserver(scan);
                observer.observe(shadow, {
                    childList: true,
                    subtree: true,
                    attributes: true,
                    attributeFilter: ["data-type", "data-user-profile-id"],
                });
                observers.set(host, { shadow, observer });
            }
            // MutationObserver does not cross into nested shadow roots.
            for (const child of shadow.querySelectorAll<HTMLElement>(
                "bili-comment-thread-renderer, bili-comment-renderer, bili-rich-text, " +
                "bili-comment-user-info, bili-comment-action-buttons-renderer, " +
                "bili-comment-replies-renderer, bili-text-button"
            )) {
                observeComments(child);
            }
        };
        for (const root of document.querySelectorAll<HTMLElement>("bili-comments")) {
            if (!root.shadowRoot) continue;
            observeComments(root);
            SponsorComment(root);
        }
    };

    scanComments = scan;
    // Discover comment sections opened later or replaced along with their container.
    const pageObserver = new MutationObserver((mutations) => {
        const containsComments = (node: Node) => node instanceof Element &&
            (node.matches("bili-comments") || node.querySelector("bili-comments") !== null);
        if (mutations.some(({ addedNodes, removedNodes }) =>
            [...addedNodes, ...removedNodes].some(containsComments))) {
            scan();
        }
    });
    pageObserver.observe(document.documentElement, { childList: true, subtree: true });
    // Schedule at most one delayed scan per page, even if the listener is restarted.
    let timer: ReturnType<typeof setTimeout> | undefined;
    if (!commentCompensationScheduled) {
        commentCompensationScheduled = true;
        timer = setTimeout(scan, 5000);
    }
    document.addEventListener("visibilitychange", scan);
    addCleanupListener(() => {
        clearTimeout(timer);
        pageObserver.disconnect();
        document.removeEventListener("visibilitychange", scan);
        for (const { observer } of observers.values()) observer.disconnect();
        observers.clear();
        scanComments = null;
    });
    scan();
}

function getCategorySelection(category: string): DynamicSponsorSelection {
    for (const selection of Config.config.dynamicSponsorSelections) {
        if (selection.name === category) return selection;
    }
    return { name: category, option: DynamicSponsorOption.Disabled } as DynamicSponsorSelection;
}

function hideSponsorContent(content: HTMLElement, button: HTMLElement, inShadeRoot?: boolean) {
    if (inShadeRoot) {
        shadowRootButtonStyle(button);
        const root = button.getRootNode();
        insertSBIconDefinition(root instanceof ShadowRoot ? root : button);
    }

    content.style.display = 'none';

    const toggleButton = getButton();
    toggleButton.textContent = chrome.i18n.getMessage('dynamicSponsorShow');
    toggleButton.insertBefore(createSBIconElement(), toggleButton.firstChild);
    toggleButton.addEventListener('click', () => {
        const isHidden = content.style.display === 'none' || !content.style.height === null;

        if (isHidden) {
            content.style.display = 'block';
            content.style.overflow = 'hidden';
            content.style.height = '0px';
            content.offsetHeight;

            const targetHeight = content.scrollHeight;
            content.style.transition = 'height 0.5s ease-in-out';
            content.style.height = `${targetHeight}px`;
        } else {
            const targetHeight = content.scrollHeight;
            content.style.height = `${targetHeight}px`;
            content.offsetHeight;

            content.style.transition = 'height 0.5s ease-in-out';
            content.style.height = '0px';
        }
        content.addEventListener('transitionend', () => {
            if (isHidden) {
                content.style.height = '';
            } else {
                content.style.display = 'none';
                content.style.height = '';
            }
        }, { once: true });

        toggleButton.textContent = chrome.i18n.getMessage(isHidden ? 'dynamicSponsorHide' : 'dynamicSponsorShow');
        toggleButton.insertBefore(createSBIconElement(), toggleButton.firstChild);
    });

    button.parentNode!.insertBefore(toggleButton, button.nextSibling);
}

function isSponsor(element: HTMLElement) {
    const goodsElement = element?.querySelector('.bili-dyn-card-goods');
    const goodsElementOrigin = element?.querySelector('.bili-dyn-card-goods.hide-border');
    if (goodsElementOrigin) {
        return "dynamicSponsor_forward_sponsor";
    } else if (goodsElement) {
        return "dynamicSponsor_sponsor";
    } else {
        return "dynamicSponsor_suspicion_sponsor";
    }
}

function isDynamicSponsorSuspicionSponsor(element: HTMLElement) {
    const contentDivText = element?.querySelectorAll('.bili-rich-text__content span:not(.bili-dyn-item__interaction *)');
    const contentDivOpus = element?.querySelectorAll('.opus-paragraph-children span');
    const contentOpusTitle = element?.querySelectorAll('.dyn-card-opus__title');
    
    const content = [...contentOpusTitle, ...contentDivText, ...contentDivOpus];
    if (!content) return '';

    let combinedText = '';
    content.forEach(span => {
        combinedText += span.textContent;
    });
    return combinedText;
}

function shadowRootButtonStyle(element: HTMLElement) {
    const root = element.getRootNode();
    if (root instanceof ShadowRoot && root.querySelector("style[data-bsb-sponsor-button-style]")) return;

    const style = document.createElement('style');
    style.setAttribute("data-bsb-sponsor-button-style", "");
    style.textContent = `
            #showDynamicSponsor {
                border: none;
                background: transparent;
                cursor: pointer;
                padding: 0;
            }

            #showDynamicSponsor svg {
                margin-right: 4px;
                height: 1.2em;
                width: 1.2em;
                fill: var(--text2);
            }`;
    if (root instanceof ShadowRoot) {
        root.appendChild(style);
    } else {
        element.parentNode!.insertBefore(style, element.nextSibling);
    }
}

function getButton() {
    const toggleButton = document.createElement('button');
    toggleButton.id = 'showDynamicSponsor';
    toggleButton.className = 'bili-dyn-action';
    return toggleButton;
}

const expandedReplyThreads = new WeakSet<HTMLElement>();
const wiredReplyButtons = new WeakSet<HTMLButtonElement>();

function SponsorComment(root: HTMLElement) {
    const action = getCategorySelection("dynamicSponsor_sponsor")?.option;
    if (action === DynamicSponsorOption.Disabled) return;

    for (const thread of root.shadowRoot.querySelectorAll<HTMLElement>("bili-comment-thread-renderer")) {
        const comment = thread.shadowRoot?.querySelector("bili-comment-renderer");
        const shadow = comment?.shadowRoot;
        const richText = shadow?.querySelector("bili-rich-text")?.shadowRoot;
        if (!richText?.querySelector('a[data-type="goods"]')) continue;

        const avatar = shadow.querySelector("#user-avatar");
        // A delayed avatar must not cause a whitelisted author's comment to be hidden.
        if (Config.config.whitelistedChannels.length && !Config.config.dynamicAndCommentSponsorWhitelistedChannels) {
            const author = avatar?.getAttribute("data-user-profile-id");
            if (!author || Config.config.whitelistedChannels.some(ch => ch.id === author)) continue;
        }

        const userInfo = shadow.querySelector("bili-comment-user-info")?.shadowRoot;
        const labelAnchor = userInfo?.querySelector<HTMLElement>("#user-up, #user-level");
        if (labelAnchor && !userInfo.querySelector("#commentSponsorLabel")) {
            labelSponsorStyle({
                id: "commentSponsorLabel",
                anchor: labelAnchor,
                category: "dynamicSponsor_sponsor",
                size: "sm",
            });
        }

        if (action !== DynamicSponsorOption.Hide) continue;
        const content = shadow.querySelector<HTMLElement>("#content");
        const actions = shadow.querySelector("bili-comment-action-buttons-renderer")?.shadowRoot;
        const replyButton = actions?.querySelector<HTMLElement>("#reply");
        if (content && replyButton && !actions.querySelector("#showDynamicSponsor")) {
            hideSponsorContent(content, replyButton, true);
        }

        if (Config.config.commentSponsorReplyBlock && !expandedReplyThreads.has(thread)) {
            const repliesRoot = thread.shadowRoot.querySelector("bili-comment-replies-renderer")?.shadowRoot;
            if (!repliesRoot) continue;
            for (const reply of repliesRoot.querySelectorAll<HTMLElement>("bili-comment-reply-renderer")) {
                if (reply.style.display !== "none") reply.style.display = "none";
            }
            const expandButton = repliesRoot.querySelector("bili-text-button")?.shadowRoot?.querySelector("button");
            if (expandButton && !wiredReplyButtons.has(expandButton)) {
                wiredReplyButtons.add(expandButton);
                expandButton.addEventListener("click", () => {
                    expandedReplyThreads.add(thread);
                    for (const reply of repliesRoot.querySelectorAll<HTMLElement>("bili-comment-reply-renderer")) {
                        reply.style.display = "";
                    }
                }, { once: true });
            }
        }
    }
}
