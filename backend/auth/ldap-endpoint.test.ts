import {InvalidCredentialsError} from "ldapts";
import {describe, expect, it, vi} from "vitest";

vi.mock("../config", () => ({
    config: {ldap: {url: "ldaps://primary.example", fallbackUrl: "ldaps://backup.example"}},
}));

import {withLdapEndpoint} from "./ldap-endpoint";

describe("LDAP endpoint fallback", () => {
    it("uses the backup exactly once when the primary cannot connect", async () => {
        const run = vi.fn().mockRejectedValueOnce(new Error("TCP refused")).mockResolvedValueOnce("ok");
        await expect(withLdapEndpoint(run)).resolves.toBe("ok");
        expect(run.mock.calls.map(([url]) => url)).toEqual(["ldaps://primary.example", "ldaps://backup.example"]);
    });

    it("never switches endpoints after a connection was made", async () => {
        const error = new Error("LDAP operation failed");
        const run = vi.fn(async (_url: string, markConnected: () => void) => {
            markConnected();
            throw error;
        });
        await expect(withLdapEndpoint(run)).rejects.toBe(error);
        expect(run).toHaveBeenCalledOnce();
    });

    it("never repeats a rejected password", async () => {
        const error = new InvalidCredentialsError();
        const run = vi.fn().mockRejectedValue(error);
        await expect(withLdapEndpoint(run)).rejects.toBe(error);
        expect(run).toHaveBeenCalledOnce();
    });
});
