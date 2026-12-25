import * as React from "react";

export interface SvgIconProps {
    /** Extra class names appended to the icon wrapper. */
    className?: string;
    /** Rotate the inner svg by the given degrees. */
    rotate?: number;
    /** Continuously rotate the icon (loading indicator). */
    spin?: boolean;
    style?: React.CSSProperties;
    children: React.ReactNode;
}

/**
 * Minimal replacement for `@ant-design/icons`' `Icon` wrapper.
 *
 * Keeps the `anticon` class so antd components (Spin, Button, …) that still
 * style nested icons keep working, while the actual layout/animation rules
 * live in `public/shared.css` under the `sb-icon` prefix, so the icon renders
 * correctly even when no antd styles are injected into the page.
 */
export function SvgIcon({ className, rotate, spin = false, style, children }: SvgIconProps): React.JSX.Element {
    const classes = ["anticon", "sb-icon"];
    if (spin) classes.push("sb-icon-spin");
    if (className) classes.push(className);

    return (
        <span role="img" aria-hidden="true" className={classes.join(" ")} style={style}>
            {rotate ? <span style={{ display: "inline-flex", transform: `rotate(${rotate}deg)` }}>{children}</span> : children}
        </span>
    );
}

export interface LoadingIconProps {
    className?: string;
    style?: React.CSSProperties;
}

/** Spinning arc indicator, visually equivalent to antd's `LoadingOutlined`. */
export function LoadingIcon({ className, style }: LoadingIconProps): React.JSX.Element {
    return (
        <SvgIcon className={className ? `sb-icon-loading ${className}` : "sb-icon-loading"} spin style={style}>
            <svg viewBox="0 0 1024 1024" focusable="false" width="1em" height="1em" fill="currentColor">
                <path d="M988 548c-19.9 0-36-16.1-36-36 0-59.4-11.6-117-34.6-171.3a440.45 440.45 0 00-94.3-139.9 437.71 437.71 0 00-139.9-94.3C629 83.6 571.4 72 512 72c-19.9 0-36-16.1-36-36s16.1-36 36-36c69.1 0 136.2 13.5 199.3 40.3C772.3 66 827 103 874 150c47 47 83.9 101.8 109.7 162.7 26.7 63.1 40.2 130.2 40.2 199.3.1 19.9-16 36-35.9 36z" />
            </svg>
        </SvgIcon>
    );
}
