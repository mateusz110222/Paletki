import {api, APIError, Header, Query} from "encore.dev/api";
import type {Max, Min} from "encore.dev/validate";
import {db} from "./db";
import {AuditLog, Pallet, PALLET_STATUSES, PalletStatus, PalletMachine} from "../shared/types";
import {t} from "../shared/i18n";
import {
    encodeAuditChanges,
    encodeAuditDescription,
    localizeAuditLog,
} from "./audit-description";
import {requirePalletManagementUser, requireMaintenanceUser} from "../shared/authorization";
import {
    type FisUnit,
    type MaxCycles,
    type NestCount,
    type PalletID,
    type ShortText,
    isFisSafeText,
    isSafePositiveInteger,
    calculateRangeMaxCycles,
    expandPalletRange,
    normalizePalletId,
} from "../shared/validation";
import {type AuditLogRecord, type PalletRecord, toPalletDTO} from "./models";
import {enqueueFisDelete, enqueueFisMigration, enqueueFisSync} from "./fis-outbox";

interface LocalizedRequest {
    acceptLanguage?: Header<"Accept-Language">;
}

export interface GetAllPalletsResponse {
    pallets: Pallet[];
    next_cursor?: number;
    total_count?: number;
    summary?: {
        total: number;
        active: number;
        blocked_or_maintenance: number;
    };
}

interface GetPalletParams extends LocalizedRequest {
    pallet_id: string;
    include_deleted?: Query<boolean>;
}

interface GetPalletHistoryParams extends LocalizedRequest {
    pallet_id: string;
    history_limit?: Query<number & Min<1> & Max<200>>;
    history_before_id?: Query<number & Min<1>>;
}

export interface GetPalletResponse {
    pallet: Pallet;
}

interface PalletPageParams extends LocalizedRequest {
    limit?: Query<number & Min<1> & Max<200>>;
    maintenance_only?: Query<boolean>;
    after_id?: Query<number & Min<0>>;
    offset?: Query<number & Min<0>>;
    query?: Query<string>;
    project?: Query<string>;
    model?: Query<string>;
    status?: Query<string>;
    machine?: Query<string>;
    fis?: Query<number & Min<1> & Max<2>>;
    sort_by?: Query<string>;
    sort_dir?: Query<string>;
}

interface AuditPageParams extends LocalizedRequest {
    limit?: Query<number & Min<1> & Max<500>>;
    before_id?: Query<number & Min<1>>;
}

interface AddPalletParams extends LocalizedRequest {
    machine: PalletMachine;
    pallet_id: PalletID;
    project: ShortText;
    model: ShortText;
    max_cycles: MaxCycles;
    nests: NestCount;
    status: PalletStatus;
    block_reason?: string | null;
    fis: FisUnit;
}

export interface AddPalletResponse {
    status: boolean;
    pallet_id: string;
}

interface AddPalletRangeParams extends LocalizedRequest {
    machine: PalletMachine;
    first_pallet_id: PalletID;
    last_pallet_id: PalletID;
    project: ShortText;
    model: ShortText;
    max_cycles: MaxCycles;
    cycle_step_every?: number & Min<1> & Max<100>;
    cycle_step_amount?: MaxCycles;
    nests: NestCount;
    status: PalletStatus;
    block_reason?: string | null;
    fis: FisUnit;
}

export interface AddPalletRangeResponse {
    status: true;
    pallet_ids: string[];
    created: number;
}

interface UpdatePalletParams extends LocalizedRequest {
    expected_updated_at?: string;
    machine?: PalletMachine;
    pallet_id: string;
    fis?: FisUnit | null;
    nests?: NestCount | null;
    max_cycles?: MaxCycles | null;
    status?: PalletStatus | null;
    block_reason?: string | null;
}

interface DeletePalletParams extends LocalizedRequest {
    pallet_id: string;
}

export interface UpdatePalletResponse {
    status: boolean;
    pallet_id: string;
}

export interface DeletePalletResponse extends UpdatePalletResponse {
    message: string;
}

