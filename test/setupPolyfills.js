// jsdom 环境缺少部分 Node 全局，react-dom/server 需要 TextEncoder/TextDecoder
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { TextEncoder, TextDecoder } = require("util");

if (typeof global.TextEncoder === "undefined") {
    global.TextEncoder = TextEncoder;
}
if (typeof global.TextDecoder === "undefined") {
    global.TextDecoder = TextDecoder;
}

if (typeof global.__BSB_LOCAL_AI_SUPPORTED__ === "undefined") {
    global.__BSB_LOCAL_AI_SUPPORTED__ = true;
}
if (typeof global.__BSB_LOCAL_AI_WASM_ALLOWED__ === "undefined") {
    global.__BSB_LOCAL_AI_WASM_ALLOWED__ = true;
}
