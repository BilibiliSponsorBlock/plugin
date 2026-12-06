import * as React from "react";
import Config from "../../config";
import { StorageChangesObject } from "../../config/config";
import { normalizeUploaderSkipRules } from "../../config/uploaderSkipRules";
import { UploaderSkipRule } from "../../types";

interface RuleDraft {
    key: number;
    uploaderID: string;
    seconds: string;
    enabled: boolean;
}

interface UploaderSkipRulesState {
    rules: RuleDraft[];
}

const validUID = (value: string): boolean => /^[1-9]\d*$/.test(value);
const validSeconds = (value: string): boolean =>
    /^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(value) && Number.isFinite(Number(value)) && Number(value) > 0;

class UploaderSkipRulesComponent extends React.Component<Record<string, never>, UploaderSkipRulesState> {
    private nextKey = 0;
    private pendingWrites = new Set<string>();
    private savedRules: string;
    private addButton = React.createRef<HTMLButtonElement>();
    private firstInputs = new Map<number, HTMLInputElement>();

    constructor(props: Record<string, never>) {
        super(props);
        const rules = normalizeUploaderSkipRules(Config.local.uploaderSkipRules);
        this.savedRules = JSON.stringify(rules);
        this.state = { rules: this.createDrafts(rules) };
    }

    componentDidMount(): void {
        Config.configLocalListeners.push(this.onLocalChange);
    }

    componentWillUnmount(): void {
        const index = Config.configLocalListeners.indexOf(this.onLocalChange);
        if (index !== -1) Config.configLocalListeners.splice(index, 1);
    }

    private createDrafts(rules: UploaderSkipRule[]): RuleDraft[] {
        return rules.map(rule => ({
            ...rule,
            key: this.nextKey++,
            seconds: rule.seconds > 0 ? String(rule.seconds) : "",
        }));
    }

    private onLocalChange = (changes: StorageChangesObject): void => {
        if (!Object.prototype.hasOwnProperty.call(changes, "uploaderSkipRules")) return;
        const rules = normalizeUploaderSkipRules(changes.uploaderSkipRules.newValue);
        const serialized = JSON.stringify(rules);
        // Storage events can acknowledge older keystrokes after a newer edit.
        if (this.pendingWrites.delete(serialized)) return;
        if (serialized === this.savedRules) return;
        this.savedRules = serialized;
        this.setState({ rules: this.createDrafts(rules) });
    };

    private save(rules: RuleDraft[]): void {
        // Invalid text stays editable, but cannot become an active stored rule.
        const stored = normalizeUploaderSkipRules(rules.map(rule => ({
            uploaderID: validUID(rule.uploaderID) ? rule.uploaderID : "",
            seconds: validSeconds(rule.seconds) ? Number(rule.seconds) : 0,
            enabled: rule.enabled,
        })));
        const serialized = JSON.stringify(stored);
        if (serialized === this.savedRules) return;
        this.savedRules = serialized;
        this.pendingWrites.add(serialized);
        Config.local.uploaderSkipRules = stored;
    }

    private updateRule(key: number, patch: Partial<Pick<RuleDraft, "uploaderID" | "seconds" | "enabled">>): void {
        const rules = this.state.rules.map(rule => rule.key === key ? { ...rule, ...patch } : rule);
        this.setState({ rules });
        this.save(rules);
    }

    private addRule = (): void => {
        const key = this.nextKey++;
        const rules = [...this.state.rules, { key, uploaderID: "", seconds: "", enabled: true }];
        this.setState({ rules }, () => this.firstInputs.get(key)?.focus());
        this.save(rules);
    };

    private removeRule(key: number): void {
        const index = this.state.rules.findIndex(rule => rule.key === key);
        const rules = this.state.rules.filter(rule => rule.key !== key);
        this.setState({ rules }, () => {
            const next = rules[Math.min(index, rules.length - 1)];
            if (next) this.firstInputs.get(next.key)?.focus();
            else this.addButton.current?.focus();
        });
        this.save(rules);
    }

