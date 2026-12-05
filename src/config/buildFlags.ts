export function isStoreBuild(): boolean {
    return typeof __STORE_BUILD__ !== "undefined" && __STORE_BUILD__ === true;
}
