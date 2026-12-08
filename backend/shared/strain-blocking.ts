export interface StrainBlockingProject {
    id: number;
    name: string;
    blocking: boolean | null;
}

export interface StrainBlockingModel extends StrainBlockingProject {
    project_id: number;
}

export interface StrainBlockingSettings {
    blocking: boolean;
    projects: StrainBlockingProject[];
    models: StrainBlockingModel[];
}

export interface StrainBlockingChange {
    scope: 'global' | 'project' | 'model';
    id?: number;
    blocking: boolean | null;
}
