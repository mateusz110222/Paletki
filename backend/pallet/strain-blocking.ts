import {api, APIError, Header} from 'encore.dev/api';
import {requireLabUser} from '../shared/authorization';
import {t} from '../shared/i18n';
import type {StrainBlockingChange, StrainBlockingModel, StrainBlockingProject, StrainBlockingSettings} from '../shared/strain-blocking';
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
        const [blocking, projects, models] = await Promise.all([
            readGlobalStrainBlocking(),
            db.queryAll<StrainBlockingProject>`SELECT id, name, strain_blocking AS blocking FROM projects ORDER BY name, id`,
            db.queryAll<StrainBlockingModel>`SELECT id, project_id, name, strain_blocking AS blocking FROM pallet_models ORDER BY name, id`,
        ]);
        return {blocking, projects, models};
    },
);

export const UpdateStrainBlocking = api(
    {method: 'PUT', path: '/pallets/strain/blocking', expose: true, auth: true},
    async ({scope, id, blocking, acceptLanguage}: UpdateStrainBlockingParams): Promise<{status: true}> => {
        requireLabUser(acceptLanguage);
        const invalid = () => APIError.invalidArgument(t('strain_blocking_invalid', acceptLanguage));
        if (blocking !== null && typeof blocking !== 'boolean') throw invalid();
        if (scope === 'global') {
            if (id !== undefined || blocking === null) throw invalid();
            const settings = await db.queryRow<{blocking: boolean}>`
                UPDATE lab_strain_blocking SET blocking = ${blocking} WHERE singleton RETURNING blocking
            `;
            if (!settings) throw APIError.internal('LAB blocking configuration is missing.');
        } else {
            if (id === undefined || !Number.isInteger(id) || id < 1 || id > 2_147_483_647) throw invalid();
            let item: {id: number} | null;
            switch (scope) {
                case 'project':
                    item = await db.queryRow<{id: number}>`UPDATE projects SET strain_blocking = ${blocking} WHERE id = ${id} RETURNING id`;
                    break;
                case 'model':
                    item = await db.queryRow<{id: number}>`UPDATE pallet_models SET strain_blocking = ${blocking} WHERE id = ${id} RETURNING id`;
                    break;
                default:
                    throw invalid();
            }
            if (!item) throw APIError.notFound(t('strain_blocking_item_missing', acceptLanguage));
        }
        return {status: true};
    },
);
