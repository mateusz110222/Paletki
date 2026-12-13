export interface StrainBlockingProject {
    id: number;
    name: string;
    blocking: boolean | null;
}

export interface StrainBlockingModel extends StrainBlockingProject {
    project_id: number;
    pallet_count: number;
}

export interface StrainBlockingSettings {
    blocking: boolean;
    revision: number;
    history: PolicyEntry[];
    projects: StrainBlockingProject[];
    models: StrainBlockingModel[];
}

export interface PolicyEntry {
    revision: number;
    scope: string;
    target_name: string;
    old_rule: boolean | null;
    new_rule: boolean | null;
    changed_by: string;
    changed_at: string;
}

export interface StrainBlockingChange {
    expected_revision: number;
    expected_project_id?: number;
    scope: 'global' | 'project' | 'model';
    id?: number;
    blocking: boolean | null;
}
