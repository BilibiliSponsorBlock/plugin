import * as React from "react";
import Config from "../../config";
import type { WhitelistedChannel } from "../../types";

export interface WhitelistListProps {}

export interface WhitelistListState {}

class WhitelistListComponent extends React.Component<WhitelistListProps, WhitelistListState> {
    constructor(props: WhitelistListProps) {
        super(props);
        this.state = {};
    }

    render(): React.ReactElement {
        const whitelistedChannels = Config.config.whitelistedChannels || [];

        if (whitelistedChannels.length === 0) {
            return (
                <div style={{ marginTop: "15px", color: "#888" }}>
                    {chrome.i18n.getMessage("whitelistEmptyHint")}
                </div>
            );
        }

        return (
            <div className="whitelist-grid">
                {whitelistedChannels.map((channel) => this.renderCard(channel))}
            </div>
        );
    }

    renderCard(channel: WhitelistedChannel): React.ReactElement {
        const name =
            channel.name?.trim() ||
            chrome.i18n.getMessage("whitelistUnknownUploader") ||
            "Unknown UP";

        return (
            <div className="whitelist-card" key={channel.id}>
                <button
                    type="button"
                    className="whitelist-card-remove"
                    title={chrome.i18n.getMessage("whitelistRemove")}
                    aria-label={`${chrome.i18n.getMessage("whitelistRemove")} ${name}`}
                    onClick={() => this.removeChannel(channel.id)}
                >
                    ×
                </button>
                <a
                    className="whitelist-card-name"
                    href={`https://space.bilibili.com/${channel.id}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={name}
                >
                    {name}
                </a>
                <div className="whitelist-card-uid" title={`UID ${channel.id}`}>
                    UID {channel.id}
                </div>
            </div>
        );
    }

    removeChannel(channelId: string): void {
        const channel = (Config.config.whitelistedChannels || []).find((ch) => ch.id === channelId);
        const detail = channel ? `\n\n${channel.name} (UID ${channel.id})` : "";
        if (!confirm(chrome.i18n.getMessage("removeFromWhitelistConfirm") + detail)) {
            return;
        }

        let whitelistedChannels = Config.config.whitelistedChannels || [];
        whitelistedChannels = whitelistedChannels.filter((ch) => ch.id !== channelId);
        Config.config.whitelistedChannels = whitelistedChannels;

        // Force re-render
        this.forceUpdate();
    }
}

export default WhitelistListComponent;