interface AuditHistoryResponse {
    history: AuditLog[];
    next_cursor?: number;
}

export type GetPalletHistoryResponse = AuditHistoryResponse;

function isPalletStatus(status: string): status is PalletStatus {
    return PALLET_STATUSES.includes(status as PalletStatus);
}

export const GetAllPallets = api(
    {method: "GET", path: "/pallets", expose: true, auth: true},
    async (params: PalletPageParams): Promise<GetAllPalletsResponse> => {
        const limit = params.limit ?? 200;
        const afterId = params.after_id ?? null;
        const offset = params.offset ?? null;
        const search = params.query?.trim().toUpperCase();
        const searchPattern = search ? `%${search.replace(/[\\%_]/g, "\\$&")}%` : null;
        const project = params.project && params.project !== "ALL" ? params.project : null;
        const model = params.model && params.model !== "ALL" ? params.model : null;
        const status = params.status && params.status !== "ALL" ? params.status : null;
        const machine = params.machine && params.machine !== "ALL" ? params.machine : null;
        const fis = params.fis ?? null;

        if (offset !== null) {
            const allowedSort = new Set(["pallet_id", "project", "model", "fis", "nests", "current_cycles", "status", "created_by", "created_at"]);
            const sortBy = params.sort_by && allowedSort.has(params.sort_by) ? params.sort_by : "pallet_id";
            const sortDir = params.sort_dir === "desc" ? "desc" : "asc";
            const [rows, countRow, summaryRow] = await Promise.all([
                db.queryAll<PalletRecord>`
                    SELECT * FROM pallet_details
                    WHERE deleted_at IS NULL
                      AND (${project}::text IS NULL OR project = ${project})
                      AND (${model}::text IS NULL OR model = ${model})
                      AND (${status}::text IS NULL OR (
                          CASE WHEN ${status} = 'Unavailable' THEN status <> 'Active' ELSE status = ${status} END
                      ))
                      AND (${machine}::text IS NULL OR machine = ${machine})
                      AND (${fis}::int IS NULL OR fis = ${fis})
                      AND (${searchPattern}::text IS NULL OR (
                          UPPER(pallet_id) LIKE ${searchPattern} OR
                          UPPER(project) LIKE ${searchPattern} OR
                          UPPER(model) LIKE ${searchPattern} OR
                          UPPER(machine) LIKE ${searchPattern} OR
                          UPPER(created_by) LIKE ${searchPattern}
                      ))
                    ORDER BY
                        CASE WHEN ${sortBy} = 'pallet_id' AND ${sortDir} = 'asc' THEN pallet_id END ASC,
                        CASE WHEN ${sortBy} = 'pallet_id' AND ${sortDir} = 'desc' THEN pallet_id END DESC,
                        CASE WHEN ${sortBy} = 'project' AND ${sortDir} = 'asc' THEN LOWER(project) END ASC,
                        CASE WHEN ${sortBy} = 'project' AND ${sortDir} = 'desc' THEN LOWER(project) END DESC,
                        CASE WHEN ${sortBy} = 'model' AND ${sortDir} = 'asc' THEN LOWER(model) END ASC,
                        CASE WHEN ${sortBy} = 'model' AND ${sortDir} = 'desc' THEN LOWER(model) END DESC,
                        CASE WHEN ${sortBy} = 'fis' AND ${sortDir} = 'asc' THEN fis END ASC,
                        CASE WHEN ${sortBy} = 'fis' AND ${sortDir} = 'desc' THEN fis END DESC,
                        CASE WHEN ${sortBy} = 'nests' AND ${sortDir} = 'asc' THEN nests END ASC,
                        CASE WHEN ${sortBy} = 'nests' AND ${sortDir} = 'desc' THEN nests END DESC,
                        CASE WHEN ${sortBy} = 'current_cycles' AND ${sortDir} = 'asc' THEN current_cycles END ASC,
                        CASE WHEN ${sortBy} = 'current_cycles' AND ${sortDir} = 'desc' THEN current_cycles END DESC,
                        CASE WHEN ${sortBy} = 'status' AND ${sortDir} = 'asc' THEN status END ASC,
                        CASE WHEN ${sortBy} = 'status' AND ${sortDir} = 'desc' THEN status END DESC,
                        CASE WHEN ${sortBy} = 'created_by' AND ${sortDir} = 'asc' THEN LOWER(created_by) END ASC,
                        CASE WHEN ${sortBy} = 'created_by' AND ${sortDir} = 'desc' THEN LOWER(created_by) END DESC,
                        CASE WHEN ${sortBy} = 'created_at' AND ${sortDir} = 'asc' THEN created_at END ASC,
                        CASE WHEN ${sortBy} = 'created_at' AND ${sortDir} = 'desc' THEN created_at END DESC,
                        id ASC
                    LIMIT ${limit} OFFSET ${offset}
                `,
                db.queryRow<{total: number}>`
                    SELECT COUNT(*)::int AS total FROM pallet_details
                    WHERE deleted_at IS NULL
                      AND (${project}::text IS NULL OR project = ${project})
                      AND (${model}::text IS NULL OR model = ${model})
                      AND (${status}::text IS NULL OR (
                          CASE WHEN ${status} = 'Unavailable' THEN status <> 'Active' ELSE status = ${status} END
                      ))
                      AND (${machine}::text IS NULL OR machine = ${machine})
                      AND (${fis}::int IS NULL OR fis = ${fis})
                      AND (${searchPattern}::text IS NULL OR (
                          UPPER(pallet_id) LIKE ${searchPattern} OR
                          UPPER(project) LIKE ${searchPattern} OR
                          UPPER(model) LIKE ${searchPattern} OR
                          UPPER(machine) LIKE ${searchPattern} OR
                          UPPER(created_by) LIKE ${searchPattern}
                      ))
                `,
                db.queryRow<{total: number; active: number}>`
                    SELECT COUNT(*)::int AS total,
                           COUNT(*) FILTER (WHERE status = 'Active')::int AS active
                    FROM pallets WHERE deleted_at IS NULL
                `,
            ]);
            const totalAll = summaryRow?.total ?? 0;
            const activeAll = summaryRow?.active ?? 0;
            return {
                pallets: rows.map(row => toPalletDTO(row, params.acceptLanguage)),
                total_count: countRow?.total ?? 0,
                summary: {
                    total: totalAll,
                    active: activeAll,
                    blocked_or_maintenance: totalAll - activeAll,
                },
            };
        }

        const rows = await db.queryAll<PalletRecord>`
            SELECT * FROM pallet_details
            WHERE deleted_at IS NULL
              AND (${!params.maintenance_only} OR status IN ('Damaged','Washing_Required')
                   OR (status = 'Active' AND max_cycles > 0 AND current_cycles >= max_cycles * 0.8))
              AND (${afterId}::bigint IS NULL OR id > ${afterId})
              AND (${project}::text IS NULL OR project = ${project})
              AND (${model}::text IS NULL OR model = ${model})
              AND (${status}::text IS NULL OR (
                  CASE WHEN ${status} = 'Unavailable' THEN status <> 'Active' ELSE status = ${status} END
              ))
              AND (${machine}::text IS NULL OR machine = ${machine})
              AND (${fis}::int IS NULL OR fis = ${fis})
              AND (${searchPattern}::text IS NULL OR (
                  UPPER(pallet_id) LIKE ${searchPattern} OR
                  UPPER(project) LIKE ${searchPattern} OR
                  UPPER(model) LIKE ${searchPattern} OR
                  UPPER(machine) LIKE ${searchPattern} OR
                  UPPER(created_by) LIKE ${searchPattern}
              ))
            ORDER BY id
            LIMIT ${limit + 1}
        `;
        const hasMore = rows.length > limit;
        return {
            pallets: rows.slice(0, limit).map(row => toPalletDTO(row, params.acceptLanguage)),
            next_cursor: hasMore ? rows[limit - 1]?.id : undefined,
        };
    },
);

