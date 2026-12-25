import * as React from "react";
import { LoadingIcon } from "../icon/IconBase";

interface SpinProps {
    spinning: boolean;
    /** Milliseconds before the indicator appears, so quick loads do not flash. */
    delay?: number;
    children?: React.ReactNode;
}

/** Loading overlay for a block of content; a dependency-free stand-in for antd's Spin. */
export function Spin({ spinning, delay = 0, children }: SpinProps): React.JSX.Element {
    const [visible, setVisible] = React.useState(spinning && delay <= 0);

    React.useEffect(() => {
        if (!spinning) {
            setVisible(false);
            return undefined;
        }
        if (delay <= 0) {
            setVisible(true);
            return undefined;
        }
        const timer = setTimeout(() => setVisible(true), delay);
        return () => clearTimeout(timer);
    }, [spinning, delay]);

    return (
        <div className={"sbSpin" + (visible ? " sbSpinSpinning" : "")} aria-busy={visible || undefined}>
            {visible && (
                <div className="sbSpinIndicator">
                    <LoadingIcon />
                </div>
            )}
            <div className="sbSpinContent">{children}</div>
        </div>
    );
}
