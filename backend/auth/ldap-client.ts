import {Client} from 'ldapts';
import {performance} from 'node:perf_hooks';
import {connect, type TLSSocket} from 'node:tls';
import {config} from '../config';
import {ldapCompatibilityTlsOptions} from './ldap-tls-options';

export function createLdapClient(onSecureConnection?: (durationMs: number) => void): Client {
    return new Client({
        url: config.ldap.url,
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
        ...(onSecureConnection ? {
            createSecureConnection: (...args: unknown[]): TLSSocket => {
                const startedAt = performance.now();
                const socket: TLSSocket = Reflect.apply(connect, undefined, args);
                socket.once("secureConnect", () => onSecureConnection(performance.now() - startedAt));
                return socket;
            },
        } : {}),
    });
}