export const GetPallet = api(
    {method: "GET", path: "/pallets/:pallet_id", expose: true, auth: true},
    async (params: GetPalletParams): Promise<GetPalletResponse> => {
        const includeDeleted = params.include_deleted ?? false;
        if (includeDeleted) requireMaintenanceUser();
        const palletId = normalizePalletId(params.pallet_id);
        if (!palletId) throw APIError.invalidArgument(t("pallet_id_empty", params.acceptLanguage));

        const pallet = await db.queryRow<PalletRecord>`
            SELECT * FROM pallet_details WHERE pallet_id = ${palletId} AND (deleted_at IS NULL OR ${includeDeleted})
        `;
        if (!pallet) throw APIError.notFound(t("pallet_not_found", params.acceptLanguage));

        return {pallet: toPalletDTO(pallet, params.acceptLanguage)};
    },
);

export const GetPalletHistory = api(
    {method: "GET", path: "/pallets/:pallet_id/history", expose: true, auth: true},
    async (params: GetPalletHistoryParams): Promise<GetPalletHistoryResponse> => {
        requireMaintenanceUser();
        const palletId = normalizePalletId(params.pallet_id);
        if (!palletId) throw APIError.invalidArgument(t("pallet_id_empty", params.acceptLanguage));

        const exists = await db.queryRow<{exists: boolean}>`
            SELECT EXISTS(SELECT 1 FROM pallet_details WHERE pallet_id = ${palletId}) AS exists
        `;
        if (!exists?.exists) throw APIError.notFound(t("pallet_not_found", params.acceptLanguage));

        const limit = params.history_limit ?? 200;
        const rows = params.history_before_id === undefined
            ? await db.queryAll<AuditLogRecord>`
                SELECT * FROM pallet_audit_logs
                WHERE pallet_id = ${palletId}
                ORDER BY id DESC LIMIT ${limit + 1}
            `
            : await db.queryAll<AuditLogRecord>`
                SELECT * FROM pallet_audit_logs
                WHERE pallet_id = ${palletId} AND id < ${params.history_before_id}
                ORDER BY id DESC LIMIT ${limit + 1}
            `;
        const hasMore = rows.length > limit;
        return {
            history: rows.slice(0, limit).map((log) => localizeAuditLog(log, params.acceptLanguage)),
            next_cursor: hasMore ? rows[limit - 1]?.id : undefined,
        };
    },
);

