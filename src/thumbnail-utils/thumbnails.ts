import Config from "../config";
import { getSegmentsByVideoID } from "../requests/segments";
import { getVideoLabel, getVideoLabels } from "../requests/videoLabels";
import { LabelBlock } from "../requests/type/requestType";
import { BVID, Category, HideFullVideoLabels, NewVideoID } from "../types";
import { waitFor } from "../utils/";
import { getBvIDFromURL } from "../utils/parseVideoID";
import { insertSBIconDefinition, isValidSponsorLabel, labelSponsorStyle } from "../utils/sponsorLabel";
import { getLabelAnchorSelector, getLinkAttribute, getLinkSelectors } from "./thumbnail-selectors";

export { insertSBIconDefinition };

async function getThumbnailVideoId(thumbnail: HTMLElement, containerType: string): Promise<BVID | null> {
    const links: HTMLAnchorElement[] = thumbnail.matches(getLinkSelectors(containerType))
        ? [thumbnail as HTMLAnchorElement]
        : [];
    links.push(
        ...Array.from(thumbnail.querySelectorAll(getLinkSelectors(containerType)) as NodeListOf<HTMLAnchorElement>)
    );
    const videoIDs = new Set(
        (
            await Promise.allSettled(
                links.map((link) => getBvIDFromURL(link.getAttribute(getLinkAttribute(containerType))))
            )
        )
            .filter((result) => result.status === "fulfilled")
            .map((result) => result.value)
            .filter((id) => !!id)
    );
    return videoIDs.size === 1 ? ([...videoIDs][0] as BVID) : null;
}

export async function labelThumbnails(thumbnails: HTMLElement[], containerType: string): Promise<void> {
    const labelsEnabled =
        !!Config.config?.fullVideoSegments &&
        Config.config?.fullVideoLabelsOnThumbnailsMode !== HideFullVideoLabels.Disabled;

    const ids = labelsEnabled
        ? await Promise.all(thumbnails.map((t) => getThumbnailVideoId(t as HTMLElement, containerType)))
        : [];
    for (let i = 0; i < thumbnails.length; i++) {
        const videoID = ids[i];
        if (videoID && thumbnails[i].isConnected) {
            bindThumbnailVideoId(thumbnails[i], videoID);
        }
    }
    const uniqueIds = [...new Set(ids.filter((id): id is BVID => !!id))];
    const labels = uniqueIds.length > 0 ? await getVideoLabels(uniqueIds) : ({} as LabelBlock);
    await Promise.all(
        thumbnails.map((t, i) => {
            const videoID = ids[i];
            if (videoID && t.getAttribute("data-bsb-bvid") !== videoID) return null;
            return labelThumbnail(t as HTMLElement, containerType, labels, videoID);
        })
    );
}

const labelingThumbnails = new Set<HTMLElement>();
const thumbnailsNeedingRerun = new WeakMap<HTMLElement, string>();
export async function labelThumbnail(
    thumbnail: HTMLElement,
    containerType: string,
    labels?: LabelBlock,
    knownBvId?: BVID | null
): Promise<HTMLElement | null> {
    if (labelingThumbnails.has(thumbnail)) {
        thumbnailsNeedingRerun.set(thumbnail, containerType);
        return null;
    }
    labelingThumbnails.add(thumbnail);

    try {
        return await labelThumbnailProcess(thumbnail, containerType, labels, knownBvId);
    } finally {
        labelingThumbnails.delete(thumbnail);
        const rerunContainerType = thumbnailsNeedingRerun.get(thumbnail);
        thumbnailsNeedingRerun.delete(thumbnail);
        if (rerunContainerType && thumbnail.isConnected) {
            void labelThumbnail(thumbnail, rerunContainerType).catch(() => undefined);
        }
    }
}

