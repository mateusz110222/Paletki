import {beforeEach, describe, expect, it, vi} from "vitest";
import {SizeLimitExceededError} from "ldapts";

const mocks = vi.hoisted(() => ({
    searchLdapUsers: vi.fn(),
    lookupLdapUsersByIds: vi.fn(),
    configLdap: {
        loginDomain: "example.com",
        searchBase: "DC=example,DC=com",
        timeoutMs: 5000,
        lookupBindUser: "svc_lookup",
        lookupBindPassword: "secret-password",
        lookupApiToken: "super-secret-lookup-token",
    },
}));

vi.mock("encore.dev/api", () => {
    class TestAPIError extends Error {
        constructor(public code: string, message: string) {
            super(message);
        }
        static unauthenticated(message: string) {
            return new TestAPIError("unauthenticated", message);
        }
        static invalidArgument(message: string) {
            return new TestAPIError("invalid_argument", message);
        }
        static unavailable(message: string) {
            return new TestAPIError("unavailable", message);
        }
        static internal(message: string) {
            return new TestAPIError("internal", message);
        }
    }
    return {
        api: (_options: unknown, handler: unknown) => handler,
        APIError: TestAPIError,
    };
});

vi.mock("../config", () => ({
    config: {
        ldap: mocks.configLdap,
    },
}));

vi.mock("./ldap-client", () => ({
    createLdapClient: vi.fn(() => ({})),
}));

vi.mock("./ldap", async (importOriginal) => {
    const actual = await importOriginal<typeof import("./ldap")>();
    return {
        ...actual,
        searchLdapUsers: mocks.searchLdapUsers,
        lookupLdapUsersByIds: mocks.lookupLdapUsersByIds,
        withLdapClient: (_client: unknown, op: () => unknown) => op(),
    };
});

import {LdapDirectoryLookup, LdapDirectorySearch, verifyLookupToken} from "./ldap-directory";

beforeEach(() => {
    vi.clearAllMocks();
    mocks.configLdap.lookupBindUser = "svc_lookup";
    mocks.configLdap.lookupBindPassword = "secret-password";
    mocks.configLdap.lookupApiToken = "super-secret-lookup-token";
});

describe("LDAP directory endpoints", () => {
    it("verifies lookup tokens via Bearer or X-LDAP-Lookup-Token", () => {
        expect(verifyLookupToken("Bearer super-secret-lookup-token", undefined, "super-secret-lookup-token")).toBe(true);
        expect(verifyLookupToken(undefined, "super-secret-lookup-token", "super-secret-lookup-token")).toBe(true);
        expect(verifyLookupToken("Bearer wrong", undefined, "super-secret-lookup-token")).toBe(false);
        expect(verifyLookupToken(undefined, undefined, "")).toBe(false);
    });

    it("rejects search when lookup configuration is missing", async () => {
        mocks.configLdap.lookupApiToken = "";
        await expect(LdapDirectorySearch({query: "jan", authorization: "Bearer x"})).rejects.toMatchObject({
            code: "unavailable",
        });
    });

    it("rejects unauthorized calls", async () => {
        await expect(LdapDirectorySearch({query: "jan", authorization: "Bearer bad"})).rejects.toMatchObject({
            code: "unauthenticated",
        });
        await expect(LdapDirectoryLookup({userIds: ["jkowalski"], lookupToken: "bad"})).rejects.toMatchObject({
            code: "unauthenticated",
        });
    });

    it("validates query length and runs search", async () => {
        await expect(LdapDirectorySearch({
            query: "a",
            authorization: "Bearer super-secret-lookup-token",
        })).rejects.toMatchObject({code: "invalid_argument"});

        const expectedUsers = [{
            userId: "jkowalski",
            name: "Jan Kowalski",
            jobTitle: "Engineer",
            division: "IT",
            telephone: "100",
            email: "jan@example.com",
        }];
        mocks.searchLdapUsers.mockResolvedValue(expectedUsers);

        const result = await LdapDirectorySearch({
            query: "jan",
            limit: 500,
            authorization: "Bearer super-secret-lookup-token",
        });
        expect(result).toEqual({status: true, users: expectedUsers});
        expect(mocks.searchLdapUsers).toHaveBeenCalledWith(
            expect.anything(),
            "svc_lookup@example.com",
            "secret-password",
            "jan",
            "DC=example,DC=com",
            5000,
            250,
            expect.any(Object),
        );
    });

    it("validates userIds array and runs batch lookup", async () => {
        await expect(LdapDirectoryLookup({
            userIds: [],
            lookupToken: "super-secret-lookup-token",
        })).rejects.toMatchObject({code: "invalid_argument"});

        mocks.lookupLdapUsersByIds.mockResolvedValue([]);
        const result = await LdapDirectoryLookup({
            userIds: [" jkowalski ", ""],
            lookupToken: "super-secret-lookup-token",
        });
        expect(result).toEqual({status: true, users: []});
        expect(mocks.lookupLdapUsersByIds).toHaveBeenCalledWith(
            expect.anything(),
            "svc_lookup@example.com",
            "secret-password",
            ["jkowalski"],
            "DC=example,DC=com",
            5000,
        );
    });

    it("maps LDAP SizeLimitExceededError to invalid_argument (400)", async () => {
        mocks.searchLdapUsers.mockRejectedValue(new SizeLimitExceededError());
        await expect(LdapDirectorySearch({
            query: "ko",
            authorization: "Bearer super-secret-lookup-token",
        })).rejects.toMatchObject({code: "invalid_argument"});
    });
});
