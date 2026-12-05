import Config from "../config";

export function getIconLink(icon: string): string {
    if (Config.config.showNewIcon) {
        return icon;
    }
    return "oldIcon/" + icon;
}
