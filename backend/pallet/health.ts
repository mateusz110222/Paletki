import {requirePalletManagementUser} from '../shared/authorization';
import {observations, type SyncMonitor} from '../shared/monitor';
import {APIError} from 'encore.dev/api';
import {api} from "encore.dev/api";
import {db} from "./db";

export const Health = api({method: "GET", path: "/healthz", expose: true},
    async (): Promise<{ok: true}> => {
        await db.queryRow`SELECT 1`;
        return {ok: true};
    },
);

export const GetSyncMonitor = api({method:'POST', path:'/pallets/sync-monitor', expose:true, auth:true},
    async ({ids,group,offset=0}: {ids: string[]; group?:string; offset?:number}): Promise<SyncMonitor> => {
        requirePalletManagementUser();
        if (ids.length > 200 || ids.some(id => id.length > 50)) throw APIError.invalidArgument('Invalid selection');
        const started = performance.now();
        await db.queryRow`SELECT 1`;
        const database_ms = Math.round(performance.now()-started);
        const queue = await db.queryRow<{pending:number; retrying:number; dead:number}>`
            SELECT count(*) FILTER (WHERE (status = 'pending' AND attempts = 0) OR (status = 'processing' AND attempts = 1))::int AS pending,
                   count(*) FILTER (WHERE (status = 'pending' AND attempts > 0) OR (status = 'processing' AND attempts > 1))::int AS retrying,
                   count(*) FILTER (WHERE status = 'dead')::int AS dead
            FROM fis_outbox WHERE status <> 'completed'`;
        const latest = ids.length ? await db.queryAll<SyncMonitor['latest'][number]>`
            SELECT f.pallet_id, f.status, f.attempts
            FROM unnest(${ids}::text[]) requested(id)
            JOIN LATERAL (
                SELECT pallet_id,status,attempts FROM fis_outbox
                WHERE pallet_id=requested.id ORDER BY id DESC LIMIT 1
            ) f ON TRUE` : [];
        if (!Number.isSafeInteger(offset) || offset < 0 || offset > 2147483647 ||
            (group !== undefined && !['pending','retrying','dead'].includes(group))) throw APIError.invalidArgument('Invalid queue');
        const jobs = group ? await db.queryAll<SyncMonitor['jobs'][number]>`
            SELECT id::text AS id,pallet_id,operation,status,attempts,
                to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at,
                to_char(available_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"') AS available_at
            FROM fis_outbox f WHERE status <> 'completed' AND
                CASE WHEN status='dead' THEN 'dead'
                     WHEN attempts > CASE WHEN status='processing' THEN 1 ELSE 0 END THEN 'retrying'
                     ELSE 'pending' END = ${group}
            ORDER BY f.id DESC LIMIT 10 OFFSET ${offset}` : [];
        return {database_ms, jobs, ...observations, ...queue!, latest};
    });