export const GetAllPalletHistory = api(
    {method: "GET", path: "/pallets/audit-history", expose: true, auth: true},
    async (params: AuditPageParams): Promise<AuditHistoryResponse> => {
        requirePalletManagementUser();
        const limit = params.limit ?? 500;
        const rows = params.before_id === undefined
            ? await db.queryAll<AuditLogRecord>`
                SELECT * FROM pallet_audit_logs ORDER BY id DESC LIMIT ${limit + 1}
            `
            : await db.queryAll<AuditLogRecord>`
                SELECT * FROM pallet_audit_logs
                WHERE id < ${params.before_id}
                ORDER BY id DESC LIMIT ${limit + 1}
            `;
        const hasMore = rows.length > limit;
        return {
            history: rows.slice(0, limit).map((log) => localizeAuditLog(log, params.acceptLanguage)),
            next_cursor: hasMore ? rows[limit - 1]?.id : undefined,
        };
    },
);

export const AddPallet = api(
    {method: "POST", path: "/pallets", expose: true, auth: true},
    async (params: AddPalletParams): Promise<AddPalletResponse> => {
        const lang = params.acceptLanguage;
        const palletId = normalizePalletId(params.pallet_id);
        const requestedProject = params.project?.trim();
        const requestedModel = params.model?.trim();
        const fis = params.fis;
        if (!["WSM", "SSM", "COAT"].includes(params.machine)) throw APIError.invalidArgument(t("machine_invalid", params.acceptLanguage));
        const status = params.status;
        const operator = requirePalletManagementUser().fullName;

        if (!palletId) throw APIError.invalidArgument(t("pallet_id_empty", lang));
        if (!requestedProject) throw APIError.invalidArgument(t("project_required", lang));
        if (!requestedModel) throw APIError.invalidArgument(t("model_required", lang));
        if (fis !== 1 && fis !== 2) throw APIError.invalidArgument(t("fis_unsupported", lang));
        if (!isFisSafeText(requestedProject) || !isFisSafeText(requestedModel)) {
            throw APIError.invalidArgument(t("fis_text_invalid", lang));
        }
        if (!isPalletStatus(status)) throw APIError.invalidArgument(t("status_invalid", lang, {status}));
        if (status === "Blocked" && !params.block_reason?.trim()) {
            throw APIError.invalidArgument(t("block_reason_required", lang));
        }
        if (!isSafePositiveInteger(params.max_cycles) || !isSafePositiveInteger(params.nests)) {
            throw APIError.invalidArgument(t("integer_required", lang));
        }

        try {
            await using tx = await db.begin();
            await tx.exec`LOCK TABLE projects, pallet_models IN SHARE MODE`;
            const catalogEntry = await tx.queryRow<{project: string; model: string; project_id: number; model_id: number}>`
                SELECT projects.name AS project, pallet_models.name AS model, projects.id AS project_id, pallet_models.id AS model_id
                FROM pallet_models
                JOIN projects ON projects.id = pallet_models.project_id
                WHERE LOWER(TRIM(projects.name)) = LOWER(TRIM(${requestedProject}))
                  AND LOWER(TRIM(pallet_models.name)) = LOWER(TRIM(${requestedModel}))
            `;
            if (!catalogEntry) throw APIError.invalidArgument(t("model_not_registered", lang));
            const {project, model, project_id, model_id} = catalogEntry;
            const existing = await tx.queryRow<Pick<PalletRecord, "deleted_at">>`
                SELECT deleted_at FROM pallets WHERE pallet_id = ${palletId} FOR UPDATE
            `;

            if (existing) {
                if (existing.deleted_at === null) {
                    throw APIError.alreadyExists(t("pallet_exists", lang));
                }

                await tx.exec`
                    UPDATE pallets
                    SET project_id = ${project_id},
                        model_id = ${model_id},
                        max_cycles = ${params.max_cycles},
                        current_cycles = 0,
                        total_cycles = 0,
                        nests = ${params.nests},
                        status = ${status},
                        block_reason = ${params.block_reason?.trim() ?? null},
                        fis = ${fis}, machine = ${params.machine},
                        created_at = NOW(),
                        created_by = ${operator},
                        updated_at = NOW(),
                        updated_by = ${operator},
                        deleted_at = NULL,
                        deleted_by = NULL,
                        last_operation_description = ${encodeAuditDescription("audit_registered")}
                    WHERE pallet_id = ${palletId}
                `;
            } else {
                await tx.exec`
                    INSERT INTO pallets (
                        pallet_id, project_id, model_id, max_cycles, nests, status, block_reason,
                        fis, machine, created_by, updated_by, last_operation_description
                    ) VALUES (
                        ${palletId}, ${project_id}, ${model_id}, ${params.max_cycles}, ${params.nests}, ${status},
                        ${params.block_reason?.trim() ?? null}, ${fis}, ${params.machine}, ${operator}, ${operator},
                        ${encodeAuditDescription("audit_registered")}
                    )
                `;
            }

            await enqueueFisSync(tx, fis, {pallet_id: palletId, project, model}, operator);
            await tx.commit();
        } catch (error: unknown) {
            if (error instanceof APIError) throw error;

            const errorMessage = error instanceof Error ? error.message : String(error);
            if (errorMessage.includes("23505") || errorMessage.includes("duplicate key value")) {
                throw APIError.alreadyExists(t("pallet_exists", lang));
            }
            throw APIError.internal(t("database_error", lang), error instanceof Error ? error : undefined);
        }

        return {status: true, pallet_id: palletId};
    },
);

