import { getCategoryRecordKey } from "../config/categoryGroups";
import { Category } from "../types";
import { categoryDisplayName } from "./categoryUtils";

export const SPONSOR_LABEL_BASE_CLASS = "bsbSponsorLabel";
const SHADOW_LABEL_STYLE_ATTR = "data-bsb-sponsor-label-style";
const ICON_DEFINITION_ATTR = "data-bsb-icon-definition";

export type SponsorLabelVariant = "inline" | "overlay";
export type SponsorLabelSize = "sm" | "md";

export interface SponsorLabelOptions {
    /** Target element to mount relative to when creating a new label. */
    anchor?: HTMLElement | null;
    /** Existing label element to update in-place instead of creating a new one. */
    existingLabel?: HTMLElement | null;
    /** Mount position relative to anchor. Defaults to "after". */
    position?: "before" | "after";
    /** Optional DOM id for caller identification. */
    id?: string;
    /** Optional extra space-separated CSS classes. */
    className?: string;
    /** Visual layout variant. Defaults to "inline". */
    variant?: SponsorLabelVariant;
    /** Size preset. Defaults to "md". */
    size?: SponsorLabelSize;
    category: string;
    subtitle?: string;
    /** Optional callback invoked only when a new label element is created. */
    onCreate?: (label: HTMLElement) => void;
}

export function createSBIconElement(): SVGSVGElement {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 565.15 568");
    const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
    use.setAttribute("href", "#SponsorBlockIcon");
    svg.appendChild(use);
    return svg;
}

export function insertSBIconDefinition(element: HTMLElement | ShadowRoot = document.body): void {
    if (!element || element.querySelector(`[${ICON_DEFINITION_ATTR}]`)) return;

    const container = document.createElement("span");
    container.setAttribute(ICON_DEFINITION_ATTR, "");

    container.innerHTML = `
        <svg viewBox="0 0 565.15 568" style="display: none">
        <defs>
            <g id="SponsorBlockIcon">
            <path d="M282.58,568a65,65,0,0,1-34.14-9.66C95.41,463.94,2.54,300.46,0,121A64.91,64.91,0,0,1,34,62.91a522.56,522.56,0,0,1,497.16,0,64.91,64.91,0,0,1,34,58.12c-2.53,179.43-95.4,342.91-248.42,437.3A65,65,0,0,1,282.58,568Zm0-548.31A502.24,502.24,0,0,0,43.4,80.22a45.27,45.27,0,0,0-23.7,40.53c2.44,172.67,91.81,330,239.07,420.83a46.19,46.19,0,0,0,47.61,0C453.64,450.73,543,293.42,545.45,120.75a45.26,45.26,0,0,0-23.7-40.54A502.26,502.26,0,0,0,282.58,19.69Z"/>
            <path d="M 284.70508 42.693359 A 479.9 479.9 0 0 0 54.369141 100.41992 A 22.53 22.53 0 0 0 42.669922 120.41992 C 45.069922 290.25992 135.67008 438.63977 270.83008 522.00977 A 22.48 22.48 0 0 0 294.32031 522.00977 C 429.48031 438.63977 520.08047 290.25992 522.48047 120.41992 A 22.53 22.53 0 0 0 510.7793 100.41992 A 479.9 479.9 0 0 0 284.70508 42.693359 z M 220.41016 145.74023 L 411.2793 255.93945 L 220.41016 366.14062 L 220.41016 145.74023 z "/>
            </g>
        </defs>
        </svg>`;
    element.appendChild(container);
}

let sharedStyleSheet: CSSStyleSheet | null = null;
let sharedStyleSheetPromise: Promise<CSSStyleSheet | null> | null = null;

function getContentStylesheetUrl(): string | undefined {
    return typeof chrome !== "undefined" ? chrome.runtime?.getURL?.("content.css") : undefined;
}

function canUseAdoptedStyleSheets(root: ShadowRoot): boolean {
    return (
        root.ownerDocument === document &&
        typeof CSSStyleSheet !== "undefined" &&
        typeof CSSStyleSheet.prototype.replaceSync === "function" &&
        "adoptedStyleSheets" in root
    );
}

function waitForStylesheetLink(link: HTMLLinkElement): Promise<void> {
    return new Promise<void>((resolve) => {
        link.addEventListener("load", () => resolve(), { once: true });
        link.addEventListener("error", () => resolve(), { once: true });
    });
}

function loadSharedStyleSheet(href: string): Promise<CSSStyleSheet | null> {
    if (sharedStyleSheet) return Promise.resolve(sharedStyleSheet);
    if (!sharedStyleSheetPromise) {
        if (typeof fetch !== "function" || typeof CSSStyleSheet === "undefined") {
            return Promise.resolve(null);
        }
        sharedStyleSheetPromise = fetch(href)
            .then((res) => {
                if (!res.ok) throw new Error(`Failed to fetch stylesheet: ${res.status}`);
                return res.text();
            })
            .then((css) => {
                const sheet = new CSSStyleSheet();
                sheet.replaceSync(css);
                sharedStyleSheet = sheet;
                return sheet;
            })
            .catch(() => {
                sharedStyleSheetPromise = null;
                return null;
            });
    }
    return sharedStyleSheetPromise;
}

function adoptStyleSheet(root: ShadowRoot, sheet: CSSStyleSheet): void {
    if (!root.adoptedStyleSheets.includes(sheet)) {
        root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
    }
}

