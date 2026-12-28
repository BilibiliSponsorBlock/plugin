module.exports = {
    "roots": [
        "test"
    ],
    "setupFiles": [
        "<rootDir>/test/setupPolyfills.js"
    ],
    "transform": {
        "^.+\\.tsx?$": ["ts-jest", {
            tsconfig: {
                module: "CommonJS",
                moduleResolution: "Node10",
                ignoreDeprecations: "6.0"
            }
        }]
    },
    "reporters": ["default", "github-actions"]
};
