/** @jest-environment node */
import {
    isServerConfigUrl,
    normalizeImportServerUrl,
    parseServerImportText,
    SERVER_IMPORT_MAX_BYTES,
} from "../src/config/serverImport";

describe("serverImport", () => {
    test("isServerConfigUrl accepts HTTPS .json URLs and rejects invalid or insecure ones", () => {
        expect(isServerConfigUrl("  https://example.com/bilisponsorblock/servers.v4.json  ")).toBe(
            "https://example.com/bilisponsorblock/servers.v4.json"
        );
        expect(isServerConfigUrl("https://example.com/SERVERS.JSON?v=4")).toBe(
            "https://example.com/SERVERS.JSON?v=4"
        );
        expect(isServerConfigUrl("http://example.com/servers.json")).toBeNull();
        expect(isServerConfigUrl("https://example.com/servers.txt")).toBeNull();
        expect(isServerConfigUrl("https://user:pass@example.com/servers.json")).toBeNull();
        expect(isServerConfigUrl("https://example.com/servers.json#frag")).toBeNull();
        expect(isServerConfigUrl("https://example.com/servers.json extra")).toBeNull();
    });

    test("normalizeImportServerUrl requires HTTPS without credentials, query, or hash", () => {
        expect(normalizeImportServerUrl(" https://bsb.example.com/ ")).toBe("https://bsb.example.com");
        expect(normalizeImportServerUrl("https://bsb.example.com:8443/")).toBe("https://bsb.example.com:8443");
        expect(normalizeImportServerUrl("http://bsb.example.com")).toBeNull();
        expect(normalizeImportServerUrl("ftp://bsb.example.com")).toBeNull();
        expect(normalizeImportServerUrl("https://user:pass@bsb.example.com")).toBeNull();
        expect(normalizeImportServerUrl("https://bsb.example.com/?a=1")).toBeNull();
        expect(normalizeImportServerUrl("https://bsb.example.com/#top")).toBeNull();
    });

    test("parseServerImportText parses server_list v4 and v3 feeds with metadata, primary ordering, and dedup", () => {
        const v4 = JSON.stringify({
            schemaVersion: 4,
            updatedAt: "2026-12-08",
            servers: [
                {
                    owner: "mirror-owner",
                    url: "https://mirror1.example.com/",
                    upstreamUrl: "https://primary.example.com/",
                    role: "mirror",
                    region: "HK",
                    mode: "read-only",
                    provider: { name: "HostA", url: "https://host-a.example.com" },
                    referenceLatency: {
                        approxLatencyMs: 42.6,
                        checkedAt: "2026-12-08T10:00:00Z",
                        measuredFrom: "CN-South",
                    },
                },
                {
                    owner: "mirror-owner",
                    url: "https://mirror1.example.com",
                    upstreamUrl: "",
                    role: "mirror",
                    region: "SG",
                    mode: "read-write",
                    provider: { name: "Duplicate" },
                },
                {
                    owner: "primary-owner",
                    url: "https://primary.example.com/",
                    upstreamUrl: "",
                    role: "primary",
                    region: "SG",
                    mode: "read-write",
                    provider: { name: "MainHost", url: "http://insecure.example.com" },
                },
                {
                    owner: "upstream-owner",
                    url: "https://mirror2.example.com",
                    upstreamUrl: "https://primary.example.com",
                    role: "mirror",
                    region: "EdgeOne",
                    mode: "upstream-first",
                    provider: { name: "CDNHost", url: "https://cdn.example.com" },
                },
            ],
        });

        expect(parseServerImportText(v4)).toEqual({
            primary: "https://primary.example.com",
            mirrors: ["https://mirror1.example.com", "https://mirror2.example.com"],
            metadata: {
                "https://primary.example.com": {
                    role: "primary",
                    owner: "primary-owner",
                    region: "SG",
                    mode: "read-write",
                    providerName: "MainHost",
                },
                "https://mirror1.example.com": {
                    role: "mirror",
                    owner: "mirror-owner",
                    region: "HK",
                    mode: "read-only",
                    upstreamUrl: "https://primary.example.com",
                    providerName: "HostA",
                    providerUrl: "https://host-a.example.com/",
                    referenceLatency: {
                        approxLatencyMs: 43,
                        checkedAt: "2026-12-08T10:00:00Z",
                        measuredFrom: "CN-South",
                    },
                },
                "https://mirror2.example.com": {
                    role: "mirror",
                    owner: "upstream-owner",
                    region: "EdgeOne",
                    mode: "upstream-first",
                    upstreamUrl: "https://primary.example.com",
                    providerName: "CDNHost",
                    providerUrl: "https://cdn.example.com/",
                },
            },
        });

        const v3 = JSON.stringify({
            schemaVersion: 3,
            updatedAt: "2026-12-08",
            servers: [
                {
                    owner: "v3-owner",
                    url: "https://v3.example.com/",
                    upstreamUrl: "",
                    role: "primary",
                    provider: { name: "V3Provider", url: "https://v3-provider.example.com" },
                },
            ],
        });

        expect(parseServerImportText(v3)).toEqual({
            primary: "https://v3.example.com",
            mirrors: [],
            metadata: {
                "https://v3.example.com": {
                    role: "primary",
                    owner: "v3-owner",
                    providerName: "V3Provider",
                    providerUrl: "https://v3-provider.example.com/",
                },
            },
        });
    });

    test("parseServerImportText supports array, { primary, mirrors }, { nodes }, and whitespace lists", () => {
        expect(parseServerImportText('["https://a.example/", "https://b.example", "https://a.example"]')).toEqual({
            primary: "https://a.example",
            mirrors: ["https://b.example"],
        });

        expect(
            parseServerImportText('{"primary":"https://p.example/","mirrors":["https://m1.example","https://p.example"]}')
        ).toEqual({
            primary: "https://p.example",
            mirrors: ["https://m1.example"],
        });

        expect(
            parseServerImportText('{"data":{"nodes":[{"address":"https://n1.example/"},{"address":"https://n2.example"}]}}')
        ).toEqual({
            primary: "https://n1.example",
            mirrors: ["https://n2.example"],
        });

        expect(parseServerImportText("https://l1.example/\nhttps://l2.example, https://l3.example")).toEqual({
            primary: "https://l1.example",
            mirrors: ["https://l2.example", "https://l3.example"],
        });
    });

    test("parseServerImportText rejects http:// server entries, insecure upstreamUrl in strict parsing, and oversized payloads", () => {
        expect(parseServerImportText('["https://ok.example","http://insecure.example"]')).toBeNull();
        expect(parseServerImportText('{"primary":"http://insecure.example","mirrors":[]}')).toBeNull();
        expect(parseServerImportText("https://ok.example http://insecure.example")).toBeNull();
        expect(
            parseServerImportText(
                JSON.stringify({
                    schemaVersion: 4,
                    servers: [{ url: "http://insecure.example", role: "primary" }],
                })
            )
        ).toBeNull();

        const withInsecureUpstream = parseServerImportText(
            JSON.stringify({
                schemaVersion: 4,
                servers: [
                    {
                        url: "https://ok.example",
                        upstreamUrl: "http://insecure-upstream.example",
                        role: "mirror",
                        provider: { name: "P", url: "http://insecure-provider.example" },
                    },
                ],
            })
        );
        expect(withInsecureUpstream?.metadata?.["https://ok.example"].upstreamUrl).toBeUndefined();
        expect(withInsecureUpstream?.metadata?.["https://ok.example"].providerUrl).toBeUndefined();

        const oversized = `["https://ok.example"]${" ".repeat(SERVER_IMPORT_MAX_BYTES)}`;
        expect(parseServerImportText(oversized)).toBeNull();
    });
});
