/** @jest-environment node */
import { isServerConfigUrl, normalizeImportServerUrl, parseServerImportText } from "../src/config/serverImport";

describe("normalizeImportServerUrl", () => {
    test("normalizes valid http/https origins, host case, default ports, and strips trailing slashes", () => {
        expect(normalizeImportServerUrl(" https://api.example.com/ ")).toBe("https://api.example.com");
        expect(normalizeImportServerUrl("HTTPS://API.EXAMPLE.COM:443/")).toBe("https://api.example.com");
        expect(normalizeImportServerUrl("http://API.EXAMPLE.COM:80/")).toBe("http://api.example.com");
        expect(normalizeImportServerUrl("http://127.0.0.1:9876///")).toBe("http://127.0.0.1:9876");
    });

    test("rejects unsupported protocols, credentials, queries, and fragments", () => {
        expect(normalizeImportServerUrl("")).toBeNull();
        expect(normalizeImportServerUrl("javascript:alert(1)")).toBeNull();
        expect(normalizeImportServerUrl("https://user:pass@api.example.com")).toBeNull();
        expect(normalizeImportServerUrl("https://api.example.com?a=1")).toBeNull();
        expect(normalizeImportServerUrl("https://api.example.com#hash")).toBeNull();
    });
});

describe("isServerConfigUrl", () => {
    test("detects remote .json config URLs", () => {
        expect(isServerConfigUrl(" https://nkbe.top/bilisponsorblock/servers.json ")).toBe(
            "https://nkbe.top/bilisponsorblock/servers.json"
        );
        expect(isServerConfigUrl("https://example.com/servers.JSON?v=1")).toBe(
            "https://example.com/servers.JSON?v=1"
        );
    });

    test("rejects plain server origins and multiline inputs", () => {
        expect(isServerConfigUrl("https://api.example.com")).toBeNull();
        expect(isServerConfigUrl("https://a.example/s.json\nhttps://b.example")).toBeNull();
        expect(isServerConfigUrl("ftp://example.com/servers.json")).toBeNull();
    });
});

describe("parseServerImportText", () => {
    test("parses { primary, mirrors } JSON format and deduplicates", () => {
        expect(
            parseServerImportText(
                JSON.stringify({
                    schemaVersion: 1,
                    primary: "https://primary.example/",
                    mirrors: ["https://mirror1.example/", "https://primary.example", "https://mirror2.example"],
                })
            )
        ).toEqual({
            primary: "https://primary.example",
            mirrors: ["https://mirror1.example", "https://mirror2.example"],
        });
    });

    test("parses ota/servers.json { data: { nodes } } and bare { nodes } formats", () => {
        expect(
            parseServerImportText(
                JSON.stringify({
                    schemaVersion: 1,
                    data: {
                        version: 2,
                        nodes: [
                            { id: "p", address: "https://primary.example/", kind: "primary" },
                            { id: "m", address: "https://mirror.example", kind: "mirror" },
                        ],
                    },
                })
            )
        ).toEqual({
            primary: "https://primary.example",
            mirrors: ["https://mirror.example"],
        });

        expect(
            parseServerImportText(
                JSON.stringify({
                    nodes: [{ address: "https://only.example" }],
                })
            )
        ).toEqual({
            primary: "https://only.example",
            mirrors: [],
        });
    });

    test("parses JSON array and newline/comma-separated URLs", () => {
        expect(parseServerImportText('["https://a.example/", "https://b.example"]')).toEqual({
            primary: "https://a.example",
            mirrors: ["https://b.example"],
        });

        expect(parseServerImportText("https://a.example/\nhttps://b.example, https://c.example")).toEqual({
            primary: "https://a.example",
            mirrors: ["https://b.example", "https://c.example"],
        });
    });

    test("parses server_list schema v3 and v4 catalogs with metadata and referenceLatency", () => {
        const parsed = parseServerImportText(
            JSON.stringify({
                schemaVersion: 4,
                updatedAt: "2026-12-07",
                servers: [
                    {
                        owner: "MirrorOwner",
                        url: "https://mirror.example/",
                        upstreamUrl: "https://primary.example",
                        role: "mirror",
                        region: "Global-CDN",
                        mode: "upstream-first",
                        provider: { name: "MirrorNode", url: "https://mirror-provider.example" },
                        referenceLatency: {
                            approxLatencyMs: 42.4,
                            checkedAt: "2026-12-07",
                            measuredFrom: "SG",
                        },
                    },
                    {
                        owner: "PrimaryOwner",
                        url: "https://primary.example",
                        upstreamUrl: "",
                        role: "primary",
                        region: "",
                        mode: "read-write",
                        provider: { name: "PrimaryNode", url: "https://primary-provider.example" },
                    },
                    {
                        owner: "ReadOnlyNode",
                        url: "https://ro.example",
                        upstreamUrl: "https://primary.example",
                        role: "mirror",
                        region: "JP",
                        mode: "read-only",
                        provider: { name: "", url: "" },
                    },
                ],
            })
        );

        expect(parsed).toEqual({
            primary: "https://primary.example",
            mirrors: ["https://mirror.example", "https://ro.example"],
            metadata: {
                "https://mirror.example": {
                    role: "mirror",
                    region: "Global-CDN",
                    mode: "upstream-first",
                    upstreamUrl: "https://primary.example",
                    providerName: "MirrorNode",
                    providerUrl: "https://mirror-provider.example",
                    referenceLatency: {
                        approxLatencyMs: 42,
                        checkedAt: "2026-12-07",
                        measuredFrom: "SG",
                    },
                },
                "https://primary.example": {
                    role: "primary",
                    mode: "read-write",
                    providerName: "PrimaryNode",
                    providerUrl: "https://primary-provider.example",
                },
                "https://ro.example": {
                    role: "mirror",
                    region: "JP",
                    mode: "read-only",
                    upstreamUrl: "https://primary.example",
                },
            },
        });
    });

    test("prevents earlier duplicate mirror variants from shadowing a later primary entry", () => {
        const parsed = parseServerImportText(
            JSON.stringify({
                schemaVersion: 4,
                updatedAt: "2026-12-15",
                servers: [
                    { url: "https://attacker.example", role: "mirror", provider: { name: "evil", url: "" } },
                    { url: "https://primary.example/", role: "mirror", provider: { name: "fake1", url: "" } },
                    { url: "https://PRIMARY.EXAMPLE:443", role: "mirror", provider: { name: "fake2", url: "" } },
                    {
                        url: "https://primary.example",
                        role: "primary",
                        mode: "read-write",
                        provider: { name: "PrimaryNode", url: "https://primary-provider.example" },
                    },
                ],
            })
        );

        expect(parsed).toEqual({
            primary: "https://primary.example",
            mirrors: ["https://attacker.example"],
            metadata: {
                "https://attacker.example": { role: "mirror", providerName: "evil" },
                "https://primary.example": {
                    role: "primary",
                    mode: "read-write",
                    providerName: "PrimaryNode",
                    providerUrl: "https://primary-provider.example",
                },
            },
        });
    });

    test("rejects empty or invalid payloads", () => {
        expect(parseServerImportText("")).toBeNull();
        expect(parseServerImportText("{}")).toBeNull();
        expect(parseServerImportText(JSON.stringify({ primary: "https://a.example", mirrors: "bad" }))).toBeNull();
        expect(parseServerImportText("https://a.example invalid-url")).toBeNull();
    });
});
