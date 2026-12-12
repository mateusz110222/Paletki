import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";

vi.mock("./ldap-client", () => ({
    createLdapClient: vi.fn(),
    LdapConnectionClosedError: class extends Error {},
}));
vi.mock("../config", () => ({config: {ldap: {url: "ldaps://primary.example"}}}));

import {createLdapClient, LdapConnectionClosedError} from "./ldap-client";
import {type LdapDirectoryConnectionTimings, withDirectoryConnection} from "./ldap-directory-connection";

function fakeConnection() {
    let bound = false;
    return {
        get isBound() { return bound; },
        bind: vi.fn(async () => { bound = true; }),
        unbind: vi.fn(async () => { bound = false; }),
    };
}

function registerConnection() {
    const client = fakeConnection();
    vi.mocked(createLdapClient).mockImplementationOnce((onConnection) => {
        onConnection?.(1);
        return client as unknown as ReturnType<typeof createLdapClient>;
    });
    return client;
}

function timings(): LdapDirectoryConnectionTimings {
    return {connectionMode: "new", connectMs: 0, connectAndBindMs: 0};
}

function lease<T>(operation: Parameters<typeof withDirectoryConnection<T>>[2], timing = timings()) {
    return withDirectoryConnection("directory@example.com", "test-password", operation, timing);
}

beforeEach(() => {
    vi.resetAllMocks();
    vi.useFakeTimers();
});

afterEach(async () => {
    await vi.runOnlyPendingTimersAsync();
    vi.useRealTimers();
});

describe("LDAP directory connection leasing", () => {
    it("binds once for sequential requests and closes the idle connection after a minute", async () => {
        const client = registerConnection();
        const warm = timings();
        expect(await lease(async (connection) => connection)).toBe(client);
        expect(await lease(async (connection) => connection, warm)).toBe(client);
        expect(client.bind).toHaveBeenCalledExactlyOnceWith("directory@example.com", "test-password");
        expect(warm).toEqual({connectionMode: "reused", connectMs: 0, connectAndBindMs: 0});
        expect(client.unbind).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(60_000);
        expect(client.unbind).toHaveBeenCalledOnce();
    });

    it("gives concurrent requests independent connections and retains at most one idle client", async () => {
        const first = registerConnection();
        const second = registerConnection();
        let finish!: (value: string) => void;
        const inFlight = new Promise<string>((resolve) => { finish = resolve; });
        const a = lease(async (connection) => {
            expect(connection).toBe(first);
            return inFlight;
        });
        expect(await lease(async (connection) => connection)).toBe(second);
        finish("done");
        await expect(a).resolves.toBe("done");
        expect(first.unbind).toHaveBeenCalledOnce();
        expect(second.unbind).not.toHaveBeenCalled();
    });

    it("rebinds a fresh connection and retries a read if a reused socket closes", async () => {
        const stale = registerConnection();
        const fresh = registerConnection();
        await lease(async () => []);
        const metric = timings();
        const read = vi.fn().mockRejectedValueOnce(new LdapConnectionClosedError()).mockResolvedValueOnce(["user"]);
        await expect(lease(read, metric)).resolves.toEqual(["user"]);
        expect(read.mock.calls.map(([connection]) => connection)).toEqual([stale, fresh]);
        expect(stale.unbind).toHaveBeenCalledOnce();
        expect(fresh.bind).toHaveBeenCalledOnce();
        expect(metric.connectionMode).toBe("retried");
    });

    it("does not retry application errors on a healthy reused socket", async () => {
        const client = registerConnection();
        await lease(async () => []);
        const error = new Error("validation failure");
        const read = vi.fn().mockRejectedValue(error);
        await expect(lease(read)).rejects.toBe(error);
        expect(read).toHaveBeenCalledOnce();
        expect(client.unbind).toHaveBeenCalledOnce();
    });
});
