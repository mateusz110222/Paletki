import {api, APIError, Gateway, Header} from "encore.dev/api";
import {performance} from "node:perf_hooks";
import {authHandler} from "encore.dev/auth";
import {getAuthData} from "~encore/auth";
import {LoginResponse, UserData} from "../shared/types";
import {t} from "../shared/i18n";
import {config} from "../config";
import {
    authenticateLdapUser,
    classifyLdapError,
    InvalidLdapLoginError,
    parseLdapLogin,
    withLdapClient,
} from "./ldap";
import type {LdapUserProfile} from "./ldap";
import {createSessionToken, extractBearerToken, hashSessionToken} from "./session-token";
import {fisGroupAccess} from "./permissions";
import {getFisGroups} from "./fis-groups";
import {apacsDbPassword} from "./secrets";
import {findActiveCardOperator} from "./apacs";
import {createLdapClient} from "./ldap-client";
import {withLdapEndpoint} from "./ldap-endpoint";
import type {AuthData} from "../shared/auth-data";
import {palletsDatabase as db} from "../shared/persistence";

interface LoginRequest {
    login: string;
    password: string;
    acceptLanguage?: Header<"Accept-Language">;
}

interface LocalizedRequest {
    acceptLanguage?: Header<"Accept-Language">;
}

interface CardLoginRequest extends LocalizedRequest {
    identifier: string;
}

interface AuthParams extends LocalizedRequest {
    authorization?: Header<"Authorization">;
}

interface SessionRow {
    username: string;
    full_name: string;
    department: string;
    title: string;
    expires_at: Date;
}

interface CreatedSession {
    token: string;
    expiresAt: Date;
}

async function createSession(user: UserData): Promise<CreatedSession> {
    const token = createSessionToken();
    const tokenHash = hashSessionToken(token);
    const expiresAt = new Date(Date.now() + config.auth.sessionTtlMinutes * 60_000);

    await db.exec`
        DELETE FROM auth_sessions
        WHERE token_hash IN (
            SELECT token_hash FROM auth_sessions WHERE expires_at <= NOW() LIMIT 100
        )
    `;
    await db.exec`
        INSERT INTO auth_sessions (
            token_hash, username, full_name, department, title, role, expires_at
        ) VALUES (
            ${tokenHash}::text, ${user.username}, ${user.FullName}, ${user.department}, ${user.title},
            ${user.role}, ${expiresAt}
        )
    `;

    return {token, expiresAt};
}

function loginResponse(message: string, user: UserData, session: CreatedSession): LoginResponse {
    return {
        status: true,
        message,
        data: user,
        token: session.token,
        expires_at: session.expiresAt.toISOString(),
    };
}

export const authentication = authHandler<AuthParams, AuthData>(async (params) => {
    const token = extractBearerToken(params.authorization);
    if (!token) throw APIError.unauthenticated(t("auth_session_invalid", params.acceptLanguage));

    const sessionHash = hashSessionToken(token);
    const session = await db.queryRow<SessionRow>`
        SELECT username, full_name, department, title, expires_at
        FROM auth_sessions
        WHERE token_hash::text = ${sessionHash}
          AND expires_at > NOW()
    `;

    if (!session || session.username.startsWith("operator:")) throw APIError.unauthenticated(t("auth_session_invalid", params.acceptLanguage));

    let access = fisGroupAccess([], config.fisGroups.itGroups, config.fisGroups.urGroup, config.fisGroups.meGroup);
    if (!session.username.startsWith("apacs:")) {
        try {
            access = fisGroupAccess(await getFisGroups(session.username), config.fisGroups.itGroups, config.fisGroups.urGroup, config.fisGroups.meGroup);
        } catch {
            throw APIError.unavailable(t("fis_groups_unavailable", params.acceptLanguage));
        }
    }

    return {
        userID: session.username,
        fullName: session.full_name,
        department: session.department,
        title: session.title,
        hasITDepartmentAccess: access.has_it_department_access,
        hasURDepartmentAccess: access.has_ur_department_access,
        hasMEDepartmentAccess: access.has_me_department_access,
        hasLabAccess: access.has_lab_access,
        sessionHash,
    };
});

export const gateway = new Gateway({authHandler: authentication});

