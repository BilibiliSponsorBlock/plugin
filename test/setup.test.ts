/** @jest-environment jsdom */
import { localizeHtmlPage } from "../src/utils/setup";

describe("localizeHtmlPage", () => {
    const globalScope = globalThis as unknown as {
        chrome?: unknown;
    };
    let originalChrome: unknown;

    beforeEach(() => {
        originalChrome = globalScope.chrome;
        const messages: Record<string, string> = {
            pageTitle: "Localized Title",
            fullName: "BilibiliSponsorBlock",
            navLabel: "Page Navigation",
            placeholderText: "Enter URL",
            tooltipText: "Hover Hint",
            multiLineText: "Line 1\nLine 2\nLine 3",
            xssPayload: '<img src="x" onerror="alert(1)">',
        };
        globalScope.chrome = {
            i18n: {
                getMessage: (key: string) => messages[key] ?? "",
            },
        };
    });

    afterEach(() => {
        if (originalChrome === undefined) {
            delete globalScope.chrome;
        } else {
            globalScope.chrome = originalChrome;
        }
        document.title = "";
        document.body.innerHTML = "";
    });

    it("localizes document title, attributes, multi-line text nodes, and keeps textarea/option newlines literal", () => {
        document.title = "__MSG_pageTitle__ - __MSG_fullName__";
        document.body.innerHTML = `
            <div class="sponsorBlockPageBody">
                <nav aria-label="__MSG_navLabel__">
                    <input placeholder="__MSG_placeholderText__" title="__MSG_tooltipText__" />
                </nav>
                <p id="multiline">__MSG_multiLineText__</p>
                <textarea id="textareaNode">__MSG_multiLineText__</textarea>
                <select>
                    <option id="optionNode">__MSG_multiLineText__</option>
                </select>
                <div id="xssHost">__MSG_xssPayload__</div>
            </div>
        `;

        localizeHtmlPage();

        expect(document.title).toBe("Localized Title - BilibiliSponsorBlock");

        const nav = document.querySelector("nav")!;
        expect(nav.getAttribute("aria-label")).toBe("Page Navigation");

        const input = document.querySelector("input")!;
        expect(input.getAttribute("placeholder")).toBe("Enter URL");
        expect(input.getAttribute("title")).toBe("Hover Hint");

        const multiline = document.getElementById("multiline")!;
        expect(multiline.querySelectorAll("br")).toHaveLength(2);
        expect(multiline.textContent).toBe("Line 1Line 2Line 3");

        const textarea = document.getElementById("textareaNode")!;
        expect(textarea.querySelectorAll("br")).toHaveLength(0);
        expect(textarea.textContent).toBe("Line 1\nLine 2\nLine 3");

        const option = document.getElementById("optionNode")!;
        expect(option.querySelectorAll("br")).toHaveLength(0);
        expect(option.textContent).toBe("Line 1\nLine 2\nLine 3");

        const xssHost = document.getElementById("xssHost")!;
        expect(xssHost.querySelector("img")).toBeNull();
        expect(xssHost.textContent).toBe('<img src="x" onerror="alert(1)">');
    });
});