export async function labelThumbnailProcess(
    thumbnail: HTMLElement,
    containerType: string,
    labels?: LabelBlock,
    knownBvId?: BVID | null
): Promise<HTMLElement | null> {
    if (
        !Config.config?.fullVideoSegments ||
        Config.config?.fullVideoLabelsOnThumbnailsMode === HideFullVideoLabels.Disabled
    ) {
        hideThumbnailLabel(thumbnail);
        return null;
    }

    const videoID =
        knownBvId !== undefined ? knownBvId : await getThumbnailVideoId(thumbnail, containerType);
    if (!videoID) {
        // none or multiple video IDs found
        hideThumbnailLabel(thumbnail);
        return null;
    }

    bindThumbnailVideoId(thumbnail, videoID);

    const category: Category | null = labels
        ? (labels[videoID] ?? null)
        : await getVideoLabel(videoID);
    if (!thumbnail.isConnected || thumbnail.getAttribute("data-bsb-bvid") !== videoID) return null;
    if (!category) {
        hideThumbnailLabel(thumbnail);
        return null;
    }

    const existingLabel = getOldThumbnailLabel(thumbnail);
    const hasValidExisting = isValidSponsorLabel(existingLabel);
    let labelAnchor: Element | null = null;
    if (!hasValidExisting) {
        existingLabel?.remove();
        // try append after image element, exclude avatar in feed popup
        // wait until there is an anchor point, or the label might get inserted elsewhere and break the header
        labelAnchor =
            (await waitFor(() => thumbnail.querySelector(getLabelAnchorSelector(containerType)), 10000, 100).catch(
                () => null
            )) ?? thumbnail.lastElementChild;
        if (!labelAnchor?.parentNode || !thumbnail.isConnected || thumbnail.getAttribute("data-bsb-bvid") !== videoID) {
            return null;
        }
    }

    const previousCategory = hasValidExisting ? existingLabel.getAttribute("data-category") : null;
    const overlay = labelSponsorStyle({
        existingLabel: hasValidExisting ? existingLabel : null,
        anchor: labelAnchor as HTMLElement | null,
        position: containerType === "playerListPod" ? "before" : "after",
        className: "sponsorThumbnailLabel sponsorThumbnailLabelVisible",
        variant: "overlay",
        category,
        onCreate: (el) => {
            el.addEventListener("pointerenter", (e) => {
                e.stopPropagation();
                thumbnail.dispatchEvent(new PointerEvent("pointerleave", { bubbles: true }));
            });
            el.addEventListener("pointerleave", (e) => {
                e.stopPropagation();
                thumbnail.dispatchEvent(new PointerEvent("pointerenter", { bubbles: true }));
            });
        },
    });
    if (!overlay) return null;

    if (
        previousCategory !== category &&
        [
            HideFullVideoLabels.Hide,
            HideFullVideoLabels.BlurAlways,
            HideFullVideoLabels.BlurRevealOnHover,
            HideFullVideoLabels.SolidCover,
        ].includes(Config.config.fullVideoLabelsOnThumbnailsMode)
    ) {
        hideVideoCard(thumbnail, containerType);
    }

    return overlay;
}

function getOldThumbnailLabel(thumbnail: HTMLElement): HTMLElement | null {
    return thumbnail.querySelector<HTMLElement>(".sponsorThumbnailLabel");
}

function hideThumbnailLabel(thumbnail: HTMLElement): void {
    const oldLabel = getOldThumbnailLabel(thumbnail);
    if (oldLabel) {
        oldLabel.hidden = true;
        oldLabel.classList.remove("sponsorThumbnailLabelVisible");
        oldLabel.removeAttribute("data-category");
    }
}

const preloadSegments = (e: MouseEvent) => {
    const bvID = (e.currentTarget as HTMLElement).getAttribute("data-bsb-bvid") as BVID | null;
    if (bvID) getSegmentsByVideoID((bvID + "+") as NewVideoID);
};

