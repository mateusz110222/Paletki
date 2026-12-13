import {observe} from '../shared/monitor';
import {Client} from 'ldapts';
import {connect as connectTcp, type Socket} from 'node:net';
import {performance} from 'node:perf_hooks';
import {connect, type TLSSocket} from 'node:tls';
import {config} from '../config';
import {ldapCompatibilityTlsOptions} from './ldap-tls-options';

export class LdapConnectionClosedError extends Error {
    readonly code = "ECONNRESET";
}

export function createLdapClient(onConnection?: (durationMs: number, tlsMs?: number) => void, url = config.ldap.url): Client {
    let opened = false;
    function startConnection(): number {
        // A directory lease must never reconnect and run a search without a new bind.
        if (opened) throw new LdapConnectionClosedError("LDAP connection closed");
        opened = true;
        return performance.now();
    }

    return new Client({
        url,
        tlsOptions: {
            rejectUnauthorized: config.ldap.rejectUnauthorized,
            ...(config.ldap.ca ? {ca: config.ldap.ca} : {}),
            ...ldapCompatibilityTlsOptions(
                config.ldap.allowLegacyServerCertificate,
                config.ldap.skipHostnameVerification,
            ),
        },
        timeout: config.ldap.timeoutMs,
        connectTimeout: config.ldap.connectTimeoutMs,
        ...(onConnection ? {
            createSecureConnection: (...args: unknown[]): TLSSocket => {
                const startedAt = startConnection();
                const socket: TLSSocket = Reflect.apply(connect, undefined, args);
                socket.once("error", () => observe('ldap',startedAt,false));
                let tcpConnectedAt: number | undefined;
                socket.once("connect", () => { tcpConnectedAt = performance.now(); });
                socket.once("secureConnect", () => {
                    observe('ldap',startedAt,true);
                    const securedAt = performance.now();
                    onConnection(securedAt - startedAt, tcpConnectedAt === undefined ? undefined : securedAt - tcpConnectedAt);
                });
                return socket;
            },
            createConnection: (...args: unknown[]): Socket => {
                const startedAt = startConnection();
                const socket: Socket = Reflect.apply(connectTcp, undefined, args);
                socket.once("error", () => observe('ldap',startedAt,false));
                socket.once("connect", () => {
                    observe('ldap',startedAt,true);
                    onConnection(performance.now() - startedAt);
                });
                return socket;
            },
        } : {}),
    });
}
