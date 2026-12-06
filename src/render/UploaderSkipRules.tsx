import * as React from "react";
import { createRoot, Root } from "react-dom/client";
import UploaderSkipRulesComponent from "../components/options/UploaderSkipRulesComponent";

class UploaderSkipRules {
    private root: Root;

    constructor(element: Element) {
        this.root = createRoot(element);
        this.root.render(<UploaderSkipRulesComponent />);
    }

    destroy(): void {
        this.root.unmount();
    }
}

export default UploaderSkipRules;
