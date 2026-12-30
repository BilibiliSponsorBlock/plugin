/** @jest-environment jsdom */
import type * as SponsorLabelModule from "../src/utils/sponsorLabel";

const CONTENT_CSS_URL = "chrome-extension://test-id/content.css";

let sponsorLabel: typeof SponsorLabelModule;
let fetchMock: jest.Mock;
const originalCSSStyleSheet = global.CSSStyleSheet;
const originalFetch = global.fetch;

class MockCSSStyleSheet {
    cssText = "";

    replaceSync(text: string): void {
        this.cssText = text;
    }
}

function createShadowHost(withAdoptedStyleSheets = false): {
    host: HTMLDivElement;
    shadow: ShadowRoot;
    anchor: HTMLSpanElement;
} {
    const host = document.createElement("div");
    const shadow = host.attachShadow({ mode: "open" });
    if (withAdoptedStyleSheets) {
        Object.defineProperty(shadow, "adoptedStyleSheets", {
            configurable: true,
            writable: true,
            value: [],
        });
    }
    const anchor = document.createElement("span");
    shadow.appendChild(anchor);
    document.body.appendChild(host);
    return { host, shadow, anchor };
}

async function flushMicrotasks(): Promise<void> {
    for (let i = 0; i < 6; i++) {
        await Promise.resolve();
    }
}

async function loadModule(): Promise<typeof SponsorLabelModule> {
    jest.resetModules();
    return import("../src/utils/sponsorLabel");
}

beforeEach(async () => {
    document.body.replaceChildren();
    fetchMock = jest.fn(async () => ({
        ok: true,
        status: 200,
        text: async () => ".bsbSponsorLabel { display: flex; }",
    }));
    global.fetch = fetchMock as unknown as typeof fetch;
    (global as unknown as { chrome: unknown }).chrome = {
        i18n: { getMessage: (key: string) => key },
        runtime: { getURL: (path: string) => `chrome-extension://test-id/${path}` },
    };
    (global as unknown as { CSSStyleSheet: unknown }).CSSStyleSheet = MockCSSStyleSheet;
    sponsorLabel = await loadModule();
});

afterEach(() => {
    jest.clearAllMocks();
    document.body.replaceChildren();
    global.CSSStyleSheet = originalCSSStyleSheet;
    global.fetch = originalFetch;
});