/**
 * Atomically creates a numbered family of pallets. The final two characters
 * are interpreted as a zero-padded number, for example, LINE-A-01 ... LINE-A-12.
 */
export const AddPalletRange = api(
    {method: "POST", path: "/pallets/range", expose: true, auth: true},
    async (params: AddPalletRangeParams): Promise<AddPalletRangeResponse> => {
        const lang = params.acceptLanguage;
        const palletIds = expandPalletRange(params.first_pallet_id, params.last_pallet_id);
        const requestedProject = params.project?.trim();
        const requestedModel = params.model?.trim();
        const fis = params.fis;
        if (!["WSM", "SSM", "COAT"].includes(params.machine)) throw APIError.invalidArgument(t("machine_invalid", params.acceptLanguage));
        const status = params.status;
        const operator = requirePalletManagementUser().fullName;

        if (!palletIds) throw APIError.invalidArgument(t("pallet_range_invalid", lang));
        if (!requestedProject) throw APIError.invalidArgument(t("project_required", lang));
        if (!requestedModel) throw APIError.invalidArgument(t("model_required", lang));
        if (fis !== 1 && fis !== 2) throw APIError.invalidArgument(t("fis_unsupported", lang));
        if (!isFisSafeText(requestedProject) || !isFisSafeText(requestedModel)) {
            throw APIError.invalidArgument(t("fis_text_invalid", lang));
        }
        if (!isPalletStatus(status)) throw APIError.invalidArgument(t("status_invalid", lang, {status}));
        if (status === "Blocked" && !params.block_reason?.trim()) {
            throw APIError.invalidArgument(t("block_reason_required", lang));
        }
        if (!isSafePositiveInteger(params.max_cycles) || !isSafePositiveInteger(params.nests)) {
            throw APIError.invalidArgument(t("integer_required", lang));
        }
        const palletMaxCycles = palletIds.map((_, index) => calculateRangeMaxCycles(
            params.max_cycles,
            index,
            params.cycle_step_every,
            params.cycle_step_amount,
        ));
        if (palletMaxCycles.some((maxCycles) => maxCycles === null)) {
            throw APIError.invalidArgument(t("cycle_step_invalid", lang));
        }

        try {
            await using tx = await db.begin();
            await tx.exec`LOCK TABLE projects, pallet_models IN SHARE MODE`;
            const catalogEntry = await tx.queryRow<{project: string; model: string; project_id: number; model_id: number}>`
                SELECT projects.name AS project, pallet_models.name AS model, projects.id AS project_id, pallet_models.id AS model_id
                FROM pallet_models
                JOIN projects ON projects.id = pallet_models.project_id
                WHERE LOWER(TRIM(projects.name)) = LOWER(TRIM(${requestedProject}))
                  AND LOWER(TRIM(pallet_models.name)) = LOWER(TRIM(${requestedModel}))
            `;
            if (!catalogEntry) throw APIError.invalidArgument(t("model_not_registered", lang));
            const {project, model, project_id, model_id} = catalogEntry;
            for (const [index, palletId] of palletIds.entries()) {
                const maxCycles = palletMaxCycles[index]!;
                const existing = await tx.queryRow<Pick<PalletRecord, "deleted_at">>`
                    SELECT deleted_at FROM pallets WHERE pallet_id = ${palletId} FOR UPDATE
                `;
                if (existing?.deleted_at === null) {
                    throw APIError.alreadyExists(t("pallet_exists", lang));
                }

                if (existing) {
                    await tx.exec`
                        UPDATE pallets
                        SET project_id = ${project_id}, model_id = ${model_id}, max_cycles = ${maxCycles},
                            current_cycles = 0, total_cycles = 0, nests = ${params.nests}, status = ${status},
                            block_reason = ${params.block_reason?.trim() ?? null}, fis = ${fis}, machine = ${params.machine},
                            created_at = NOW(), created_by = ${operator}, updated_at = NOW(), updated_by = ${operator},
                            deleted_at = NULL, deleted_by = NULL,
                            last_operation_description = ${encodeAuditDescription("audit_registered")}
                        WHERE pallet_id = ${palletId}
                    `;
                } else {
                    await tx.exec`
                        INSERT INTO pallets (
                            pallet_id, project_id, model_id, max_cycles, nests, status, block_reason,
                            fis, machine, created_by, updated_by, last_operation_description
                        ) VALUES (
                            ${palletId}, ${project_id}, ${model_id}, ${maxCycles}, ${params.nests}, ${status},
                            ${params.block_reason?.trim() ?? null}, ${fis}, ${params.machine}, ${operator}, ${operator},
                            ${encodeAuditDescription("audit_registered")}
                        )
                    `;
                }
                await enqueueFisSync(tx, fis, {pallet_id: palletId, project, model}, operator);
            }
            await tx.commit();
        } catch (error: unknown) {
            if (error instanceof APIError) throw error;
            const errorMessage = error instanceof Error ? error.message : String(error);
            if (errorMessage.includes("23505") || errorMessage.includes("duplicate key value")) {
                throw APIError.alreadyExists(t("pallet_exists", lang));
            }
            throw APIError.internal(t("database_error", lang), error instanceof Error ? error : undefined);
        }

        return {status: true, pallet_ids: palletIds, created: palletIds.length};
    },
);