function findExistingStylesheetLink(root: ShadowRoot, href?: string): HTMLLinkElement | undefined {
    const links = root.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]');
    for (const link of links) {
        if (link.hasAttribute(SHADOW_LABEL_STYLE_ATTR)) return link;
        if (href && (link.href === href || link.getAttribute("href") === href)) return link;
    }
    return undefined;
}

function ensureShadowRootLabelStyle(root: ShadowRoot): Promise<void> | null {
    const href = getContentStylesheetUrl();
    const existingLink = findExistingStylesheetLink(root, href);
    if (existingLink) {
        return existingLink.sheet ? null : waitForStylesheetLink(existingLink);
    }

    if (canUseAdoptedStyleSheets(root)) {
        if (sharedStyleSheet) {
            adoptStyleSheet(root, sharedStyleSheet);
            return null;
        }
        if (href && typeof fetch === "function") {
            return loadSharedStyleSheet(href).then((sheet) => {
                if (sheet) adoptStyleSheet(root, sheet);
            });
        }
    }

    if (!href) return null;
    const stylesheet = document.createElement("link");
    stylesheet.rel = "stylesheet";
    stylesheet.href = href;
    stylesheet.setAttribute(SHADOW_LABEL_STYLE_ATTR, "");
    const ready = waitForStylesheetLink(stylesheet);
    root.appendChild(stylesheet);
    return ready;
}

function ensureLabelAssets(referenceNode: HTMLElement): Promise<void> | null {
    const root = referenceNode.getRootNode();
    if (root instanceof ShadowRoot) {
        insertSBIconDefinition(root);
        return ensureShadowRootLabelStyle(root);
    }
    insertSBIconDefinition(referenceNode.ownerDocument?.body ?? document.body);
    return null;
}

function applyClasses(element: HTMLElement, className?: string): void {
    element.classList.add(SPONSOR_LABEL_BASE_CLASS);
    if (!className) return;
    for (const token of className.split(/\s+/)) {
        if (token) element.classList.add(token);
    }
}

function setOptionalAttribute(element: HTMLElement, name: string, value: string | undefined): void {
    if (value) {
        element.setAttribute(name, value);
    } else {
        element.removeAttribute(name);
    }
}

function ensureTextGroup(label: HTMLElement): { group: HTMLElement; title: HTMLElement } {
    let group = label.querySelector<HTMLElement>(".Text-Group");
    if (!group) {
        group = document.createElement("div");
        group.className = "Text-Group";
        label.appendChild(group);
    }
    let title = group.querySelector<HTMLElement>(".Label");
    if (!title) {
        title = document.createElement("span");
        title.className = "Label";
        group.prepend(title);
    }
    return { group, title };
}

export function isValidSponsorLabel(element: Element | null | undefined): boolean {
    return Boolean(
        element instanceof HTMLElement &&
        element.querySelector("svg") &&
        element.querySelector(".Text-Group .Label")
    );
}

export function labelSponsorStyle(options: SponsorLabelOptions): HTMLElement | null {
    const {
        anchor,
        existingLabel,
        position = "after",
        id,
        className,
        variant = "inline",
        size = "md",
        category,
        subtitle,
        onCreate,
    } = options;

    const referenceNode = existingLabel ?? anchor;
    if (!referenceNode) return null;

    let label: HTMLElement;
    let isNew = false;
    let styleReady: Promise<void> | null = null;

    if (existingLabel) {
        label = existingLabel;
        if (!label.querySelector("svg")) {
            label.prepend(createSBIconElement());
        }
    } else {
        if (!anchor?.parentNode) return null;
        styleReady = ensureLabelAssets(anchor);

        label = document.createElement("div");
        if (id) label.id = id;
        if (styleReady) label.style.display = "none";
        label.appendChild(createSBIconElement());

        const group = document.createElement("div");
        group.className = "Text-Group";
        const text = document.createElement("span");
        text.className = "Label";
        group.appendChild(text);
        label.appendChild(group);
        isNew = true;
    }

    if (id && label.id !== id) label.id = id;
    applyClasses(label, className);
    setOptionalAttribute(label, "data-bsb-variant", variant !== "inline" ? variant : undefined);
    setOptionalAttribute(label, "data-bsb-size", size !== "md" ? size : undefined);
    label.hidden = false;

    const { group, title: titleElement } = ensureTextGroup(label);

    if (label.getAttribute("data-category") !== category) {
        const colorKey = getCategoryRecordKey(category);
        label.setAttribute("data-category", category);
        label.style.setProperty(
            "--category-color",
            `var(--sb-category-preview-${colorKey}, var(--sb-category-${colorKey}))`
        );
        label.style.setProperty(
            "--category-text-color",
            `var(--sb-category-text-preview-${colorKey}, var(--sb-category-text-${colorKey}))`
        );
    }

    const titleText = categoryDisplayName(category as Category);
    if (titleElement.textContent !== titleText) {
        titleElement.textContent = titleText;
    }

    const existingSubtitle = group.querySelector<HTMLElement>(".Subtitle");
    if (subtitle) {
        const subtitleElement = existingSubtitle ?? document.createElement("span");
        subtitleElement.className = "Subtitle";
        if (subtitleElement.textContent !== subtitle) {
            subtitleElement.textContent = subtitle;
        }
        if (!existingSubtitle) group.appendChild(subtitleElement);
    } else if (existingSubtitle) {
        existingSubtitle.remove();
    }

    if (isNew && anchor) {
        onCreate?.(label);
        if (position === "before") {
            anchor.before(label);
        } else {
            anchor.after(label);
        }
        if (styleReady) {
            void styleReady.finally(() => {
                label.style.removeProperty("display");
            });
        }
    }

    return label;
}