describe("lazy content.css loading", () => {
    test("does not fetch content.css on module import or for light DOM labels", () => {
        expect(fetchMock).not.toHaveBeenCalled();

        const container = document.createElement("div");
        const anchor = document.createElement("span");
        container.appendChild(anchor);
        document.body.appendChild(container);

        const label = sponsorLabel.labelSponsorStyle({
            anchor,
            category: "dynamicSponsor_sponsor",
        });

        expect(label).not.toBeNull();
        expect(fetchMock).not.toHaveBeenCalled();
        expect(document.body.querySelectorAll("[data-bsb-icon-definition]")).toHaveLength(1);
    });

    test("reuses an already loaded stylesheet link in a ShadowRoot without fetching", () => {
        const { shadow, anchor } = createShadowHost(true);
        const link = document.createElement("link");
        link.rel = "stylesheet";
        link.href = CONTENT_CSS_URL;
        Object.defineProperty(link, "sheet", { configurable: true, value: {} });
        shadow.appendChild(link);

        const label = sponsorLabel.labelSponsorStyle({
            anchor,
            category: "sponsor",
            variant: "overlay",
        });

        expect(label).not.toBeNull();
        expect(label.style.display).toBe("");
        expect(fetchMock).not.toHaveBeenCalled();
        expect((shadow as unknown as { adoptedStyleSheets: unknown[] }).adoptedStyleSheets).toHaveLength(0);
    });

    test("waits on a pending stylesheet link in a ShadowRoot without fetching content.css", async () => {
        const { shadow, anchor } = createShadowHost(true);
        const link = document.createElement("link");
        link.rel = "stylesheet";
        link.href = CONTENT_CSS_URL;
        Object.defineProperty(link, "sheet", { configurable: true, value: null });
        shadow.appendChild(link);

        const label = sponsorLabel.labelSponsorStyle({
            anchor,
            category: "sponsor",
            variant: "overlay",
        });

        expect(label).not.toBeNull();
        expect(label.style.display).toBe("none");
        expect(fetchMock).not.toHaveBeenCalled();
        expect(shadow.querySelectorAll('link[rel="stylesheet"]')).toHaveLength(1);

        link.dispatchEvent(new Event("load"));
        await flushMicrotasks();

        expect(label.style.display).toBe("");
        expect(fetchMock).not.toHaveBeenCalled();
    });

    test("lazily fetches content.css once, shares it across ShadowRoots, and adopts synchronously after caching", async () => {
        let resolveFetch!: (value: { ok: boolean; status: number; text: () => Promise<string> }) => void;
        fetchMock.mockImplementationOnce(
            () =>
                new Promise((resolve) => {
                    resolveFetch = resolve;
                })
        );

        const first = createShadowHost(true);
        const second = createShadowHost(true);

        const label1 = sponsorLabel.labelSponsorStyle({
            anchor: first.anchor,
            category: "dynamicSponsor_sponsor",
            size: "sm",
        });
        const label2 = sponsorLabel.labelSponsorStyle({
            anchor: second.anchor,
            category: "dynamicSponsor_sponsor",
            size: "sm",
        });

        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(fetchMock).toHaveBeenCalledWith(CONTENT_CSS_URL);
        expect(label1.style.display).toBe("none");
        expect(label2.style.display).toBe("none");

        resolveFetch({
            ok: true,
            status: 200,
            text: async () => ".bsbSponsorLabel { display: flex; }",
        });
        await flushMicrotasks();

        expect(label1.style.display).toBe("");
        expect(label2.style.display).toBe("");
        const sheets1 = (first.shadow as unknown as { adoptedStyleSheets: MockCSSStyleSheet[] }).adoptedStyleSheets;
        const sheets2 = (second.shadow as unknown as { adoptedStyleSheets: MockCSSStyleSheet[] }).adoptedStyleSheets;
        expect(sheets1).toHaveLength(1);
        expect(sheets2).toHaveLength(1);
        expect(sheets1[0]).toBe(sheets2[0]);
        expect(sheets1[0].cssText).toBe(".bsbSponsorLabel { display: flex; }");

        const third = createShadowHost(true);
        const label3 = sponsorLabel.labelSponsorStyle({
            anchor: third.anchor,
            category: "dynamicSponsor_sponsor",
        });

        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(label3.style.display).toBe("");
        const sheets3 = (third.shadow as unknown as { adoptedStyleSheets: MockCSSStyleSheet[] }).adoptedStyleSheets;
        expect(sheets3).toEqual([sheets1[0]]);
    });

    test("retries lazy stylesheet fetch after a failed response and still reveals the label", async () => {
        fetchMock
            .mockResolvedValueOnce({ ok: false, status: 500, text: async () => "error" })
            .mockResolvedValueOnce({ ok: true, status: 200, text: async () => ".bsbSponsorLabel {}" });

        const first = createShadowHost(true);
        const label1 = sponsorLabel.labelSponsorStyle({
            anchor: first.anchor,
            category: "dynamicSponsor_sponsor",
        });
        expect(label1.style.display).toBe("none");
        await flushMicrotasks();

        expect(label1.style.display).toBe("");
        expect((first.shadow as unknown as { adoptedStyleSheets: unknown[] }).adoptedStyleSheets).toHaveLength(0);

        const second = createShadowHost(true);
        const label2 = sponsorLabel.labelSponsorStyle({
            anchor: second.anchor,
            category: "dynamicSponsor_sponsor",
        });
        await flushMicrotasks();

        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(label2.style.display).toBe("");
        expect((second.shadow as unknown as { adoptedStyleSheets: unknown[] }).adoptedStyleSheets).toHaveLength(1);
    });

    test("falls back to a link element when adoptedStyleSheets is unavailable and reuses it", async () => {
        const { shadow, anchor } = createShadowHost(false);
        const secondAnchor = document.createElement("span");
        shadow.appendChild(secondAnchor);

        const label1 = sponsorLabel.labelSponsorStyle({
            anchor,
            category: "dynamicSponsor_sponsor",
        });
        expect(fetchMock).not.toHaveBeenCalled();
        expect(label1.style.display).toBe("none");

        const links = shadow.querySelectorAll<HTMLLinkElement>("link[data-bsb-sponsor-label-style]");
        expect(links).toHaveLength(1);
        expect(links[0].href).toBe(CONTENT_CSS_URL);

        const label2 = sponsorLabel.labelSponsorStyle({
            anchor: secondAnchor,
            category: "dynamicSponsor_sponsor",
        });
        expect(shadow.querySelectorAll("link[data-bsb-sponsor-label-style]")).toHaveLength(1);
        expect(label2.style.display).toBe("none");

        links[0].dispatchEvent(new Event("load"));
        await flushMicrotasks();

        expect(label1.style.display).toBe("");
        expect(label2.style.display).toBe("");
    });
});

