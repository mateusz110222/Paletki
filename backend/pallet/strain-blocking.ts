import {api, APIError, Header} from 'encore.dev/api';
import {requireLabUser} from '../shared/authorization';
import {t} from '../shared/i18n';
import type {PolicyEntry, StrainBlockingChange, StrainBlockingModel, StrainBlockingProject, StrainBlockingSettings} from '../shared/strain-blocking';
import {db} from './db';

interface LocalizedRequest {
    acceptLanguage?: Header<'Accept-Language'>;
}

interface UpdateStrainBlockingParams extends StrainBlockingChange, LocalizedRequest {}

export async function readGlobalStrainBlocking(): Promise<boolean> {
    const settings = await db.queryRow<{blocking: boolean}>`SELECT blocking FROM lab_strain_blocking`;
    if (!settings) throw APIError.internal('LAB blocking configuration is missing.');
    return settings.blocking;
}

export const GetStrainBlocking = api(
    {method: 'GET', path: '/pallets/strain/blocking', expose: true, auth: true},
    async ({acceptLanguage}: LocalizedRequest): Promise<StrainBlockingSettings> => {
        requireLabUser(acceptLanguage);
        await using tx = await db.begin();
        await tx.exec`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY`;
        const current = await tx.queryRow<{blocking: boolean; revision: number}>`SELECT blocking, revision FROM lab_strain_blocking WHERE singleton`;
        if (!current) throw APIError.internal('LAB blocking configuration is missing.');
        const projects = await tx.queryAll<StrainBlockingProject>`SELECT id, name, strain_blocking AS blocking FROM projects ORDER BY name,id`;
        const models = await tx.queryAll<StrainBlockingModel>`SELECT m.id, m.project_id, m.name, m.strain_blocking AS blocking, count(p.id)::int AS pallet_count
            FROM pallet_models m LEFT JOIN pallets p ON p.model_id=m.id AND p.deleted_at IS NULL
            GROUP BY m.id ORDER BY m.name,m.id`;
        const history = await tx.queryAll<PolicyEntry>`
            SELECT revision, scope, target_name, old_rule, new_rule, changed_by,
                   to_char(changed_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"') AS changed_at
            FROM lab_policy_history ORDER BY revision DESC LIMIT 50`;
        await tx.commit();
        return {...current, projects, models, history};
    },
);

export const UpdateStrainBlocking = api(
    {method: 'PUT', path: '/pallets/strain/blocking', expose: true, auth: true},
    async ({scope, id, blocking, expected_revision, expected_project_id, acceptLanguage}: UpdateStrainBlockingParams): Promise<{status: true}> => {
        const auth = requireLabUser(acceptLanguage);
        const invalid = () => APIError.invalidArgument(t('strain_blocking_invalid', acceptLanguage));
        const conflict = () => APIError.aborted(acceptLanguage?.startsWith('en')
            ? 'The policy or project changed. Reload the settings.' : 'Reguły lub projekt zmieniły się. Odśwież ustawienia.');
        if (blocking !== null && typeof blocking !== 'boolean') throw invalid();
        if (!Number.isSafeInteger(expected_revision)) throw invalid();
        await using tx = await db.begin();
        const current = await tx.queryRow<{blocking: boolean; revision: number}>`
            SELECT blocking, revision FROM lab_strain_blocking WHERE singleton FOR UPDATE`;
        if (!current || current.revision !== expected_revision) throw conflict();
        let previous: boolean | null = current.blocking;
        let name = 'FIS';
        if (scope === 'global') {
            if (id !== undefined || blocking === null) throw invalid();
            await tx.exec`UPDATE lab_strain_blocking SET blocking = ${blocking} WHERE singleton`;
        } else {
            if (!id || !Number.isInteger(id) || id < 1 || id > 2147483647) throw invalid();
            if (scope !== 'project' && scope !== 'model') throw invalid();
            const item = scope === 'project'
                ? await tx.queryRow<{name: string; rule: boolean | null}>`
                    SELECT name, strain_blocking AS rule FROM projects WHERE id = ${id} FOR UPDATE`
                : await tx.queryRow<{name: string; rule: boolean | null}>`
                    SELECT p.name || ' / ' || m.name AS name, m.strain_blocking AS rule
                    FROM pallet_models m JOIN projects p ON p.id=m.project_id
                    WHERE m.id = ${id} AND m.project_id = ${expected_project_id ?? null}::int FOR UPDATE OF m`;
            if (!item) throw conflict();
            name = item.name;
            previous = item.rule;
            if (scope === 'project') await tx.exec`UPDATE projects SET strain_blocking = ${blocking} WHERE id = ${id}`;
            else await tx.exec`UPDATE pallet_models SET strain_blocking = ${blocking} WHERE id = ${id}`;
        }
        await tx.exec`UPDATE lab_strain_blocking SET revision = revision + 1 WHERE singleton`;
        await tx.exec`INSERT INTO lab_policy_history (revision,scope,target_id,target_name,old_rule,new_rule,changed_by)
            VALUES (${current.revision + 1},${scope},${id ?? null},${name},${previous},${blocking},${auth.userID})`;
        await tx.commit();
        return {status: true};
    },
);
