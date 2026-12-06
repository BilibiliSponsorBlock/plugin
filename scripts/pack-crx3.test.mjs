import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { extensionIdFromPublicKey, packCrx3, verifyCrx3 } from "./pack-crx3.mjs";

const scriptPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "pack-crx3.mjs");

function createTestRsaPair() {
    return crypto.generateKeyPairSync("rsa", {
        modulusLength: 2048,
        publicKeyEncoding: { type: "spki", format: "pem" },
        privateKeyEncoding: { type: "pkcs8", format: "pem" },
    });
}

test("packCrx3 and verifyCrx3 round-trip with PEM and base64-encoded private key", () => {
    const { publicKey, privateKey } = createTestRsaPair();
    const fakeZip = Buffer.from("PK\x03\x04test-zip-payload-1234567890");

    const fromPem = packCrx3({ zipBuffer: fakeZip, privateKeyPem: privateKey });
    assert.equal(fromPem.crxBuffer.subarray(0, 4).toString("ascii"), "Cr24");
    assert.equal(fromPem.crxBuffer.readUInt32LE(4), 3);

    const verifiedPem = verifyCrx3(fromPem.crxBuffer, publicKey);
    assert.equal(verifiedPem.version, 3);
    assert.equal(verifiedPem.extensionId, fromPem.extensionId);
    assert.equal(verifiedPem.zipLength, fakeZip.length);
    assert.equal(verifiedPem.rsaProofCount, 1);

    const base64PrivateKey = Buffer.from(privateKey, "utf8").toString("base64");
    const fromBase64 = packCrx3({ zipBuffer: fakeZip, privateKeyPem: base64PrivateKey });
    const verifiedBase64 = verifyCrx3(fromBase64.crxBuffer, publicKey);
    assert.equal(verifiedBase64.extensionId, fromPem.extensionId);
    assert.equal(
        verifiedBase64.extensionId,
        extensionIdFromPublicKey(crypto.createPublicKey(publicKey).export({ type: "spki", format: "der" }))
    );
});

test("verifyCrx3 rejects tampered archive or mismatched public key", () => {
    const pairA = createTestRsaPair();
    const pairB = createTestRsaPair();
    const fakeZip = Buffer.from("PK\x03\x04original-archive");

    const { crxBuffer } = packCrx3({ zipBuffer: fakeZip, privateKeyPem: pairA.privateKey });

    const tampered = Buffer.from(crxBuffer);
    tampered[tampered.length - 1] ^= 0xff;
    assert.throws(() => verifyCrx3(tampered, pairA.publicKey), /verification failed/i);

    assert.throws(() => verifyCrx3(crxBuffer, pairB.publicKey), /verification failed/i);
});

test("CLI packs and verifies via --key path and CHROME_CRX_PRIVATE_KEY env var", () => {
    const { publicKey, privateKey } = createTestRsaPair();
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "pack-crx3-test-"));
    try {
        const zipPath = path.join(tempDir, "in.zip");
        const keyPath = path.join(tempDir, "key.pem");
        const pubPath = path.join(tempDir, "pub.pem");
        const crxFromFile = path.join(tempDir, "out-file.crx");
        const crxFromEnv = path.join(tempDir, "out-env.crx");

        fs.writeFileSync(zipPath, Buffer.from("PK\x03\x04cli-zip-data"));
        fs.writeFileSync(keyPath, privateKey);
        fs.writeFileSync(pubPath, publicKey);

        execFileSync(process.execPath, [scriptPath, "--input", zipPath, "--output", crxFromFile, "--key", keyPath]);
        const verifyStdout = execFileSync(process.execPath, [scriptPath, "--verify", crxFromFile, "--pub", pubPath], {
            encoding: "utf8",
        });
        const parsed = JSON.parse(verifyStdout);
        assert.equal(parsed.version, 3);

        execFileSync(process.execPath, [scriptPath, "--input", zipPath, "--output", crxFromEnv], {
            env: {
                ...process.env,
                CHROME_CRX_PRIVATE_KEY: Buffer.from(privateKey, "utf8").toString("base64"),
            },
        });
        const envVerified = verifyCrx3(fs.readFileSync(crxFromEnv), publicKey);
        assert.equal(envVerified.extensionId, parsed.extensionId);
    } finally {
        fs.rmSync(tempDir, { recursive: true, force: true });
    }
});