describe("labelSponsorStyle DOM structure and updates", () => {
    test("returns null when missing both anchor and existingLabel or when anchor is detached", () => {
        expect(sponsorLabel.labelSponsorStyle({ category: "sponsor" })).toBeNull();
        expect(
            sponsorLabel.labelSponsorStyle({
                anchor: document.createElement("div"),
                category: "sponsor",
            })
        ).toBeNull();
    });

    test("mounts before or after anchor with attributes, classes, colors, and onCreate hook", () => {
        const wrapper = document.createElement("div");
        const anchor = document.createElement("span");
        wrapper.appendChild(anchor);
        document.body.appendChild(wrapper);
        const onCreate = jest.fn();

        const beforeLabel = sponsorLabel.labelSponsorStyle({
            anchor,
            position: "before",
            id: "thumb-label",
            className: "sponsorThumbnailLabel sponsorThumbnailLabelVisible",
            variant: "overlay",
            size: "sm",
            category: "aigc_video",
            subtitle: "detail",
            onCreate,
        });

        expect(beforeLabel).not.toBeNull();
        expect(wrapper.firstElementChild).toBe(beforeLabel);
        expect(beforeLabel.id).toBe("thumb-label");
        expect(beforeLabel.classList.contains(sponsorLabel.SPONSOR_LABEL_BASE_CLASS)).toBe(true);
        expect(beforeLabel.classList.contains("sponsorThumbnailLabel")).toBe(true);
        expect(beforeLabel.classList.contains("sponsorThumbnailLabelVisible")).toBe(true);
        expect(beforeLabel.getAttribute("data-bsb-variant")).toBe("overlay");
        expect(beforeLabel.getAttribute("data-bsb-size")).toBe("sm");
        expect(beforeLabel.getAttribute("data-category")).toBe("aigc_video");
        expect(beforeLabel.style.getPropertyValue("--category-color")).toBe(
            "var(--sb-category-preview-aigc, var(--sb-category-aigc))"
        );
        expect(beforeLabel.style.getPropertyValue("--category-text-color")).toBe(
            "var(--sb-category-text-preview-aigc, var(--sb-category-text-aigc))"
        );
        expect(beforeLabel.querySelector(".Label")?.textContent).toBe("category_aigc · category_aigc_video");
        expect(beforeLabel.querySelector(".Subtitle")?.textContent).toBe("detail");
        expect(onCreate).toHaveBeenCalledTimes(1);
        expect(onCreate).toHaveBeenCalledWith(beforeLabel);
    });

    test("updates existingLabel in-place without calling onCreate and clears removed attributes/subtitle", () => {
        const wrapper = document.createElement("div");
        const anchor = document.createElement("span");
        wrapper.appendChild(anchor);
        document.body.appendChild(wrapper);

        const created = sponsorLabel.labelSponsorStyle({
            anchor,
            category: "sponsor",
            variant: "overlay",
            size: "sm",
            subtitle: "matched",
        });
        created.hidden = true;
        created.querySelector("svg")?.remove();

        const onCreate = jest.fn();
        const updated = sponsorLabel.labelSponsorStyle({
            existingLabel: created,
            category: "dynamicSponsor_sponsor",
            variant: "inline",
            size: "md",
            onCreate,
        });

        expect(updated).toBe(created);
        expect(onCreate).not.toHaveBeenCalled();
        expect(updated.hidden).toBe(false);
        expect(updated.querySelector("svg")).not.toBeNull();
        expect(updated.hasAttribute("data-bsb-variant")).toBe(false);
        expect(updated.hasAttribute("data-bsb-size")).toBe(false);
        expect(updated.getAttribute("data-category")).toBe("dynamicSponsor_sponsor");
        expect(updated.style.getPropertyValue("--category-color")).toBe(
            "var(--sb-category-preview-dynamicSponsor_sponsor, var(--sb-category-dynamicSponsor_sponsor))"
        );
        expect(updated.querySelector(".Label")?.textContent).toBe("category_dynamicSponsor_sponsor");
        expect(updated.querySelector(".Subtitle")).toBeNull();
    });

    test("isValidSponsorLabel checks svg and label structure", () => {
        expect(sponsorLabel.isValidSponsorLabel(null)).toBe(false);

        const incomplete = document.createElement("div");
        incomplete.innerHTML = '<div class="Text-Group"><span class="Label"></span></div>';
        expect(sponsorLabel.isValidSponsorLabel(incomplete)).toBe(false);

        incomplete.prepend(sponsorLabel.createSBIconElement());
        expect(sponsorLabel.isValidSponsorLabel(incomplete)).toBe(true);
    });

    test("insertSBIconDefinition is idempotent per root", () => {
        const { shadow } = createShadowHost(false);
        sponsorLabel.insertSBIconDefinition(shadow);
        sponsorLabel.insertSBIconDefinition(shadow);
        expect(shadow.querySelectorAll("[data-bsb-icon-definition]")).toHaveLength(1);
    });
});
