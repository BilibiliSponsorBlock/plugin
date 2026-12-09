/** @jest-environment jsdom */
import * as React from "react";
import { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { ConfirmPopover } from "../src/components/ui/ConfirmPopover";
import { SegmentedRadio } from "../src/components/ui/SegmentedRadio";
import { Spin } from "../src/components/ui/Spin";
import { MESSAGE_HOST_ID, setMessageNotice, showMessage } from "../src/render/MessageNotice";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let container: HTMLElement;
beforeEach(() => {
    document.body.innerHTML = "";
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
});
afterEach(() => {
    act(() => root.unmount());
    jest.useRealTimers();
});

describe("showMessage", () => {
    test("renders typed toasts inside the player so they stay visible in fullscreen, then removes them", () => {
        jest.useFakeTimers();
        document.body.innerHTML = `<div id="bilibili-player"><div class="bpx-player-container"></div></div>`;
        showMessage("<b>saved</b>", "success");
        const host = document.getElementById(MESSAGE_HOST_ID);
        expect(host?.parentElement?.className).toBe("bpx-player-container");
        const toast = host.querySelector(".sb-message-success");
        expect(toast?.textContent).toContain("<b>saved</b>");
        expect(toast?.querySelector("b")).toBeNull();

        jest.advanceTimersByTime(3200);
        expect(document.getElementById(MESSAGE_HOST_ID)).toBeNull();
    });

    test("falls back to the page body and follows the dark theme", async () => {
        await setMessageNotice(true);
        showMessage("oops", "error");
        const host = document.getElementById(MESSAGE_HOST_ID);
        expect(host?.parentElement).toBe(document.body);
        expect(host?.classList.contains("sb-message-dark")).toBe(true);
        expect(host?.querySelector(".sb-message-error")).not.toBeNull();
        expect(document.querySelectorAll("#sbMessageStyle")).toHaveLength(1);
        showMessage("again");
        expect(document.querySelectorAll("#sbMessageStyle")).toHaveLength(1);
        expect(host?.querySelectorAll(".sb-message")).toHaveLength(2);
        await setMessageNotice(false);
    });
});

test("SegmentedRadio exposes native radios and reports the chosen value", () => {
    const onChange = jest.fn();
    act(() => root.render(
        <SegmentedRadio
            value="skip"
            onChange={onChange}
            options={[{ label: "Skip", value: "skip" }, { label: "Mute", value: "mute" }, { label: "Full", value: "full", disabled: true }]}
        />,
    ));
    const inputs = container.querySelectorAll<HTMLInputElement>('input[type="radio"]');
    expect(Array.from(inputs, (input) => input.checked)).toEqual([true, false, false]);
    expect(new Set(Array.from(inputs, (input) => input.name)).size).toBe(1);
    expect(inputs[2].disabled).toBe(true);
    act(() => inputs[1].click());
    expect(onChange).toHaveBeenCalledWith("mute");
    expect(container.querySelector(".sbSegmentedRadioChecked")?.textContent).toBe("Skip");
});

test("Spin shows its indicator only after the delay", () => {
    jest.useFakeTimers();
    act(() => root.render(<Spin spinning delay={100}><span id="content" /></Spin>));
    expect(container.querySelector(".sbSpinIndicator")).toBeNull();
    act(() => jest.advanceTimersByTime(100));
    expect(container.querySelector(".sbSpinSpinning .sbSpinIndicator .sb-icon-spin")).not.toBeNull();
    act(() => root.render(<Spin spinning={false} delay={100}><span id="content" /></Spin>));
    expect(container.querySelector(".sbSpinIndicator")).toBeNull();
    expect(container.querySelector("#content")).not.toBeNull();
});

describe("ConfirmPopover", () => {
    function renderPopover(onConfirm = jest.fn()) {
        document.body.innerHTML = `<div class="bpx-player-container"><div id="controls"></div></div>`;
        root = createRoot(document.getElementById("controls"));
        act(() => root.render(
            <ConfirmPopover title="Clear?" description="All drafts" okText="OK" cancelText="Cancel" onConfirm={onConfirm}>
                {({ ref, toggle }) => <button id="trigger" ref={ref} onClick={toggle} />}
            </ConfirmPopover>,
        ));
        return { onConfirm, trigger: document.getElementById("trigger") };
    }

    test("opens above its trigger inside the player and confirms", () => {
        const { onConfirm, trigger } = renderPopover();
        act(() => trigger.click());
        const popup = document.querySelector<HTMLElement>(".bpx-player-container > .sbConfirmPopover");
        expect(popup?.textContent).toContain("Clear?");
        expect(popup?.textContent).toContain("All drafts");
        act(() => popup.querySelector<HTMLButtonElement>(".sbConfirmPopoverOk").click());
        expect(onConfirm).toHaveBeenCalledTimes(1);
        expect(document.querySelector(".sbConfirmPopover")).toBeNull();
    });

    test("closes on cancel, Escape, outside clicks and a second trigger click without confirming", () => {
        const { onConfirm, trigger } = renderPopover();
        act(() => trigger.click());
        act(() => document.querySelector<HTMLButtonElement>(".sbConfirmPopoverCancel").click());
        expect(document.querySelector(".sbConfirmPopover")).toBeNull();

        act(() => trigger.click());
        act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); });
        expect(document.querySelector(".sbConfirmPopover")).toBeNull();

        act(() => trigger.click());
        act(() => { document.body.dispatchEvent(new Event("pointerdown", { bubbles: true })); });
        expect(document.querySelector(".sbConfirmPopover")).toBeNull();

        act(() => trigger.click());
        act(() => trigger.click());
        expect(document.querySelector(".sbConfirmPopover")).toBeNull();
        expect(onConfirm).not.toHaveBeenCalled();
    });
});
