import dotenv from "dotenv";
import {resolve} from "node:path";
import {readFileSync} from "node:fs";
import * as tls from "node:tls";

const workingDirectory = process.cwd();
const initialDirectory = process.env.INIT_CWD;
const envPaths = [
    resolve(workingDirectory, ".env.development"),
    resolve(workingDirectory, "../.env.development"),
    ...(initialDirectory
        ? [resolve(initialDirectory, ".env.development"), resolve(initialDirectory, "../.env.development")]
        : []),
    resolve(workingDirectory, ".env"),
    resolve(workingDirectory, "../.env"),
    ...(initialDirectory
        ? [resolve(initialDirectory, ".env"), resolve(initialDirectory, "../.env")]
        : []),
];

// Production receives its environment from Compose, never from development files.
if (process.env.ENCORE_ENV !== "production") {
    dotenv.config({path: envPaths, quiet: true});
}

function requiredEnv(name: string): string {
    const value = process.env[name]?.trim();

    if (!value) {
        throw new Error(`Missing required environment variable: ${name}`);
    }

    return value;
}

function positiveIntegerEnv(name: string): number {
    const rawValue = requiredEnv(name);
    const value = Number(rawValue);

    if (!Number.isInteger(value) || value <= 0) {
        throw new Error(`${name} must be a positive integer`);
    }

    return value;
}

function optionalPositiveIntegerEnv(name: string, defaultValue: number): number {
    const rawValue = process.env[name]?.trim();
    if (!rawValue) return defaultValue;

    const value = Number(rawValue);
    if (!Number.isInteger(value) || value <= 0) {
        throw new Error(`${name} must be a positive integer`);
    }

    return value;
}

function booleanEnv(name: string): boolean {
    const value = requiredEnv(name).toLowerCase();

    if (value !== "true" && value !== "false") {
        throw new Error(`${name} must be either true or false`);
    }

    return value === "true";
}

function optionalBooleanEnv(name: string, defaultValue: boolean): boolean {
    const value = process.env[name]?.trim().toLowerCase();
    if (!value) return defaultValue;
    if (value !== "true" && value !== "false") {
        throw new Error(`${name} must be either true or false`);
    }
    return value === "true";
}

function optionalFileEnv(name: string): Buffer | undefined {
    const path = process.env[name]?.trim();
    if (!path) return undefined;

    try {
        return readFileSync(resolve(path));
    } catch (error) {
        throw new Error(`Cannot read file configured by ${name}: ${path}`, {cause: error});
    }
}

function optionalSecretEnv(name: string): string {
    const filePath = process.env[`${name}_FILE`]?.trim();
    if (filePath) {
        try {
            return readFileSync(resolve(filePath), "utf8").trim();
        } catch (error) {
            throw new Error(`Cannot read file configured by ${name}_FILE: ${filePath}`, {cause: error});
        }
    }
    return process.env[name]?.trim() ?? "";
}

function ldapCertificateAuthorities(): Array<string | Buffer> {
    const customCertificate = optionalFileEnv("LDAP_CA_CERT_PATH");
    const tlsWithSystemCertificates = tls as typeof tls & {
        getCACertificates?: (type: "system") => string[];
    };
    const systemCertificates = tlsWithSystemCertificates.getCACertificates?.("system") ?? [];

    return [
        ...tls.rootCertificates,
        ...systemCertificates,
        ...(customCertificate ? [customCertificate] : []),
    ];
}

function validateLdapUrl(name: string, value: string): string {
    let url: URL;

    try {
        url = new URL(value);
    } catch {
        throw new Error(`${name} must be a valid LDAP URL`);
    }

    if (url.protocol !== "ldap:" && url.protocol !== "ldaps:") {
        throw new Error(`${name} must use ldap:// or ldaps://`);
    }
    if (url.username || url.password || !["", "/"].includes(url.pathname) || url.search || url.hash) {
        throw new Error(`${name} may only contain the protocol, host, and port`);
    }
    if (process.env.ENCORE_ENV === "production" && url.protocol !== "ldaps:") {
        throw new Error(`Production ${name} must use ldaps://`);
    }

    return value;
}

