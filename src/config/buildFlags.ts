export function isStoreBuild(): boolean {
    return typeof __STORE_BUILD__ !== "undefined" && __STORE_BUILD__ === true;
}

/** The browser this bundle was built for (webpack env.browser), e.g. "firefox" or "chrome". */
export function buildBrowserTarget(): string {
    return typeof __BROWSER_TARGET__ === "string" ? __BROWSER_TARGET__ : "";
}
