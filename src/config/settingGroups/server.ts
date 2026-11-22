import * as CompileConfig from "../../../config.json";
import {
    OfficialServers,
    ServerPreferences,
    migrateServerPreferences,
    normalizeServerPreferences,
} from "../officialServers";
import { defineSettingGroup } from "./types";

export interface ServerSettings {
    invidiousInstances: string[];
    serverAddress: string;
    mirrorServerAddresses: string[];
    serverPreferences: ServerPreferences;
    testingServer: boolean;
}

export interface ServerStorage {
    // 官方服务器节点列表由 OTA 下发，仅保存在本地
    officialServers: OfficialServers | null;
}

const defaults = {
    invidiousInstances: ["invidious.snopyta.org"], // leave as default
    serverAddress: CompileConfig.serverAddress,
    mirrorServerAddresses: CompileConfig.mirrorServerAddresses,
    serverPreferences: {
        migratedFrom: "0.16.0" as const,
        primary: null,
        followOfficial: true,
        excludedIds: [],
        added: [],
    },
    testingServer: false,
};

/** 服务器地址、镜像与 Invidious 实例：决定请求发到哪。 */
export const serverGroup = defineSettingGroup<ServerSettings, ServerStorage>({
    id: "server",
    label: "服务器与镜像",
    sync: defaults,
    local: {
        officialServers: null,
    },

    normalize(key, value) {
        if (value === undefined) return value;
        if (key === "serverPreferences" && value !== null) return normalizeServerPreferences(value as ServerPreferences);
        return value;
    },

    migrate(config, context) {
        // v0.1.8 / v0.8.2 的旧默认服务器地址
        if (config["serverAddress"].includes("47.103.74.95")) {
            config["serverAddress"] = CompileConfig.serverAddress;
        }
        if (config["serverAddress"].includes("115.190.32.254")) {
            config["serverAddress"] = CompileConfig.serverAddress;
        }

        // 服务器偏好在 0.16.0 引入；只有用户从没存过偏好时，才从旧的地址字段推导一次
        if (!context.initialSyncKeys.has("serverPreferences") || !config["serverPreferences"]) {
            config["serverPreferences"] = migrateServerPreferences(
                config["serverAddress"],
                config["mirrorServerAddresses"],
                context.initialSyncKeys.has("mirrorServerAddresses")
            );
        }
    },
});
