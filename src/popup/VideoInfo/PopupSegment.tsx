import * as React from "react";
import { Spin } from "../../components/ui/Spin";
import Config from "../../config";
import { getCategoryRecordKey } from "../../config/categoryGroups";
import { Message, VoteResponse } from "../../messageTypes";
import { ActionType, SegmentUUID, SponsorHideType, SponsorTime } from "../../types";
import { shortCategoryName } from "../../utils/categoryUtils";
import { getErrorMessage, getFormattedTime } from "../../utils/formating";
import { PopupMessageApi } from "../popupMessage";

interface PopupSegmentProps {
    segment: SponsorTime;
    time: number;

    messageApi: PopupMessageApi;

    sendTabMessage: (data: Message, callback?) => void;
    sendTabMessageAsync: (data: Message) => Promise<unknown>;
    copyToClipboard: (text: string) => void;
}

interface PopupSegmentState {
    isVoting: boolean;
    hidden: SponsorHideType;
    voted: 0 | 1 | null;
}

class PopupSegment extends React.Component<PopupSegmentProps, PopupSegmentState> {
    constructor(props: PopupSegmentProps) {
        super(props);
        this.state = {
            isVoting: false,
            hidden: props.segment.hidden,
            voted: props.segment.hidden === SponsorHideType.Downvoted ? 0 : null,
        };
    }

    private extraInfo(): string {
        if (this.state.hidden === SponsorHideType.Downvoted) {
            //this one is downvoted
            return " (" + chrome.i18n.getMessage("hiddenDueToDownvote") + ")";
        } else if (this.state.hidden === SponsorHideType.MinimumDuration) {
            //this one is too short
            return " (" + chrome.i18n.getMessage("hiddenDueToDuration") + ")";
        } else if (this.state.hidden === SponsorHideType.Hidden) {
            return " (" + chrome.i18n.getMessage("manuallyHidden") + ")";
        }
        return "";
    }

    private segmentFromToTime(): string {
        if (this.props.segment.actionType === ActionType.Full) {
            return chrome.i18n.getMessage("full");
        } else {
            return (
                getFormattedTime(this.props.segment.segment[0], true) +
                (this.props.segment.actionType !== ActionType.Poi
                    ? " " + chrome.i18n.getMessage("to") + " " + getFormattedTime(this.props.segment.segment[1], true)
                    : "")
            );
        }
    }

    private showSkipButton(): boolean {
        return (
            this.props.segment.actionType === ActionType.Skip ||
            this.props.segment.actionType === ActionType.Mute ||
            (this.props.segment.actionType === ActionType.Poi &&
                [SponsorHideType.Visible, SponsorHideType.Hidden].includes(this.state.hidden))
        );
    }

    private showHideButton(): boolean {
        return this.props.segment.actionType !== ActionType.Full;
    }

    startVoting() {
        this.setState({ isVoting: true });
    }
    stopVoting() {
        this.setState({ isVoting: false });
    }

    private copyUUID() {
        try {
            this.props.copyToClipboard(this.props.segment.UUID);
            this.props.messageApi.success(chrome.i18n.getMessage("CopiedExclamation"));
        } catch (e) {
            this.props.messageApi.error(e);
        }
    }

    async vote(type: number, UUID: SegmentUUID) {
        if (this.state.isVoting) return;
        const effectiveType = (type === 0 || type === 1) && this.state.voted === type ? 20 : type;
        this.startVoting();
        let response: VoteResponse;
        try {
            response = (await this.props.sendTabMessageAsync({
                message: "submitVote",
                type: effectiveType,
                UUID: UUID,
            })) as VoteResponse;
        } finally {
            this.stopVoting();
        }

        if (response != undefined) {
            // see if it was a success or failure
            if (response.successType == 1) {
                if (effectiveType === 20) {
                    this.setState((prev) => ({
                        voted: null,
                        hidden:
                            prev.hidden === SponsorHideType.Downvoted
                                ? SponsorHideType.Visible
                                : prev.hidden,
                    }));
                    this.props.messageApi.success(chrome.i18n.getMessage("voteUndone"));
                } else if (effectiveType === 0) {
                    this.setState({
                        voted: 0,
                        hidden: SponsorHideType.Downvoted,
                    });
                    this.props.messageApi.success(chrome.i18n.getMessage("voted"));
                } else if (effectiveType === 1) {
                    this.setState({
                        voted: 1,
                        hidden: SponsorHideType.Visible,
                    });
                    this.props.messageApi.success(chrome.i18n.getMessage("voted"));
                } else {
                    this.props.messageApi.success(chrome.i18n.getMessage("voted"));
                }
            } else if (response.successType == -1 && response.statusCode == 429) {
                //success (treat rate limits as a success)
                this.props.messageApi.success(
                    chrome.i18n.getMessage(effectiveType === 20 ? "voteUndone" : "voted")
                );
            } else {
                this.props.messageApi.error(getErrorMessage(response.statusCode, response.responseText));
            }
        }
    }

