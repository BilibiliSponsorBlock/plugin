import type { FrameLocator, Page } from "@playwright/test";
import { expect } from "../fixtures/extension";

export async function openEmbeddedPopup(page: Page): Promise<FrameLocator> {
    await page.bringToFront();
    const infoButton = page.locator("#infoButton");
    await expect(infoButton).toBeVisible();
    await infoButton.click();

    const popupContainer = page.locator("#sponsorBlockPopupContainer");
    await expect(popupContainer).toHaveCount(1);

    const popup = page.frameLocator("#sponsorBlockPopupContainer iframe");
    await expect(popup.locator("#sponsorblockPopup")).toBeVisible();

    // The iframe renders before its parent receives the first size and starts sliding into place.
    await expect(popupContainer).toHaveJSProperty("inert", false);
    await popupContainer.evaluate(async (container) => {
        const entrance = container.getAnimations().find(
            (animation) => animation instanceof CSSAnimation && animation.animationName === "sb-popup-enter"
        );
        await entrance?.finished;
    });
    return popup;
}
