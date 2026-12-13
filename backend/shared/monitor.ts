export interface Observation {
    ok: boolean;
    ms: number;
    at: string;
}

export interface SyncMonitor {
    database_ms: number;
    pending: number;
    retrying: number;
    dead: number;
    fis?: Observation;
    ldap?: Observation;
    jobs: {id:string; pallet_id:string; operation:string; status:string; attempts:number; created_at:string; available_at:string}[];
    latest: {pallet_id: string; status: string; attempts: number}[];
}

// Passive measurements from this process only. No credentials, payloads or directory information.
export const observations: {fis?: Observation; ldap?: Observation} = {};
export function observe(service: 'fis' | 'ldap', started: number, ok: boolean) {
    observations[service] = {ok, ms: Math.round(performance.now()-started), at: new Date().toISOString()};
}