function bindThumbnailVideoId(thumbnail: HTMLElement, videoID: BVID): void {
    // only add event listener once, preload segments when thumbnail is clicked
    if (thumbnail.getAttribute("data-bsb-bvid") !== videoID) {
        thumbnail.setAttribute("data-bsb-bvid", videoID);
        thumbnail.removeEventListener("click", preloadSegments);
        thumbnail.addEventListener("click", preloadSegments);
    }
}

function hideVideoCard(thumbnail: HTMLElement, containerType: string) {
    let card: HTMLElement;
    switch (containerType) {
        case "channelDynamic":
            card = thumbnail.parentNode.parentNode.parentNode.parentNode as HTMLElement;
            break;
        case "dynamic":
        case "spaceUpload":
            card = thumbnail.parentNode.parentNode.parentNode as HTMLElement;
            break;
        case "bewlybewlyMainPage":
            card = thumbnail.parentNode.parentNode as HTMLElement;
            break;
        case "mainPageRecommendation":
        case "search":
        case "spaceMain":
            card = thumbnail.parentNode as HTMLElement;
            break;
        case "dynamicPopup":
        case "favPopup":
        case "historyPopup":
        case "playerListPod":
        case "playerListPodVideo":
        case "listPlayerSideRecommendation":
        case "playerSideRecommendation":
        case "history":
        case "bilibiliGateMainPage":
            card = thumbnail;
            break;
    }

    if (
        [
            HideFullVideoLabels.BlurAlways,
            HideFullVideoLabels.BlurRevealOnHover,
            HideFullVideoLabels.SolidCover,
        ].includes(Config.config.fullVideoLabelsOnThumbnailsMode)
    ) {
        Blur(card);
    } else {
        Hide(card);
    }

    function Blur(card: HTMLElement) {
        if (!card || card.querySelector(".bsb-blur-mask")) return;

        const mask = document.createElement("div");
        mask.innerText = chrome.i18n.getMessage("fullVideoBlock");
        mask.className = "bsb-blur-mask";
        mask.style.cssText = `
        position: absolute;
        pointer-events: none;
        z-index: 99;
        opacity: 1;
        transition: all 0.5s ease;
        border-radius: 6px;
        inset: -0.1em;
        color: var(--text2);
        display: flex;
        align-items: center;
        justify-content: center;
        text-align: center;
        pointer-events: none;
        `;
        if (Config.config.fullVideoLabelsOnThumbnailsMode === HideFullVideoLabels.SolidCover) {
            mask.style.backgroundColor = "var(--graph_bg_regular)";
            mask.style.pointerEvents = "all";
        } else if (Config.config.fullVideoLabelsOnThumbnailsMode === HideFullVideoLabels.BlurAlways) {
            mask.style.backdropFilter = "blur(8px)";
            mask.style.pointerEvents = "all";
        } else {
            mask.style.backdropFilter = "blur(8px)";
        }

        card.style.position = "relative";
        card.appendChild(mask);

        const sourceLabel = card.querySelector(".sponsorThumbnailLabel");
        if (!sourceLabel) return;
        const label = sourceLabel.cloneNode(true) as HTMLElement;
        label.style.zIndex = "100";
        label.style.transition = "all 0.5s ease";
        label.style.position = "absolute";
        if (Config.config.fullVideoLabelsOnThumbnailsMode === HideFullVideoLabels.BlurRevealOnHover) {
            label.style.pointerEvents = "none";
        } else {
            label.style.pointerEvents = "all";
        }

        card.appendChild(label);

        if (Config.config.fullVideoLabelsOnThumbnailsMode === HideFullVideoLabels.BlurRevealOnHover) {
            card.addEventListener("mouseenter", () => {
                mask.style.opacity = "0";
                label.style.opacity = "0";
            });
            card.addEventListener("mouseleave", () => {
                mask.style.opacity = "1";
                label.style.opacity = "0.7";
            });
        }
    }

    function Hide(card: HTMLElement) {
        card.style.setProperty("display", "none", "important");
    }
}
