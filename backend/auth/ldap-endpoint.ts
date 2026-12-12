import {InvalidCredentialsError} from "ldapts";
import {config} from "../config";

/** Allows a second endpoint only if the first connection failed before any bind could be sent. */
export async function withLdapEndpoint<T>(
    operation: (url: string, markConnected: () => void) => Promise<T>,
): Promise<T> {
    const {url, fallbackUrl} = config.ldap;
    let connected = false;
    try {
        return await operation(url, () => { connected = true; });
    } catch (error) {
        if (connected || !fallbackUrl || fallbackUrl === url || error instanceof InvalidCredentialsError) throw error;
        console.info(JSON.stringify({event: "ldap_endpoint_fallback"}));
        return operation(fallbackUrl, () => {});
    }
}