export const UpdatePallet = api(
    {method: "PUT", path: "/pallets/:pallet_id", expose: true, auth: true},
    async (params: UpdatePalletParams): Promise<UpdatePalletResponse> => {
        const lang = params.acceptLanguage;
        const palletId = normalizePalletId(params.pallet_id);
        const operator = requirePalletManagementUser().fullName;
        if (!palletId) throw APIError.invalidArgument(t("pallet_id_empty", lang));

        try {
            await using tx = await db.begin();
            const existing = await tx.queryRow<PalletRecord>`
                SELECT a.*, p.name AS project, m.name AS model
                FROM pallets a JOIN projects p ON p.id = a.project_id
                JOIN pallet_models m ON m.id = a.model_id AND m.project_id = a.project_id
                WHERE a.pallet_id = ${palletId} AND a.deleted_at IS NULL
                FOR UPDATE OF a
            `;
            if (!existing) throw APIError.notFound(t("pallet_not_found", lang));
            if (params.expected_updated_at !== undefined && Date.parse(params.expected_updated_at) !== new Date(existing.updated_at).getTime()) {
                throw APIError.aborted(lang?.startsWith('en') ? 'Pallet changed. Refresh and reopen the editor.'
                    : 'Dane palety zmieniły się. Odśwież tabelę i otwórz edycję ponownie.');
            }
            const newFis = params.fis ?? existing.fis;
            const newMachine = params.machine ?? existing.machine;
            if (!["WSM", "SSM", "COAT"].includes(newMachine)) throw APIError.invalidArgument(t("machine_invalid", lang));
            const newNests = params.nests ?? existing.nests;
            const newMaxCycles = params.max_cycles ?? existing.max_cycles;
            const newStatus = params.status ?? existing.status;
            const newBlockReason = newStatus === "Blocked" ? (params.block_reason ?? existing.block_reason)
                : newStatus === existing.status ? existing.block_reason : null;

            if (newFis !== 1 && newFis !== 2) throw APIError.invalidArgument(t("fis_unsupported", lang));
            if (!isSafePositiveInteger(newNests) || !isSafePositiveInteger(newMaxCycles)) {
                throw APIError.invalidArgument(t("integer_required", lang));
            }
            if (!newStatus || !isPalletStatus(newStatus)) {
                throw APIError.invalidArgument(t("status_invalid", lang, {status: String(newStatus)}));
            }
            if (newStatus === "Blocked" && !newBlockReason?.trim()) {
                throw APIError.invalidArgument(t("block_reason_required", lang));
            }
            if (existing.status === "Damaged" && newStatus === "Washing_Required") {
                throw APIError.failedPrecondition(t("report_washing_damaged", lang));
            }

            if (existing.status === "Blocked" && newStatus !== "Blocked" && !params.block_reason?.trim()) throw APIError.invalidArgument(t("unblock_comment_required", lang));

            const changes: Parameters<typeof encodeAuditChanges>[0] = [];
            if (existing.machine !== newMachine) changes.push({key: "audit_change_machine", variables: {from: existing.machine, to: newMachine}});
            if (existing.fis !== newFis) changes.push({key: "audit_change_fis", variables: {from: existing.fis ?? 0, to: newFis}});
            if (existing.nests !== newNests) changes.push({key: "audit_change_nests", variables: {from: existing.nests, to: newNests}});
            if (existing.max_cycles !== newMaxCycles) changes.push({key: "audit_change_max_cycles", variables: {from: existing.max_cycles, to: newMaxCycles}});

            const changedBlockReason = newStatus === "Blocked"
                && (existing.status !== "Blocked" || newBlockReason?.trim() !== existing.block_reason?.trim())
                ? newBlockReason : undefined;
            const description = changes.length > 0
                ? encodeAuditChanges(changes, changedBlockReason)
                : encodeAuditDescription("audit_edited", {}, changedBlockReason);
            const finalDescription = existing.status === "Blocked" && newStatus !== "Blocked"
                ? encodeAuditDescription("audit_unblocked", {}, params.block_reason) : description;

            await tx.exec`
                UPDATE pallets
                SET machine = ${newMachine}, fis = ${newFis}, nests = ${newNests}, max_cycles = ${newMaxCycles}, status = ${newStatus},
                    block_reason = ${newBlockReason}, updated_at = NOW(), updated_by = ${operator},
                    last_operation_description = ${finalDescription}
                WHERE pallet_id = ${palletId}
            `;

            if (existing.fis !== newFis) {
                await enqueueFisMigration(
                    tx,
                    existing.fis,
                    newFis,
                    {pallet_id: existing.pallet_id, project: existing.project, model: existing.model},
                    operator,
                );
            }
            await tx.commit();
            return {status: true, pallet_id: palletId};
        } catch (error: unknown) {
            if (error instanceof APIError) throw error;
            throw APIError.internal(t("database_error", lang), error instanceof Error ? error : undefined);
        }
    },
);

