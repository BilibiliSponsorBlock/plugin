import * as shippedServers from "../../ota/servers.json";

export const officialServers = shippedServers.data.nodes;
export const primaryServerAddress = officialServers.find(node => node.kind === "primary")!.address;
export const mirrorServerAddresses = officialServers
    .filter(node => node.address !== primaryServerAddress)
    .map(node => node.address);

/** Match every bundled server so failover requests also stay inside the mock API. */
export function sponsorBlockApiPattern(path = "/**"): string {
    const addresses = officialServers.map(node => node.address);
    const origin = addresses.length === 1 ? addresses[0] : `{${addresses.join(",")}}`;
    return `${origin}${path}`;
}