const ldapUrl = validateLdapUrl("LDAP_URL", requiredEnv("LDAP_URL"));
const ldapFallback = process.env.LDAP_FALLBACK_URL?.trim();
const ldapFallbackUrl = ldapFallback ? validateLdapUrl("LDAP_FALLBACK_URL", ldapFallback) : undefined;
const ldapRejectUnauthorized = booleanEnv("LDAP_TLS_REJECT_UNAUTHORIZED");

if (process.env.ENCORE_ENV === "production") {
    if (!ldapRejectUnauthorized) {
        throw new Error("LDAP_TLS_REJECT_UNAUTHORIZED must be true in production");
    }
}

export const config = Object.freeze({
    auth: Object.freeze({
        sessionTtlMinutes: optionalPositiveIntegerEnv("AUTH_SESSION_TTL_MINUTES", 720),
    }),
    apacs: Object.freeze({
        server: process.env.APACS_DB_SERVER?.trim() ?? "",
        port: optionalPositiveIntegerEnv("APACS_DB_PORT", 1433),
        database: process.env.APACS_DB_NAME?.trim() || "APACS",
        user: process.env.APACS_DB_USER?.trim() ?? "",
        encrypt: optionalBooleanEnv("APACS_DB_ENCRYPT", true),
        trustServerCertificate: optionalBooleanEnv("APACS_DB_TRUST_CERTIFICATE", false),
        connectionTimeout: optionalPositiveIntegerEnv("APACS_DB_CONNECTION_TIMEOUT_MS", 5000),
        requestTimeout: optionalPositiveIntegerEnv("APACS_DB_REQUEST_TIMEOUT_MS", 5000),
    }),
    ldap: Object.freeze({
        url: ldapUrl,
        fallbackUrl: ldapFallbackUrl,
        loginDomain: requiredEnv("LDAP_LOGIN_DOMAIN"),
        searchBase: requiredEnv("LDAP_SEARCH_BASE"),
        timeoutMs: positiveIntegerEnv("LDAP_TIMEOUT_MS"),
        connectTimeoutMs: positiveIntegerEnv("LDAP_CONNECT_TIMEOUT_MS"),
        rejectUnauthorized: ldapRejectUnauthorized,
        allowLegacyServerCertificate: booleanEnv("LDAP_TLS_ALLOW_LEGACY_SERVER_CERT"),
        skipHostnameVerification: optionalBooleanEnv("LDAP_TLS_SKIP_HOSTNAME_VERIFICATION", true),
        ca: ldapCertificateAuthorities(),
        lookupBindUser: process.env.LDAP_LOOKUP_BIND_USER?.trim() ?? "",
        lookupBindPassword: optionalSecretEnv("LDAP_LOOKUP_BIND_PASSWORD"),
        lookupApiToken: optionalSecretEnv("LDAP_LOOKUP_API_TOKEN"),
    }),
    fis: Object.freeze({
        router1Url: requiredEnv("FIS1_ROUTER_URL"),
        router2Url: requiredEnv("FIS2_ROUTER_URL"),
        requestTimeoutMs: optionalPositiveIntegerEnv("FIS_REQUEST_TIMEOUT_MS", 10_000),
        outboxWorkerToken: process.env.FIS_OUTBOX_WORKER_TOKEN_FILE
            ? readFileSync(process.env.FIS_OUTBOX_WORKER_TOKEN_FILE, "utf8").trim()
            : process.env.FIS_OUTBOX_WORKER_TOKEN?.trim() ?? "",
        outboxCompletedRetentionDays: optionalPositiveIntegerEnv("FIS_OUTBOX_COMPLETED_RETENTION_DAYS", 30),
    }),
    fisGroups: Object.freeze({
        itGroups: Object.freeze(["fisadmin_group", "admin_group"]),
        urGroup: process.env.FIS_UR_GROUP?.trim() || "Maintenance",
        meGroup: process.env.FIS_ME_GROUP?.trim() || "proceng",
    }),
});
