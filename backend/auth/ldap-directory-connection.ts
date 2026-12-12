import {performance} from "node:perf_hooks";
import type {Client} from "ldapts";
import {createLdapClient, LdapConnectionClosedError} from "./ldap-client";
import {classifyLdapError} from "./ldap";
import {withLdapEndpoint} from "./ldap-endpoint";

const IDLE_TIMEOUT_MS = 60_000;
const MAX_CONNECTION_AGE_MS = 10 * 60_000;

export interface LdapDirectoryConnectionTimings {
    connectionMode: "new" | "reused" | "retried";
    connectMs: number;
    connectAndBindMs: number;
}

type Connection = {client: Client; openedAt: number};
let idle: {connection: Connection; expiry: NodeJS.Timeout} | undefined;

async function close(client: Client): Promise<void> {
    try {
        await client.unbind();
    } catch {
        // ldapts closes the socket even if sending Unbind fails.
    }
}

function isReusable({client, openedAt}: Connection): boolean {
    return client.isBound && performance.now() - openedAt < MAX_CONNECTION_AGE_MS;
}

function keepIdle(connection: Connection): boolean {
    if (idle || !isReusable(connection)) return false;
    const expiry = setTimeout(() => {
        idle = undefined;
        void close(connection.client);
    }, IDLE_TIMEOUT_MS).unref();
    idle = {connection, expiry};
    return true;
}

/** Leases a connection exclusively for one read using the configured directory service account. */
export async function withDirectoryConnection<T>(
    bindUser: string,
    bindPassword: string,
    operation: (client: Client) => Promise<T>,
    timings: LdapDirectoryConnectionTimings,
): Promise<T> {
    let saved = idle?.connection;
    if (idle) {
        clearTimeout(idle.expiry);
        idle = undefined;
    }
    if (saved && !isReusable(saved)) {
        await close(saved.client);
        saved = undefined;
    }

    if (saved) {
        try {
            timings.connectionMode = "reused";
            const result = await operation(saved.client);
            if (!keepIdle(saved)) await close(saved.client);
            return result;
        } catch (error) {
            const disconnected = !saved.client.isBound || error instanceof LdapConnectionClosedError
                || classifyLdapError(error) === "unavailable";
            await close(saved.client);
            if (!disconnected) throw error;
            timings.connectionMode = "retried";
        }
    }

    return withLdapEndpoint(async (url, markConnected) => {
        const client = createLdapClient((durationMs) => {
            markConnected();
            timings.connectMs = durationMs;
        }, url);
        const openedAt = performance.now();
        let stored = false;
        try {
            await client.bind(bindUser, bindPassword);
            timings.connectAndBindMs = performance.now() - openedAt;
            const result = await operation(client);
            stored = keepIdle({client, openedAt});
            return result;
        } finally {
            if (!stored) await close(client);
        }
    });
}
