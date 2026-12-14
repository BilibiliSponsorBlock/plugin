import { KeepalivePortLike, LocalAiKeepaliveTracker } from "../src/ai/keepalive";

function deferred<T>(): {
    promise: Promise<T>;
    resolve: (value: T) => void;
    reject: (reason?: unknown) => void;
} {
    let resolve!: (value: T) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}

function makeFakePort(disconnectImpl?: () => void): {
    port: KeepalivePortLike;
    emitPing: () => void;
    disconnectCalls: number;
} {
    const listeners: Array<() => void> = [];
    const state = { disconnectCalls: 0 };
    const port: KeepalivePortLike = {
        onMessage: {
            addListener(cb: () => void) {
                listeners.push(cb);
            },
        },
        disconnect() {
            state.disconnectCalls += 1;
            disconnectImpl?.();
        },
    };
    return {
        port,
        emitPing: () => {
            for (const cb of listeners) cb();
        },
        get disconnectCalls() {
            return state.disconnectCalls;
        },
    };
}

describe("LocalAiKeepaliveTracker", () => {
    test("tracks concurrent tasks and decrements on resolve, reject, and sync throw", async () => {
        const tracker = new LocalAiKeepaliveTracker();
        expect(tracker.activeCount).toBe(0);

        const g1 = deferred<string>();
        const g2 = deferred<string>();
        const p1 = tracker.track(() => g1.promise);
        const p2 = tracker.track(() => g2.promise);
        expect(tracker.activeCount).toBe(2);

        g1.resolve("ok");
        await expect(p1).resolves.toBe("ok");
        expect(tracker.activeCount).toBe(1);

        g2.reject(new Error("async fail"));
        await expect(p2).rejects.toThrow("async fail");
        expect(tracker.activeCount).toBe(0);

        await expect(
            tracker.track(() => {
                throw new Error("sync fail");
            })
        ).rejects.toThrow("sync fail");
        expect(tracker.activeCount).toBe(0);
    });

    test("disconnects port only after consecutive idle pings and resets idle streak when busy", async () => {
        const tracker = new LocalAiKeepaliveTracker();
        const fake = makeFakePort();
        tracker.attachPort(fake.port);

        // 1st idle ping does not disconnect yet
        fake.emitPing();
        expect(fake.disconnectCalls).toBe(0);

        // Active task resets idle streak
        const gate = deferred<void>();
        const pending = tracker.track(() => gate.promise);
        fake.emitPing();
        expect(fake.disconnectCalls).toBe(0);

        gate.resolve();
        await pending;

        // Streak was reset, so it takes 2 fresh idle pings to disconnect
        fake.emitPing();
        expect(fake.disconnectCalls).toBe(0);
        fake.emitPing();
        expect(fake.disconnectCalls).toBe(1);
    });

    test("swallows disconnect errors when port is already closed", () => {
        const tracker = new LocalAiKeepaliveTracker();
        const fake = makeFakePort(() => {
            throw new Error("already disconnected");
        });
        tracker.attachPort(fake.port);

        fake.emitPing();
        expect(() => fake.emitPing()).not.toThrow();
        expect(fake.disconnectCalls).toBe(1);
    });
});
