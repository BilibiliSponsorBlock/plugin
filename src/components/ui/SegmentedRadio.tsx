import * as React from "react";

export interface SegmentedRadioOption {
    label: React.ReactNode;
    value: string;
    disabled?: boolean;
}

interface SegmentedRadioProps {
    options: readonly SegmentedRadioOption[];
    value: string;
    onChange: (value: string) => void;
}

/**
 * Button-style radio group backed by native radio inputs (keyboard and form
 * semantics come for free); replaces antd's `Radio.Group optionType="button"`.
 */
export function SegmentedRadio({ options, value, onChange }: SegmentedRadioProps): React.JSX.Element {
    const name = React.useId();
    return (
        <div className="sbSegmentedRadio" role="radiogroup">
            {options.map((option) => {
                const checked = option.value === value;
                return (
                    <label
                        key={option.value}
                        className={
                            "sbSegmentedRadioOption" +
                            (checked ? " sbSegmentedRadioChecked" : "") +
                            (option.disabled ? " sbSegmentedRadioDisabled" : "")
                        }
                    >
                        <input
                            type="radio"
                            name={name}
                            value={option.value}
                            checked={checked}
                            disabled={option.disabled}
                            onChange={() => onChange(option.value)}
                        />
                        <span>{option.label}</span>
                    </label>
                );
            })}
        </div>
    );
}
