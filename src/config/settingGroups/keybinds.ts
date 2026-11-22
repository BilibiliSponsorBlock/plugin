import { Keybind, keybindEquals } from "../config";
import { defineSettingGroup } from "./types";

export interface KeybindSettings {
    skipKeybind: Keybind;
    skipToHighlightKeybind: Keybind;
    startSponsorKeybind: Keybind;
    submitKeybind: Keybind;
    actuallySubmitKeybind: Keybind;
    previewKeybind: Keybind;
    nextFrameKeybind: Keybind;
    previousFrameKeybind: Keybind;
    closeSkipNoticeKeybind: Keybind;
}

/**
 * Default keybinds should not set "code" as that's gonna be different based on the user's locale. They should also only use EITHER ctrl OR alt modifiers (or none).
 * Using ctrl+alt, or shift may produce a different character that we will not be able to recognize in different locales.
 * The exception for shift is letters, where it only capitalizes. So shift+A is fine, but shift+1 isn't.
 * Don't forget to add the new keybind to the checks in "KeybindDialogComponent.isKeybindAvailable()" and in "migrateOldFormats()"!
 */
export const keybindsGroup = defineSettingGroup<KeybindSettings>({
    id: "keybinds",
    label: "快捷键",
    sync: {
        skipKeybind: { key: "Enter" },
        skipToHighlightKeybind: { key: "Enter", ctrl: true },
        startSponsorKeybind: { key: ";" },
        submitKeybind: { key: "'" },
        actuallySubmitKeybind: { key: "'", ctrl: true },
        previewKeybind: { key: ";", ctrl: true },
        nextFrameKeybind: { key: "." },
        previousFrameKeybind: { key: "," },
        closeSkipNoticeKeybind: { key: "Backspace" },
    },
    local: {},

    migrate(config) {
        // 老版本允许把同一个快捷键绑给多个动作；按「越新的绑定越有效」解绑重复项。
        const keybindKeys = ["skipKeybind", "startSponsorKeybind", "submitKeybind"];
        for (let i = keybindKeys.length - 1; i >= 0; i--) {
            for (let j = 0; j < keybindKeys.length; j++) {
                if (i == j) continue;
                if (keybindEquals(config[keybindKeys[i]], config[keybindKeys[j]])) config[keybindKeys[i]] = null;
            }
        }
    },
});
