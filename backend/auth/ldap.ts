import {
    InvalidCredentialsError,
    SizeLimitExceededError,
    TimeLimitExceededError,
    UnavailableError,
} from "ldapts";
import type {Client, Entry} from "ldapts";
import {performance} from "node:perf_hooks";

const MAX_LOGIN_LENGTH = 256;

export interface LdapIdentity {
    accountName: string;
    bindUser: string;
}

export interface LdapUserProfile {
    fullName: string;
    department: string;
    title: string;
    username: string;
}

export interface LdapDirectoryUser {
    userId: string;
    name: string;
    jobTitle: string;
    division: string;
    telephone: string;
    email: string;
}

export type LdapClient = Pick<Client, "bind" | "search" | "unbind">;

export interface LdapSearchTimings {
    connectMs?: number;
    connectAndBindMs?: number;
    searchMs?: number;
}

export type InvalidLdapLoginReason = "invalid_format" | "mixed_formats" | "invalid_domain_login" | "invalid_upn";

export class InvalidLdapLoginError extends Error {
    constructor(readonly reason: InvalidLdapLoginReason) {
        super();
    }
}
export class LdapProfileNotFoundError extends Error {}
export class LdapProfileAmbiguousError extends Error {}

export function escapeLdapFilterValue(value: string): string {
    return value.replace(/[\\*()\0]/g, (character) => {
        switch (character) {
            case "\\":
                return "\\5c";
            case "*":
                return "\\2a";
            case "(":
                return "\\28";
            case ")":
                return "\\29";
            case "\0":
                return "\\00";
            default:
                return character;
        }
    });
}

export function parseLdapLogin(login: string, loginDomain: string): LdapIdentity {
    const normalizedLogin = login.trim();
    const containsControlOrWhitespace = [...normalizedLogin].some((character) => {
        const codePoint = character.codePointAt(0) ?? 0;
        return codePoint <= 32 || codePoint === 127;
    });

    if (
        !normalizedLogin ||
        normalizedLogin.length > MAX_LOGIN_LENGTH ||
        containsControlOrWhitespace
    ) {
        throw new InvalidLdapLoginError("invalid_format");
    }

    const hasDomainSeparator = normalizedLogin.includes("\\");
    const hasUpnSeparator = normalizedLogin.includes("@");
    if (hasDomainSeparator && hasUpnSeparator) {
        throw new InvalidLdapLoginError("mixed_formats");
    }

    if (hasDomainSeparator) {
        const parts = normalizedLogin.split("\\");
        if (parts.length !== 2 || !parts[0] || !parts[1]) {
            throw new InvalidLdapLoginError("invalid_domain_login");
        }
        return {accountName: parts[1], bindUser: normalizedLogin};
    }

    if (hasUpnSeparator) {
        const parts = normalizedLogin.split("@");
        if (parts.length !== 2 || !parts[0] || !parts[1]) {
            throw new InvalidLdapLoginError("invalid_upn");
        }
        return {accountName: parts[0], bindUser: normalizedLogin};
    }

    return {
        accountName: normalizedLogin,
        bindUser: `${normalizedLogin}@${loginDomain}`,
    };
}

export function buildUserSearchFilter(identity: LdapIdentity, originalLogin: string): string {
    const accountName = escapeLdapFilterValue(identity.accountName);
    const bindUser = escapeLdapFilterValue(identity.bindUser);
    const login = escapeLdapFilterValue(originalLogin.trim());

    return `(&(objectCategory=person)(objectClass=user)(|(userPrincipalName=${bindUser})(sAMAccountName=${accountName})(mail=${login})))`;
}

function attributeValue(entry: Entry, name: string): string {
    const value = entry[name];
    if (Array.isArray(value)) return value[0]?.toString() ?? "";
    return value?.toString() ?? "";
}

export async function authenticateLdapUser(
    client: LdapClient,
    identity: LdapIdentity,
    originalLogin: string,
    password: string,
    searchBase: string,
    timeoutMs: number,
): Promise<LdapUserProfile> {
    await client.bind(identity.bindUser, password);

    const {searchEntries} = await client.search(searchBase, {
        scope: "sub",
        filter: buildUserSearchFilter(identity, originalLogin),
        attributes: [
            "givenName",
            "sn",
            "title",
            "department",
            "userPrincipalName",
            "sAMAccountName",
        ],
        sizeLimit: 2,
        timeLimit: Math.max(1, Math.ceil(timeoutMs / 1000)),
    });

    if (searchEntries.length === 0) {
        throw new LdapProfileNotFoundError();
    }
    if (searchEntries.length > 1) {
        throw new LdapProfileAmbiguousError();
    }

    const userData = searchEntries[0];
    const givenName = attributeValue(userData, "givenName").trim();
    const surname = attributeValue(userData, "sn").trim();
    if (!givenName || !surname) {
        throw new LdapProfileNotFoundError();
    }
    return {
        fullName: `${surname}, ${givenName}`,
        department: attributeValue(userData, "department"),
        title: attributeValue(userData, "title"),
        username: attributeValue(userData, "userPrincipalName") ||
            attributeValue(userData, "sAMAccountName") ||
            identity.bindUser,
    };
}

const DIRECTORY_ATTRIBUTES = [
    "sAMAccountName",
    "cn",
    "givenName",
    "sn",
    "displayName",
    "title",
    "company",
    "department",
    "telephoneNumber",
    "mail",
];