export const Login = api(
    {method: "POST", path: "/auth/login", expose: true, sensitive: true},
    async (params: LoginRequest): Promise<LoginResponse> => {
        const startedAt = performance.now();
        const lang = params.acceptLanguage;
        const normalizedLogin = params.login?.trim();
        const password = params.password;

        if (!normalizedLogin || !password) {
            throw APIError.invalidArgument(t("login_password_required", lang));
        }

        let identity;
        try {
            identity = parseLdapLogin(normalizedLogin, config.ldap.loginDomain);
        } catch (error) {
            if (error instanceof InvalidLdapLoginError) {
                throw APIError.invalidArgument(t("auth_invalid_login_format", lang));
            }
            throw error;
        }

        let connectMs: number | undefined;
        let tlsMs: number | undefined;
        let connectAndBindMs: number | undefined;
        let userData: LdapUserProfile;
        try {
            userData = await withLdapEndpoint((url, markConnected) => {
                const client = createLdapClient((durationMs, handshakeMs) => {
                    markConnected();
                    connectMs = durationMs;
                    tlsMs = handshakeMs;
                }, url);
                return withLdapClient(client, () => authenticateLdapUser(
                    client,
                    identity,
                    normalizedLogin,
                    password,
                    config.ldap.searchBase,
                    config.ldap.timeoutMs,
                    (durationMs) => { connectAndBindMs = durationMs; },
                ));
            });
        } catch (error) {
            const errorKind = classifyLdapError(error);

            if (errorKind === "invalid_credentials") {
                throw APIError.unauthenticated(t("auth_invalid_credentials", lang));
            }
            if (errorKind === "timeout") {
                throw APIError.unavailable(t("auth_timeout", lang));
            }
            if (errorKind === "unavailable") {
                throw APIError.unavailable(t("auth_unavailable", lang));
            }
            if (errorKind === "profile") {
                throw APIError.internal(t("auth_profile_error", lang), error as Error);
            }
            if (error instanceof APIError) throw error;

            const cause = error instanceof Error ? error : new Error(String(error));
            throw APIError.internal(t("auth_error", lang), cause);
        }

        let access;
        const fisGroupsStartedAt = performance.now();
        try {
            access = fisGroupAccess(await getFisGroups(userData.username), config.fisGroups.itGroups, config.fisGroups.urGroup, config.fisGroups.meGroup);
        } catch {
            throw APIError.unavailable(t("fis_groups_unavailable", lang));
        }
        const fisGroupsMs = performance.now() - fisGroupsStartedAt;
        const user: UserData = {
            FullName: userData.fullName,
            department: userData.department,
            title: userData.title,
            username: userData.username,
            role: access.has_it_department_access || access.has_ur_department_access || access.has_me_department_access || access.has_lab_access ? "staff" : "operator",
            ...access,
            is_guest: false,
        };

        const response = loginResponse(t("auth_success", lang), user, await createSession(user));
        console.info(JSON.stringify({
            event: "ldap_login_timing",
            connectMs,
            tlsMs,
            bindMs: connectMs !== undefined && connectAndBindMs !== undefined ? connectAndBindMs - connectMs : undefined,
            ldapMs: fisGroupsStartedAt - startedAt,
            fisGroupsMs,
            handlerMs: performance.now() - startedAt,
        }));
        return response;
    },
);

export const CardLogin = api(
    {method: "POST", path: "/auth/card-login", expose: true, sensitive: true},
    async (params: CardLoginRequest): Promise<LoginResponse> => {
        const lang = params.acceptLanguage;
        const identifier = params.identifier?.trim();
        if (!identifier || !/^\d{1,30}$/.test(identifier)) {
            throw APIError.invalidArgument(t("auth_card_invalid_format", lang));
        }
        if (!config.apacs.server || !config.apacs.user || !apacsDbPassword()) {
            throw APIError.unavailable(t("auth_card_not_configured", lang));
        }
        let operator;
        try {
            operator = await findActiveCardOperator(identifier);
        } catch {
            throw APIError.unavailable(t("auth_card_unavailable", lang));
        }
        if (!operator) throw APIError.unauthenticated(t("auth_card_rejected", lang));
        const user: UserData = {
            FullName: operator.fullName,
            department: "",
            title: "Operator",
            username: `apacs:${operator.externalId}`,
            role: "operator",
            has_it_department_access: false,
            has_ur_department_access: false,
            has_me_department_access: false,
            has_lab_access: false,
            is_guest: false,
        };
        return loginResponse(t("auth_success", lang), user, await createSession(user));
    },
);

export const Logout = api(
    {method: "POST", path: "/auth/logout", expose: true, auth: true},
    async (params: LocalizedRequest): Promise<{message: string}> => {
        const auth = getAuthData();
        if (!auth) throw APIError.unauthenticated(t("auth_session_invalid", params.acceptLanguage));

        await db.exec`DELETE FROM auth_sessions WHERE token_hash::text = ${auth.sessionHash}`;
        return {message: t("auth_logout_success", params.acceptLanguage)};
    },
);