    render(): React.ReactElement {
        const message = (key: string) => chrome.i18n.getMessage(key);
        return (
            <div className="uploader-skip-editor">
                <div id="uploader-skip-validation" className="small-description uploader-skip-help">
                    {message("uploaderSkipIntroValidation")}
                </div>
                <div className="uploader-skip-list">
                    {this.state.rules.map((rule, index) => this.renderRule(rule, index))}
                </div>
                {this.state.rules.length === 0 && (
                    <div className="uploader-skip-empty" role="status">{message("uploaderSkipIntroEmptyHint")}</div>
                )}
                <button ref={this.addButton} type="button" className="option-button" onClick={this.addRule}>
                    {message("uploaderSkipIntroAdd")}
                </button>
            </div>
        );
    }

    private renderRule(rule: RuleDraft, index: number): React.ReactElement {
        const message = (key: string) => chrome.i18n.getMessage(key);
        const prefix = `uploader-skip-${rule.key}`;
        const uidInvalid = rule.uploaderID !== "" && !validUID(rule.uploaderID);
        const secondsInvalid = rule.seconds !== "" && !validSeconds(rule.seconds);
        return (
            <fieldset key={rule.key} className="uploader-skip-rule">
                <legend>{chrome.i18n.getMessage("uploaderSkipIntroRule", String(index + 1))}</legend>
                <div className="uploader-skip-fields">
                    <div className="uploader-skip-field">
                        <label htmlFor={`${prefix}-uid`}>{message("uploaderSkipIntroUploaderId")}</label>
                        <input
                            ref={input => {
                                if (input) this.firstInputs.set(rule.key, input);
                                else this.firstInputs.delete(rule.key);
                            }}
                            id={`${prefix}-uid`}
                            className="option-text-box"
                            type="text"
                            inputMode="numeric"
                            autoComplete="off"
                            spellCheck={false}
                            value={rule.uploaderID}
                            placeholder={message("uploaderSkipIntroUploaderIdPlaceholder")}
                            aria-invalid={uidInvalid}
                            aria-describedby={`uploader-skip-validation${uidInvalid ? ` ${prefix}-uid-error` : ""}`}
                            onChange={event => this.updateRule(rule.key, { uploaderID: event.target.value })}
                        />
                        {uidInvalid && <span id={`${prefix}-uid-error`} className="uploader-skip-error">{message("uploaderSkipIntroInvalidUid")}</span>}
                    </div>
                    <div className="uploader-skip-field">
                        <label htmlFor={`${prefix}-seconds`}>{message("uploaderSkipIntroSeconds")}</label>
                        <input
                            id={`${prefix}-seconds`}
                            className="option-text-box"
                            type="text"
                            inputMode="decimal"
                            autoComplete="off"
                            spellCheck={false}
                            value={rule.seconds}
                            placeholder="10.5"
                            aria-invalid={secondsInvalid}
                            aria-describedby={`uploader-skip-validation${secondsInvalid ? ` ${prefix}-seconds-error` : ""}`}
                            onChange={event => this.updateRule(rule.key, { seconds: event.target.value })}
                        />
                        {secondsInvalid && <span id={`${prefix}-seconds-error`} className="uploader-skip-error">{message("uploaderSkipIntroInvalidSeconds")}</span>}
                    </div>
                    <label className="switch uploader-skip-enabled" htmlFor={`${prefix}-enabled`}>
                        <input
                            id={`${prefix}-enabled`}
                            type="checkbox"
                            checked={rule.enabled}
                            aria-label={message("uploaderSkipIntroEnabled")}
                            onChange={event => this.updateRule(rule.key, { enabled: event.target.checked })}
                        />
                        <span className="slider round" aria-hidden="true" />
                    </label>
                    <button type="button" className="option-button uploader-skip-delete" onClick={() => this.removeRule(rule.key)}>
                        {message("uploaderSkipIntroRemove")}
                    </button>
                </div>
            </fieldset>
        );
    }
}

export default UploaderSkipRulesComponent;
