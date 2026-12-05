/** @jest-environment node */
import { existsSync, readFileSync } from "fs";
import { resolve } from "path";

const EXTENSION_AND_REPO_FILES = [
    "public/options/options.html",
    "public/help/index.html",
    "public/_locales/zh_CN/messages.json",
    "public/_locales/zh_TW/messages.json",
    "public/_locales/en/messages.json",
    "src/popup/PopupFooter.tsx",
    "src/popup/ControlMenu.tsx",
    "src/contributions/index.tsx",
    "src/contributions/CommunityPanel.tsx",
    "src/contributions/serverAdapter.ts",
    "src/contributions/StandardPanels.tsx",
    "src/contributions/i18n.ts",
    "src/components/SponsorTimeEditComponent.tsx",
    "src/components/SubmissionNoticeComponent.tsx",
    "src/options.ts",
    "src/help.ts",
    "config.json.example",
    "package.json",
    "README.md",
    "CONTRIBUTING.md",
    "PrivacyPolicy.html",
    "ota/servers.json",
    "manifest/chrome-manifest-extra.json",
    "manifest/firefox-manifest-extra.json",
    "manifest/safari-manifest-extra.json",
    "scripts/build-safari-macos.sh",
    "docs/ota.md",
    "docs/content-bus-and-events.md",
    ".agents/skills/browser-extension-release/references/release-process.md",
    ".agents/skills/browser-extension-release/references/store-publishing.md",
];

const RETIRED_PATTERNS = [
    /hanydd?/i,
    /bsbsb\.top/i,
    /bsbsb_top/i,
    /top\.bsbsb/i,
    /creator\.png/i,
    /sbDonate/,
    /showDonationLink/,
    /bsb\.prts\.cc/i,
    /bsb\.mugendaimewtype\.com/i,
];

test("extension pages and repository metadata have no retired upstream author or donation links", () => {
    for (const file of EXTENSION_AND_REPO_FILES) {
        const content = readFileSync(resolve(file), "utf8");
        for (const pattern of RETIRED_PATTERNS) {
            expect({ file, matched: pattern.test(content), pattern: pattern.source }).toEqual({
                file,
                matched: false,
                pattern: pattern.source,
            });
        }
    }
    expect(existsSync(resolve(".github/FUNDING.yml"))).toBe(false);
    expect(existsSync(resolve("public/icons/creator.png"))).toBe(false);

    for (const file of [...EXTENSION_AND_REPO_FILES, "src/config/officialServers.ts"]) {
        const content = readFileSync(resolve(file), "utf8");
        for (const pattern of [/bsb\.prts\.cc/i, /bsb\.mugendaimewtype\.com/i]) {
            expect({ file, matched: pattern.test(content), pattern: pattern.source }).toEqual({
                file,
                matched: false,
                pattern: pattern.source,
            });
        }
    }
});

test("config.json.example and locale files remain valid JSON with updated wiki links", () => {
    const config = JSON.parse(readFileSync(resolve("config.json.example"), "utf8")) as {
        wikiLinks: Record<string, string>;
    };
    expect(Object.keys(config.wikiLinks).length).toBeGreaterThan(0);
    for (const url of Object.values(config.wikiLinks)) {
        expect(url).toMatch(/^https:\/\/wiki\.sponsor\.ajay\.app\//);
    }

    for (const locale of ["zh_CN", "zh_TW", "en"]) {
        const messages = JSON.parse(
            readFileSync(resolve(`public/_locales/${locale}/messages.json`), "utf8")
        ) as Record<string, { message: string }>;
        expect(messages.statusReminder.message).not.toContain("bsbsb.top");
        expect(messages.Donate).toBeUndefined();
        expect(messages.hideDonationLink).toBeUndefined();
    }
});
