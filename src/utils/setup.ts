export function generateUserID(length = 36): string {
    const charset = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
    let result = "";
    const cryptoFuncs = typeof window === "undefined" ? crypto : window.crypto;
    if (cryptoFuncs && cryptoFuncs.getRandomValues) {
        const values = new Uint32Array(length);
        cryptoFuncs.getRandomValues(values);
        for (let i = 0; i < length; i++) {
            result += charset[values[i] % charset.length];
        }
        return result;
    } else {
        for (let i = 0; i < length; i++) {
            result += charset[Math.floor(Math.random() * charset.length)];
        }
        return result;
    }
}

const MESSAGE_TOKEN_PATTERN = /__MSG_(\w+)__/g;

function replaceMessageTokens(text: string): string {
    return text.replace(MESSAGE_TOKEN_PATTERN, (_match, v1: string) => chrome.i18n.getMessage(v1) || "");
}

function appendMessageLines(fragment: DocumentFragment, message: string): void {
    const parts = message.split(/\r?\n/);
    parts.forEach((part, index) => {
        if (index > 0) {
            fragment.appendChild(document.createElement("br"));
        }
        if (part.length > 0) {
            fragment.appendChild(document.createTextNode(part));
        }
    });
}

function localizeTextNode(textNode: Text): void {
    const raw = textNode.nodeValue ?? "";
    const parentTag = textNode.parentElement?.tagName;
    if (parentTag === "OPTION" || parentTag === "TEXTAREA") {
        textNode.nodeValue = replaceMessageTokens(raw);
        return;
    }

    // Only newlines from translated i18n messages should become <br>; HTML formatting newlines stay literal whitespace.
    const fragment = document.createDocumentFragment();
    const pattern = new RegExp(MESSAGE_TOKEN_PATTERN.source, "g");
    let lastIndex = 0;
    let hasMessageNewline = false;
    let plainText = "";
    let match: RegExpExecArray | null;

    while ((match = pattern.exec(raw)) !== null) {
        const prefix = raw.slice(lastIndex, match.index);
        if (prefix.length > 0) {
            fragment.appendChild(document.createTextNode(prefix));
            plainText += prefix;
        }

        const message = chrome.i18n.getMessage(match[1]) || "";
        if (message.includes("\n")) {
            hasMessageNewline = true;
            appendMessageLines(fragment, message);
        } else if (message.length > 0) {
            fragment.appendChild(document.createTextNode(message));
            plainText += message;
        }

        lastIndex = match.index + match[0].length;
    }

    const suffix = raw.slice(lastIndex);
    if (!hasMessageNewline) {
        textNode.nodeValue = plainText + suffix;
        return;
    }

    if (suffix.length > 0) {
        fragment.appendChild(document.createTextNode(suffix));
    }
    textNode.replaceWith(fragment);
}

export function localizeHtmlPage(): void {
    // Localize by replacing __MSG_***__ meta tags without assigning raw HTML strings
    if (document.title.includes("__MSG_")) {
        document.title = replaceMessageTokens(document.title);
    }

    const body = document.querySelector(".sponsorBlockPageBody");
    if (!body) return;

    for (const element of [body, ...Array.from(body.querySelectorAll("*"))]) {
        for (const attr of Array.from(element.attributes)) {
            if (attr.value.includes("__MSG_")) {
                element.setAttribute(attr.name, replaceMessageTokens(attr.value));
            }
        }
    }

    const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
    const textNodes: Text[] = [];
    let current = walker.nextNode();
    while (current) {
        const parentTag = current.parentElement?.tagName;
        if (
            current.nodeValue &&
            current.nodeValue.includes("__MSG_") &&
            parentTag !== "SCRIPT" &&
            parentTag !== "STYLE"
        ) {
            textNodes.push(current as Text);
        }
        current = walker.nextNode();
    }

    for (const textNode of textNodes) {
        localizeTextNode(textNode);
    }
}

export function getLocalizedMessage(text: string): string | false {
    const valNewH = text.replace(/__MSG_(\w+)__/g, function (match, v1) {
        return v1
            ? chrome.i18n.getMessage(v1).replace(/</g, "&#60;").replace(/"/g, "&quot;").replace(/\n/g, "<br/>")
            : "";
    });

    if (valNewH != text) {
        return valNewH;
    } else {
        return false;
    }
}