const LOOKUP_CHUNK_SIZE = 50;

export function normalizeBindUser(bindUser: string, loginDomain: string): string {
    const trimmed = bindUser.trim();
    if (!trimmed) return "";
    if (trimmed.includes("=") || trimmed.includes("\\") || trimmed.includes("@")) {
        return trimmed;
    }
    return `${trimmed}@${loginDomain}`;
}

export function buildDirectorySearchFilter(query: string): string {
    const escaped = escapeLdapFilterValue(query.trim());
    return `(&(objectCategory=person)(objectClass=user)(anr=${escaped}))`;
}

export function buildUserIdsLookupFilter(userIds: string[]): string {
    const clauses = userIds
        .map((id) => id.trim())
        .filter(Boolean)
        .map((id) => `(sAMAccountName=${escapeLdapFilterValue(id)})`);
    return `(&(objectCategory=person)(objectClass=user)(|${clauses.join("")}))`;
}

export function mapDirectoryEntry(entry: Entry): LdapDirectoryUser {
    const userId = attributeValue(entry, "sAMAccountName").trim();
    const cn = attributeValue(entry, "cn").trim();
    const givenName = attributeValue(entry, "givenName").trim();
    const surname = attributeValue(entry, "sn").trim();
    const displayName = attributeValue(entry, "displayName").trim();
    const name = cn || (givenName && surname ? `${surname}, ${givenName}` : displayName || userId);
    const division = attributeValue(entry, "company").trim() || attributeValue(entry, "department").trim();

    return {
        userId,
        name,
        jobTitle: attributeValue(entry, "title").trim(),
        division,
        telephone: attributeValue(entry, "telephoneNumber").trim(),
        email: attributeValue(entry, "mail").trim(),
    };
}

export async function searchLdapUsers(
    client: LdapClient,
    bindUser: string,
    bindPassword: string,
    query: string,
    searchBase: string,
    timeoutMs: number,
    limit = 100,
    timings?: LdapSearchTimings,
): Promise<LdapDirectoryUser[]> {
    const bindStartedAt = performance.now();
    await client.bind(bindUser, bindPassword);
    if (timings) timings.connectAndBindMs = performance.now() - bindStartedAt;

    const searchStartedAt = performance.now();
    const {searchEntries} = await client.search(searchBase, {
        scope: "sub",
        filter: buildDirectorySearchFilter(query),
        attributes: DIRECTORY_ATTRIBUTES,
        sizeLimit: limit,
        timeLimit: Math.max(1, Math.ceil(timeoutMs / 1000)),
    });
    if (timings) timings.searchMs = performance.now() - searchStartedAt;

    return searchEntries
        .map(mapDirectoryEntry)
        .filter((user) => user.userId !== "")
        .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
}

export async function lookupLdapUsersByIds(
    client: LdapClient,
    bindUser: string,
    bindPassword: string,
    userIds: string[],
    searchBase: string,
    timeoutMs: number,
): Promise<LdapDirectoryUser[]> {
    const uniqueIds = [...new Set(userIds.map((id) => id.trim()).filter(Boolean))];
    if (uniqueIds.length === 0) return [];

    await client.bind(bindUser, bindPassword);

    const timeLimit = Math.max(1, Math.ceil(timeoutMs / 1000));
    const byId = new Map<string, LdapDirectoryUser>();

    for (let index = 0; index < uniqueIds.length; index += LOOKUP_CHUNK_SIZE) {
        const chunk = uniqueIds.slice(index, index + LOOKUP_CHUNK_SIZE);
        const {searchEntries} = await client.search(searchBase, {
            scope: "sub",
            filter: buildUserIdsLookupFilter(chunk),
            attributes: DIRECTORY_ATTRIBUTES,
            sizeLimit: chunk.length,
            timeLimit,
        });

        for (const entry of searchEntries) {
            const user = mapDirectoryEntry(entry);
            if (user.userId) {
                byId.set(user.userId.toLowerCase(), user);
            }
        }
    }

    return [...byId.values()];
}

export async function withLdapClient<T>(client: LdapClient, operation: () => Promise<T>): Promise<T> {
    try {
        return await operation();
    } finally {
        try {
            await client.unbind();
        } catch {
            // Cleanup must not replace the authentication result or the original LDAP error.
        }
    }
}

export type LdapErrorKind = "invalid_credentials" | "timeout" | "unavailable" | "profile" | "unknown";

export function classifyLdapError(error: unknown): LdapErrorKind {
    if (error instanceof InvalidCredentialsError) return "invalid_credentials";
    if (error instanceof TimeLimitExceededError) return "timeout";
    if (error instanceof UnavailableError) return "unavailable";
    if (
        error instanceof LdapProfileNotFoundError ||
        error instanceof LdapProfileAmbiguousError ||
        error instanceof SizeLimitExceededError
    ) return "profile";

    const code = error instanceof Error && "code" in error
        ? String((error as NodeJS.ErrnoException).code)
        : "";

    if (code === "ETIMEDOUT") return "timeout";
    if (error instanceof Error && /timed out/i.test(error.message)) return "timeout";
    if (["ECONNREFUSED", "ECONNRESET", "ENOTFOUND", "EHOSTUNREACH", "ENETUNREACH"].includes(code)) {
        return "unavailable";
    }

    return "unknown";
}
