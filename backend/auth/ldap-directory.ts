import {timingSafeEqual} from "node:crypto";
import {performance} from "node:perf_hooks";
import {api, APIError, type Header} from "encore.dev/api";
import {SizeLimitExceededError} from "ldapts";
import {config} from "../config";
import {type LdapDirectoryConnectionTimings, withDirectoryConnection} from "./ldap-directory-connection";
import {
    classifyLdapError,
    type LdapDirectoryUser,
    lookupLdapUsersByIds,
    normalizeBindUser,
    searchLdapUsers,
} from "./ldap";

interface DirectoryAuthHeaders {
    authorization?: Header<"Authorization">;
    lookupToken?: Header<"X-LDAP-Lookup-Token">;
}

interface LdapDirectorySearchRequest extends DirectoryAuthHeaders {
    query: string;
    limit?: number;
}

interface LdapDirectoryLookupRequest extends DirectoryAuthHeaders {
    userIds: string[];
}

export interface LdapDirectoryResponse {
    status: boolean;
    users: LdapDirectoryUser[];
}

const DEFAULT_SEARCH_LIMIT = 100;
const MAX_SEARCH_LIMIT = 250;
const MAX_QUERY_LENGTH = 100;
const MAX_LOOKUP_IDS = 2000;

function extractSuppliedToken(authorization?: string, lookupToken?: string): string {
    const direct = lookupToken?.trim();
    if (direct) return direct;
    const match = authorization?.trim().match(/^Bearer\s+(.+)$/i);
    return match?.[1]?.trim() ?? "";
}

export function verifyLookupToken(
    authorization?: string,
    lookupToken?: string,
    expectedToken: string = config.ldap.lookupApiToken,
): boolean {
    const expected = Buffer.from(expectedToken, "utf8");
    const supplied = Buffer.from(extractSuppliedToken(authorization, lookupToken), "utf8");
    return expected.length > 0 && expected.length === supplied.length && timingSafeEqual(expected, supplied);
}

function requireDirectoryConfig(headers: DirectoryAuthHeaders): {bindUser: string; bindPassword: string} {
    const bindUser = normalizeBindUser(config.ldap.lookupBindUser, config.ldap.loginDomain);
    const bindPassword = config.ldap.lookupBindPassword;
    const expectedToken = config.ldap.lookupApiToken;

    if (!bindUser || !bindPassword || !expectedToken) {
        throw APIError.unavailable("LDAP directory lookup is not configured.");
    }
    if (!verifyLookupToken(headers.authorization, headers.lookupToken, expectedToken)) {
        throw APIError.unauthenticated("Invalid LDAP directory lookup credentials.");
    }
    return {bindUser, bindPassword};
}

function rethrowLdapError(error: unknown): never {
    if (error instanceof SizeLimitExceededError) {
        throw APIError.invalidArgument("Too many Active Directory results matched your query. Please narrow your search.");
    }
    const kind = classifyLdapError(error);
    if (kind === "invalid_credentials") {
        throw APIError.unavailable("LDAP directory service account credentials were rejected.");
    }
    if (kind === "timeout") {
        throw APIError.unavailable("The LDAP server timed out.");
    }
    if (kind === "unavailable") {
        throw APIError.unavailable("The LDAP server is currently unavailable.");
    }
    if (error instanceof APIError) throw error;
    throw APIError.internal("LDAP directory query failed.", error instanceof Error ? error : new Error(String(error)));
}

export const LdapDirectorySearch = api(
    {method: "POST", path: "/auth/ldap/search", expose: true, sensitive: true},
    async (params: LdapDirectorySearchRequest): Promise<LdapDirectoryResponse> => {
        const startedAt = performance.now();
        const {bindUser, bindPassword} = requireDirectoryConfig(params);
        const query = params.query?.trim() ?? "";
        if (query.length < 2 || query.length > MAX_QUERY_LENGTH) {
            throw APIError.invalidArgument("Search query must be between 2 and 100 characters.");
        }

        const requestedLimit = params.limit;
        const limit = typeof requestedLimit === "number" && Number.isFinite(requestedLimit)
            ? Math.min(MAX_SEARCH_LIMIT, Math.max(1, Math.trunc(requestedLimit)))
            : DEFAULT_SEARCH_LIMIT;

        const timings: LdapDirectoryConnectionTimings = {connectionMode: "new", connectMs: 0, connectAndBindMs: 0};
        let searchMs: number | undefined;
        try {
            const users = await withDirectoryConnection(
                bindUser,
                bindPassword,
                (client) => searchLdapUsers(
                    client,
                    query,
                    config.ldap.searchBase,
                    config.ldap.timeoutMs,
                    limit,
                    (durationMs) => { searchMs = durationMs; },
                ),
                timings,
            );
            const handlerMs = performance.now() - startedAt;
            const {connectMs, connectAndBindMs} = timings;
            console.info(JSON.stringify({
                event: "ldap_directory_search_timing",
                ...timings,
                bindMs: connectAndBindMs - connectMs,
                searchMs,
                handlerMs,
            }));
            return {status: true, users};
        } catch (error) {
            rethrowLdapError(error);
        }
    },
);

export const LdapDirectoryLookup = api(
    {method: "POST", path: "/auth/ldap/lookup", expose: true, sensitive: true},
    async (params: LdapDirectoryLookupRequest): Promise<LdapDirectoryResponse> => {
        const {bindUser, bindPassword} = requireDirectoryConfig(params);
        if (!Array.isArray(params.userIds)) {
            throw APIError.invalidArgument("userIds must be a non-empty array of strings.");
        }

        const userIds = params.userIds
            .filter((value): value is string => typeof value === "string")
            .map((value) => value.trim())
            .filter(Boolean);

        if (userIds.length === 0 || userIds.length > MAX_LOOKUP_IDS) {
            throw APIError.invalidArgument(`userIds must contain between 1 and ${MAX_LOOKUP_IDS} non-empty items.`);
        }

        const timings: LdapDirectoryConnectionTimings = {connectionMode: "new", connectMs: 0, connectAndBindMs: 0};
        try {
            const users = await withDirectoryConnection(
                bindUser,
                bindPassword,
                (client) => lookupLdapUsersByIds(client, userIds, config.ldap.searchBase, config.ldap.timeoutMs),
                timings,
            );
            return {status: true, users};
        } catch (error) {
            rethrowLdapError(error);
        }
    },
);