export const DeletePallet = api(
    {method: "DELETE", path: "/pallets/:pallet_id", expose: true, auth: true},
    async (params: DeletePalletParams): Promise<DeletePalletResponse> => {
        const lang = params.acceptLanguage;
        const operator = requirePalletManagementUser().fullName;
        const palletId = normalizePalletId(params.pallet_id);
        if (!palletId) throw APIError.invalidArgument(t("pallet_id_empty", lang));

        try {
            await using tx = await db.begin();
            const pallet = await tx.queryRow<Pick<PalletRecord, "fis">>`
                SELECT fis FROM pallets
                WHERE pallet_id = ${palletId} AND deleted_at IS NULL
                FOR UPDATE
            `;
            if (!pallet) throw APIError.notFound(t("pallet_not_found", lang));
            await tx.exec`DELETE FROM production_stations WHERE pallet_id = ${palletId}`;
            await tx.exec`
                UPDATE pallets
                SET deleted_at = NOW(), deleted_by = ${operator}, updated_at = NOW(), updated_by = ${operator},
                    last_operation_description = ${encodeAuditDescription("audit_deleted")}
                WHERE pallet_id = ${palletId} AND deleted_at IS NULL
            `;
            await enqueueFisDelete(tx, pallet.fis, palletId);
            await tx.commit();
        } catch (error: unknown) {
            if (error instanceof APIError) throw error;
            throw APIError.internal(t("database_error", lang), error instanceof Error ? error : undefined);
        }

        return {status: true, pallet_id: palletId, message: t("pallet_deleted", lang)};
    },
);
