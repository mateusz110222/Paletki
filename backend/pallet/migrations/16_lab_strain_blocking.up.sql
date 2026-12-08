CREATE TABLE lab_strain_blocking (
    singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
    blocking BOOLEAN NOT NULL
);

INSERT INTO lab_strain_blocking (blocking) VALUES (FALSE);

ALTER TABLE projects ADD COLUMN strain_blocking BOOLEAN;
ALTER TABLE pallet_models ADD COLUMN strain_blocking BOOLEAN;

CREATE VIEW pallet_strain_enforcement AS
SELECT strain.id, strain.strain_status,
       settings.blocking AND COALESCE(model.strain_blocking, project.strain_blocking, TRUE) AS blocking
FROM pallets pallet
JOIN projects project ON project.id = pallet.project_id
JOIN pallet_models model ON model.id = pallet.model_id AND model.project_id = pallet.project_id
JOIN pallet_strain_status strain ON strain.id = pallet.id
CROSS JOIN lab_strain_blocking settings;
