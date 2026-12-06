import * as shippedServers from "../../ota/servers.json";
import type { OfficialServers } from "../../src/config/officialServers";

const shippedNodes = shippedServers.data.nodes as OfficialServers["nodes"];

export const e2eOfficialServers: OfficialServers =
    shippedNodes.length > 0
        ? (shippedServers.data as OfficialServers)
        : {
              version: Math.max((shippedServers.data.version ?? 1) + 1, 3),
              nodes: [
                  { id: "e2e-primary", address: "https://bsb.example.test", kind: "primary" },
                  { id: "e2e-alias", address: "https://alias.bsb.example.test", kind: "alias" },
                  { id: "e2e-mirror", address: "https://mirror.bsb.example.test", kind: "mirror" },
              ],
          };

export const officialServers = e2eOfficialServers.nodes;
export const primaryServerAddress =
    officialServers.find((node) => node.kind === "primary")?.address ?? "https://bsb.example.test";
export const mirrorServerAddresses = officialServers
    .filter((node) => node.address !== primaryServerAddress)
    .map((node) => node.address);

/** Match every bundled server so failover requests also stay inside the mock API. */
export function sponsorBlockApiPattern(path = "/**"): string {
    const addresses = officialServers.length > 0 ? officialServers.map((node) => node.address) : [primaryServerAddress];
    const origin = addresses.length === 1 ? addresses[0] : `{${addresses.join(",")}}`;
    return `${origin}${path}`;
}