    private skipSegment(): void {
        this.props.sendTabMessage({
            message: "reskip",
            UUID: this.props.segment.UUID,
        });
    }

    private selectSegment(UUID: SegmentUUID | null): void {
        this.props.sendTabMessage({
            message: "selectSegment",
            UUID: UUID,
        });
    }

    render(): React.ReactNode {
        const UUID = this.props.segment.UUID;
        const locked = this.props.segment.locked;
        const category = this.props.segment.category;
        const segment = this.props.segment.segment;

        return (
            <Spin spinning={this.state.isVoting} delay={10}>
                <details
                    className="votingButtons"
                    data-uuid={UUID}
                    onMouseEnter={() => this.selectSegment(this.props.segment.UUID)}
                    onMouseLeave={() => this.selectSegment(null)}
                >
                    <summary
                        className={
                            "segmentSummary" +
                            (this.props.time >= segment[0]
                                ? this.props.time < segment[1]
                                    ? " segmentActive"
                                    : " segmentPassed"
                                : "")
                        }
                    >
                        <div>
                            <span
                                className="dot sponsorTimesCategoryColorCircle"
                                style={{ backgroundColor: Config.config.barTypes[getCategoryRecordKey(category)]?.color }}
                            ></span>
                            <span className="summaryLabel">{shortCategoryName(category) + this.extraInfo()}</span>
                        </div>
                        <div style={{ margin: "5px" }}>{this.segmentFromToTime()}</div>
                    </summary>

                    <div className="sbVoteButtonsContainer">
                        <img
                            className="voteButton"
                            title={chrome.i18n.getMessage(this.state.voted === 1 ? "undoVote" : "upvoteButtonInfo")}
                            data-voted={this.state.voted === 1 ? "true" : undefined}
                            style={this.state.voted === 1 ? { opacity: 0.55 } : undefined}
                            src="/icons/thumbs_up.svg"
                            onClick={() => this.vote(1, UUID)}
                        ></img>

                        <img
                            className="voteButton"
                            title={chrome.i18n.getMessage(this.state.voted === 0 ? "undoVote" : "reportButtonInfo")}
                            data-voted={this.state.voted === 0 ? "true" : undefined}
                            style={this.state.voted === 0 ? { opacity: 0.55 } : undefined}
                            src={
                                locked && Config.config.isVip ? "icons/thumbs_down_locked.svg" : "icons/thumbs_down.svg"
                            }
                            onClick={() => this.vote(0, UUID)}
                        ></img>

                        <img
                            className="voteButton"
                            src="/icons/clipboard.svg"
                            title={chrome.i18n.getMessage("copySegmentID")}
                            onClick={this.copyUUID.bind(this)}
                        ></img>

                        {this.showHideButton() && (
                            <img
                                className="voteButton"
                                title={chrome.i18n.getMessage("hideSegment")}
                                src={
                                    this.state.hidden === SponsorHideType.Hidden
                                        ? "icons/not_visible.svg"
                                        : "/icons/visible.svg"
                                }
                                onClick={() => {
                                    if (this.state.hidden === SponsorHideType.Hidden) {
                                        this.props.segment.hidden = SponsorHideType.Visible;
                                    } else {
                                        this.props.segment.hidden = SponsorHideType.Hidden;
                                    }
                                    this.setState({ hidden: this.props.segment.hidden });

                                    this.props.sendTabMessage({
                                        message: "hideSegment",
                                        type: this.props.segment.hidden,
                                        UUID: UUID,
                                    });
                                }}
                            ></img>
                        )}

                        {this.showSkipButton() && (
                            <img
                                className="voteButton"
                                src="/icons/skip.svg"
                                title={chrome.i18n.getMessage("skipSegment")}
                                onClick={this.skipSegment.bind(this)}
                            ></img>
                        )}
                    </div>
                </details>
            </Spin>
        );
    }
}

export default PopupSegment;
