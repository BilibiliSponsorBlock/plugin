import * as React from "react";
import { createPortal } from "react-dom";

interface ConfirmPopoverProps {
    title: React.ReactNode;
    description?: React.ReactNode;
    okText: string;
    cancelText: string;
    onConfirm: () => void;
    /** Renders the trigger; call `toggle` from its click handler and attach `ref` to it. */
    children: (props: { ref: React.Ref<HTMLButtonElement>; toggle: () => void }) => React.ReactElement;
}

interface Position {
    left: number;
    bottom: number;
}

/**
 * Confirmation bubble anchored above its trigger (replaces antd's Popconfirm).
 * Rendered next to the player so it also shows in fullscreen; closes on
 * outside clicks and Escape.
 */
export function ConfirmPopover({ title, description, okText, cancelText, onConfirm, children }: ConfirmPopoverProps): React.JSX.Element {
    const anchor = React.useRef<HTMLButtonElement>(null);
    const popup = React.useRef<HTMLDivElement>(null);
    const [position, setPosition] = React.useState<Position | null>(null);

    const close = React.useCallback(() => setPosition(null), []);
    const toggle = React.useCallback(() => {
        setPosition((current) => {
            if (current || !anchor.current) return null;
            const rect = anchor.current.getBoundingClientRect();
            const view = anchor.current.ownerDocument.defaultView;
            return { left: rect.left + rect.width / 2, bottom: (view?.innerHeight ?? 0) - rect.top + 8 };
        });
    }, []);

    React.useEffect(() => {
        if (!position) return undefined;
        const doc = anchor.current?.ownerDocument ?? document;
        const onPointerDown = (event: Event) => {
            const target = event.target as Node;
            if (!popup.current?.contains(target) && !anchor.current?.contains(target)) close();
        };
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === "Escape") close();
        };
        doc.addEventListener("pointerdown", onPointerDown, true);
        doc.addEventListener("keydown", onKeyDown, true);
        return () => {
            doc.removeEventListener("pointerdown", onPointerDown, true);
            doc.removeEventListener("keydown", onKeyDown, true);
        };
    }, [position, close]);

    const container = anchor.current?.closest<HTMLElement>(".bpx-player-container") ?? anchor.current?.ownerDocument.body;

    return (
        <>
            {children({ ref: anchor, toggle })}
            {position && container &&
                createPortal(
                    <div
                        ref={popup}
                        className="sbConfirmPopover"
                        role="alertdialog"
                        style={{ left: position.left, bottom: position.bottom }}
                        onClick={(event) => event.stopPropagation()}
                    >
                        <div className="sbConfirmPopoverTitle">{title}</div>
                        {description && <div className="sbConfirmPopoverDescription">{description}</div>}
                        <div className="sbConfirmPopoverButtons">
                            <button type="button" className="sbConfirmPopoverCancel" onClick={close}>
                                {cancelText}
                            </button>
                            <button
                                type="button"
                                className="sbConfirmPopoverOk"
                                onClick={() => {
                                    close();
                                    onConfirm();
                                }}
                            >
                                {okText}
                            </button>
                        </div>
                    </div>,
                    container
                )}
        </>
    );
}
