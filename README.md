# Paletki — Pallet Management & Lifecycle Tracking System

[![Node.js](https://img.shields.io/badge/Node.js-24-green.svg)](https://nodejs.org/)
[![pnpm](https://img.shields.io/badge/pnpm-11.25.0-orange.svg)](https://pnpm.io/)
[![Encore.dev](https://img.shields.io/badge/Backend-Encore.dev-blue.svg)](https://encore.dev/)
[![React](https://img.shields.io/badge/Frontend-React%2019-61dafb.svg)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-7-blue.svg)](https://www.typescriptlang.org/)

**Paletki** is a production-grade web application and integration platform designed to streamline the management, tracking, and servicing of physical pallets across factory production and wave/selective soldering lines.

The system enforces automated lifecycle workflows, cycle limit tracking, FIS group-based access with Active Directory / LDAP login, barcode scanning, and reliable asynchronous synchronization with industrial **FIS (Factory Information System)** routers.

---

## Key Features

### 1. Pallet Lifecycle & Inventory Tracking
* **Real-Time Statuses**: `Active`, `Washing_Required`, `Damaged`, and `Blocked`.
* **Automatic Washing Trigger**: Database triggers automatically transition pallets to `Washing_Required` when `current_cycles >= max_cycles`.
* **Soft Deletion & Reactivation**: Pallets can be safely deleted (soft-delete). Re-registering an existing deleted pallet ID reactivates it cleanly without unique constraint collisions.
* **Audit Trail**: Every change (creation, status update, parameter edit, blocking, deletion, reactivation) is logged with localized change descriptions and operator attribution.
* **Audit Trail Export**: Full export of audit logs to JSON/CSV for compliance and analysis.
* **Project Model Catalog**: Pallet models are registered once per project. The pallet form first selects a project and then exposes only models assigned to that project. ME/IT can change a model’s project in its catalog edit dialog; all linked pallets, including archived ones, move together with IDs, counters and history preserved. Active pallets are queued for FIS synchronization. Duplicate model names in the destination are rejected. Migration 10 enables the atomic move through the existing database relationship. Move requests include `expected_project_id`; a changed source project is rejected, and rename-only saves omit the project. Migration 11 expands employee-name fields to 256 characters, matching APACS sessions.
* **Copy Pallet Data**: An inventory action pre-fills a new-pallet form from an existing pallet while requiring a new pallet ID.
* **Numbered Range Registration**: The add dialog can atomically create a complete pallet range when IDs share a prefix and use the final two digits as the sequence number (for example `PROJECT-01` through `PROJECT-12`).

### 2. Role-Based Access Control (FIS Groups)
Users authenticate with Active Directory / LDAP. The backend checks group membership via the FIS router (`FIS1_ROUTER_URL?job=GetUserGroup`) at login and on authenticated requests (cached for 60 seconds per user). If FIS group lookup fails, privileged access is unavailable.
* **IT (`fisadmin_group` or `admin_group`)**: Full access to all panels, including pallet management, audit exports, maintenance and LAB.
* **UR (`FIS_UR_GROUP`, default `Maintenance`)**: Access to the Maintenance Panel to repair damaged pallets, service pallets requiring washing, log service notes, and reset cycle counters.
* **ME (`FIS_ME_GROUP`, default `proceng`)**: Access to pallet management and maintenance panels.
* **Operator Card Login**: Operators enter or scan an active APACS card number to access the scanner and report defects. LDAP remains available for staff. Card login never grants IT/UR/ME privileges.

Configure `APACS_DB_SERVER`, `APACS_DB_USER` and `APACS_DB_PASSWORD` (Encore secret `APACSDBPassword`) using `.env.example`. The backend needs SQL Server connectivity and read-only `SELECT` on `dbo.TCARDISSUE` and `dbo.TCARDHOLDERS`. TLS encryption is enabled and certificate verification required by default. Missing configuration or an APACS outage disables card login without disabling LDAP. APACS connection/query failures log only the failure stage and an allowed driver code, never card numbers, passwords or raw error messages. Nginx limits card login to 5 requests/minute per IP with a burst of 5; keep the backend behind this ingress.

Only numeric card numbers (1–30 digits) are supported, including leading zeros. UID pairing is not supported. Card ownership must be unambiguous and the assignment active with valid dates, unless APACS overrides the dates. Employee names from APACS identify operations in history. Card validity is checked at login; sessions retain `AUTH_SESSION_TTL_MINUTES` (default 720). Knowing a valid number is sufficient to sign in: this does not prove physical card possession. Migration 9 removes old manual operator sessions; LDAP sessions and operation history are retained. The old `/auth/operator-session` endpoint is removed.

### 3. Industrial FIS Integration & Transactional Outbox
* **Dual FIS Support**: Full compatibility with both **FIS 1** and **FIS 2** routers.
* **Transactional Outbox Pattern**: Pallet updates enqueue durable FIS sync events inside the same PostgreSQL transaction.
* **Resilient Worker & Reconciler**: Dedicated background containers (`fis-outbox-worker` and `fis-reconciler`) consume jobs with lease locking, exponential backoff retries, and daily consistency audits. Jobs are claimed individually just before execution, with a unique lease token guarding completion and failure updates (migration 12). Reconciliation locks pallet snapshots before enqueueing, preserving order with deletion and edits. A temporary FIS router outage never rolls back pallet operations.
* **Bounded Outbox Retention**: Completed jobs are removed in batches after the configured retention period; pending, processing, and dead jobs are preserved.
* **Dedicated Machine Ingress Port**: Separate network port (`FIS_INGRESS_PORT`, default `4000`) for soldering machines calling `/fis/*`, isolating factory equipment from management UI endpoints.

### 4. Operator Barcode Scanner UI & Maintenance Suite
* **Fast Barcode Workflow**: Instant barcode input handling with custom audio cues (success/error chimes) and hotkeys (`1`, `2`) for reporting common faults in seconds.
* **Transparent Error Handling**: Direct presentation of backend validation and business rule messages (e.g. duplicate IDs, invalid status transitions) instead of generic placeholders.
* **Bilingual Localization**: Full Polish (PL) and English (EN) support across all views, audit records, and server messages.
* **Safe Session & Export Handling**: Expired browser sessions are rejected during restoration, and CSV exports neutralize spreadsheet formulas in user-controlled fields.

### 5. Administrative Workflow
1. Register a project with **Add New Project**.
2. Register one or more project-specific models with **Add New Model**.
3. Add a pallet by entering its ID, selecting the project, and then choosing a model from the filtered list.
4. To create a similar pallet, use the **Copy** action in the inventory table. Project, model, cycle limit, nests, and FIS are copied, while the new pallet ID remains empty and must be unique.

The current fresh-install schema creates the project/model catalog in migration
`1_project_model_catalog.up.sql`. The complete twelve-migration set is described in
[the migration guide](backend/pallet/migrations/README.md). Before upgrading an
older installation, compare its schema and migration history and back up the database.

### 6. Public Live Dashboard
* **No sign-in required**: both the original project monitor at `/live` and the operational dashboard at `/dashboard` can be opened directly or embedded in another dashboard.
* **Station-aware project detection**: `/dashboard?station=SOLDER-01` and `/live?station=SOLDER-01` show the project assigned to that soldering station. The latest scanned pallet dynamically determines the station machine type (WSM/SSM/COAT); station pallets and service statistics are restricted to that type. Without the query parameter, both pages present station-selection tiles from the current database assignments.
* **Full fleet mode**: choose **All projects** on either selection screen, or open `/dashboard?station=ALL` and `/live?station=ALL`, to retain the original unfiltered overview.
* **Automatic refresh**: operational data updates every 30 seconds without user interaction.
* **Washing forecast**: pallets at 80% or more of their cycle limit are shown together with pallets already waiting for washing.
* **Service analytics**: the screen shows the current service queue, 14-day turnaround chart, 30-day average turnaround, availability, and project load.
* **Read-only data feed**: `/public/dashboard` intentionally excludes employee names, service comments, block reasons, and raw audit history.

---

## Application Documentation (PL / EN)

Open **Documentation** in the application menu (`/documentation`). Every signed-in
session, including operators, can read all chapters; links to application panels
follow the session's permissions. Search covers instructions, tables and API
examples, ignores accents and case, and matches every word in the query. Share a
chapter with `/documentation?section=status-counters`.

The [standalone documentation](docs/Paletki.html) contains both languages, styles,
search and print layout in one file. Download or copy it and open it locally in a
browser; it does not need a server or internet access. Printing includes all
chapters in the selected language.

The guide distinguishes the current FIS soldering page using `soldering.php`
(inspected on 2026-10-08) from the repository's Encore integration. The running
CGI page is not updated by building Paletki.

```bash
pnpm docs:build  # regenerate docs/Paletki.html from shared bilingual content
pnpm docs:check  # verify that the checked-in HTML is current, without rewriting it
```

The standard frontend build also regenerates the HTML. Update documentation in
`frontend/src/documentation/content.ts`, then regenerate and commit the HTML
together with its source.

## Architecture Overview

```mermaid
flowchart TD
    subgraph Clients["Clients & Production Equipment"]
        Browser["Web Browser (Operators / Staff / Admins)"]
        Machine["Soldering Machines (FIS Clients)"]
    end

    subgraph Ingress["Nginx Reverse Proxy"]
        NginxWeb["Frontend Port (:8082)"]
        NginxMachine["Machine Port (:4000)"]
    end

    subgraph App["Application Stack"]
        Frontend["Vite + React 19 SPA"]
        Backend["Encore.dev Modular Monolith"]
        Postgres[(PostgreSQL Database)]
        OutboxWorker["FIS Outbox Worker"]
        Reconciler["FIS Reconciler"]
    end

    subgraph External["External Infrastructure"]
        LDAP["Active Directory / LDAP"]
        FIS1["FIS 1 Router"]
        FIS2["FIS 2 Router"]
    end

    Browser -->|HTTP| NginxWeb -->|Static Files| Frontend
    NginxWeb -->|API Proxy /auth, /pallets, /projects, /models| Backend
    Machine -->|HTTP /fis/*| NginxMachine -->|Proxy /fis| Backend

    Backend --> Postgres
    Backend -->|Auth Bind & Search| LDAP
    Postgres --> OutboxWorker
    Postgres --> Reconciler
    OutboxWorker -->|Sync| FIS1
    OutboxWorker -->|Sync| FIS2
    Reconciler -->|Audit Check| FIS1
    Reconciler -->|Audit Check| FIS2
```

---

## Technology Stack

| Layer                     | Technology                                                                           |
|---------------------------|--------------------------------------------------------------------------------------|
| **Frontend**              | React 19, TypeScript, Vite, Tailwind CSS, TanStack Query, Lucide Icons, React Router |
| **Backend**               | Encore.dev, Node.js 24, TypeScript, PostgreSQL                                       |
| **Authentication**        | Active Directory / LDAP over TLS (LDAPS), Token Authentication                       |
| **Background Processing** | PostgreSQL Transactional Outbox, Lease Locking, Docker Compose Workers               |
| **Proxy & Ingress**       | Nginx (multi-port segregation)                                                       |

---

## Project Structure

```text
paletki/
├── backend/                  # Encore.dev backend service
│   ├── auth/                 # LDAP and card authentication, sessions and FIS permissions
│   ├── fis/                  # Soldering machine API endpoints
│   ├── pallet/               # Pallets, project/model catalogs, status and audit trail
│   │   ├── migrations/       # PostgreSQL schema & trigger migrations
│   │   ├── model-catalog.ts  # Project-scoped model catalog endpoints
│   │   ├── database.integration.test.ts # PostgreSQL integration coverage
│   │   └── fis-outbox.ts     # Outbox queue implementation
│   ├── shared/               # Shared types, permissions, i18n, validation
│   └── ARCHITECTURE.md       # Detailed backend domain and architecture rules
├── frontend/                 # React 19 SPA frontend
│   ├── src/
│   │   ├── auth/             # Session management & department access control
│   │   ├── components/       # UI components (modals, forms, tables, pagination)
│   │   ├── hooks/            # Admin, Operator, Maintenance hooks
│   │   ├── i18n/             # Localization dictionary (PL & EN)
│   │   ├── lib/              # API client, audio synthesizer, error extractors
│   │   └── views/            # Admin, Operator, Maintenance, History and other views
│   └── tests/                # Frontend unit tests
├── docker-compose.yml        # Multi-container production deployment definition
├── .env.example              # Template configuration for local & production runs
└── package.json              # Monorepo pnpm workspace scripts
```

---

## Getting Started

### Prerequisites
* [Node.js](https://nodejs.org/) 24
* [pnpm](https://pnpm.io/) 11.25.0
* [Docker](https://www.docker.com/get-started) & Docker Compose
* [Encore CLI](https://encore.dev/docs/install)

### 1. Clone & Install Dependencies
```bash
git clone https://github.com/your-username/Paletki.git
cd Paletki

# Install pnpm 11.25.0 globally if not already installed
npm install --global pnpm@11.25.0

# Install dependencies for both frontend and backend
pnpm install
```

> **Windows PowerShell Note:** If script execution is restricted, run using `.cmd` extensions:
> ```powershell
> npm.cmd install --global pnpm@11.25.0
> pnpm.cmd install
> ```

### 2. Configure Environment Variables
Copy `.env.example` to `.env` and fill in the required parameters:
```bash
# Linux / macOS
cp .env.development.example .env.development

# Windows PowerShell
Copy-Item .env.example .env
```

Key configuration variables:

| Variable                              | Description                                                      | Default / Example                                              |
|---------------------------------------|------------------------------------------------------------------|----------------------------------------------------------------|
| `VITE_DEV_API_BASE_URL`               | Backend URL for frontend Vite dev mode                           | `http://localhost:4000`                                        |
| `LDAP_URL`                            | LDAPS server connection string                                   | `ldaps://ldap.example.com:636`                                 |
| `FIS_UR_GROUP`                        | FIS group for maintenance access                                 | `Maintenance`                                                  |
| `FIS_ME_GROUP`                        | FIS group for ME access                                          | `proceng`                                                      |
| `FIS1_ROUTER_URL`                     | URL to FIS 1 router endpoint                                     | `http://fis-router-1.local/router.php`                         |
| `FIS2_ROUTER_URL`                     | URL to FIS 2 router endpoint                                     | `http://fis-router-2.local/router.php`                         |
| `FIS_OUTBOX_COMPLETED_RETENTION_DAYS` | Retention period for completed FIS outbox jobs                   | `30`                                                           |
| `FIS_OUTBOX_WORKER_TOKEN`             | Random token for the Compose FIS workers. CI/CD creates it on the deployment host. | Generated locally |
| `FRONTEND_HTTP_PORT`                  | Port exposed by Nginx for the Web App                            | `8082`                                                         |
| `FIS_INGRESS_PORT`                    | Dedicated port for machine soldering calls (`/fis/*`)            | `4000`                                                         |

### 3. Running in Development Mode
Start both frontend and backend in parallel with a single command:
```bash
pnpm dev
```

* **Frontend UI**: `http://localhost:3000`
* **Backend API & Encore Dashboard**: `http://localhost:4000`

To run individual workspaces separately:
```bash
pnpm --filter @paletki/frontend dev
pnpm --filter @paletki/backend dev
```

---

## Testing & Quality Assurance

Run the automated test suites across all workspaces:

```bash
# Run all unit tests (Frontend node:test & Backend Vitest)
pnpm test

# Run PostgreSQL endpoint, transaction, migration/trigger, and outbox integration tests
# Requires Docker because Encore provisions an isolated test database.
pnpm test:integration

# Run TypeScript typechecks
pnpm typecheck

# Run ESLint on backend JavaScript scripts (TypeScript is checked by pnpm typecheck)
pnpm lint

# Run all verification steps together
pnpm check
```

---

## Automated Production Deployment (GitHub Actions)

Both repositories run verification. Only `mateusz110222/Paletki` publishes images
from `master` and deploys when `ENABLE_PRODUCTION_DEPLOY` is set to `true`.
The `BW-SFS/Paletki` mirror skips both jobs, including on manual runs.

The recommended setup builds and tests on GitHub-hosted runners, publishes
backend/frontend/migration images to GHCR with the commit SHA, and deploys through
a dedicated Linux runner on the production server. Production secrets stay in
`/opt/paletki/.env.production`. SQL migrations, Nginx configuration, and the frontend
bundle are packaged into images, so Portainer no longer needs these host paths.

See [the setup and recovery guide](deploy/README.md) before enabling deployment.
It includes the one-time handover from the existing Portainer stack and preserves
the existing PostgreSQL volume. The workflow runs checks on pull requests and
publishes on `master`; deployment starts after `ENABLE_PRODUCTION_DEPLOY=true`
is configured in GitHub repository variables.

For development, copy `.env.development.example` to `.env.development` and run
`pnpm dev`. Vite selects development/production environment files by mode. The
backend reads `.env.development` before the legacy `.env` fallback during local
development; with `ENCORE_ENV=production` it reads only injected environment
variables. Never put production credentials in local development files.

## Manual Deployment (legacy Docker Compose / Portainer)

### 1. Build Docker Images & Frontend Bundle
```bash
# Build the Encore backend image (creates paletki-dev:latest)
pnpm build:docker

# Build the frontend production bundle
pnpm build
```

### 2. Start the Production Stack
```bash
docker compose up -d
```

For a Portainer stack created with **Web editor** or **Upload**, set the stack
environment variable `PALETKI_HOST_DIR=/opt/paletki` (or the actual absolute
path to this checkout on the Docker host). The same setting covers the
migrations, LDAP certificate, frontend bundle, and Nginx configuration bind
mounts. These files must already exist on the Docker host. Add the other
variables from `.env` in Portainer's environment variables section; the Web
editor does not load `/opt/paletki/.env` automatically. For a local
`docker compose up -d` from the repository directory, use
`PALETKI_HOST_DIR=./` as in `.env.example`.

Set a random `FIS_OUTBOX_WORKER_TOKEN` for manual Docker Compose starts and use
Docker Compose v2, which supports secrets sourced from environment variables.
The automated deployment generates and keeps its worker token in
`release.production.env` on the host. Successful deployments retain the 10
newest complete database backups and keep the current and previous release
images, plus up to two further SHA tags per component.

If Portainer reports `no migration found for version ...` while the SQL files
exist under `/opt/paletki/backend/pallet/migrations`, check that
`PALETKI_HOST_DIR` is set for the stack. The migrations bind mount is configured
to fail when its source directory does not exist, rather than silently creating
an empty directory.

This launches:
1. `postgres-db` — Dedicated PostgreSQL database.
2. `db-migrations` — Applies all schema, catalog, index, function, and trigger migrations before the backend starts.
3. `backend` — Encore application running the core API services.
4. `frontend` — Nginx serving the SPA on `FRONTEND_HTTP_PORT` (`8082`) and proxying `/fis/*` machine traffic on `FIS_INGRESS_PORT` (`4000`).
5. `fis-outbox-worker` — Reliable worker synchronizing pallet changes with FIS 1 and FIS 2 routers and pruning completed jobs after their retention period.
6. `fis-reconciler` — Background worker running periodic consistency audits between local pallets and FIS routers.

### 3. Check Service Health & Logs
```bash
docker compose ps
docker compose logs -f backend fis-outbox-worker
```

Open the web interface at `http://<SERVER_IP>:8082`.
Soldering machines communicate directly via `http://<SERVER_IP>:4000/fis/...`.

To publish the pallet currently produced by a station, Soldering calls:

```http
PUT /fis/soldering/stations/SOLDER-01/current-pallet
Content-Type: application/json

{"pallet_id":"PROJECT-01"}
```

The assignment is an upsert: another call for the same station immediately switches its dashboard to the project belonging to the newly supplied pallet. The station can display a strain warning after scanning a pallet using `strain_status` from `GET /fis/soldering/pallets/:pallet_id`. Possible values are `missing`, `expired`, `due_soon` and `current`. With blocking enabled, the lookup rejects `missing` and `expired` with `details.reason` set to `STRAIN_MISSING` or `STRAIN_EXPIRED`.

After all FIS unit operations complete, a station records the pallet cycle:

```http
POST /fis/soldering/pallets/PROJECT-01/cycles
Content-Type: application/json

{"station":"SOLDER-01"}
```

The cycle counters and current station assignment are committed in one database
transaction. Every successful request increments the counters. The station script
sends this POST once, without automatic retries or a browser pending-cycle ledger.
Deploy the backend and station script together for this simplified request contract.

The `/fis/*` routes intentionally have no user session because they are consumed by
legacy machines. Access to the machine ingress port must therefore be limited to
trusted production networks at the firewall or reverse proxy.

## PalletX improvements

- Maintenance manages the shared defect catalog (add, rename, delete). Scanner defects set `Damaged`; “Other” requires a description. Washing remains a separate action with its own editable report. Its comment is optional both when creating and editing; Other defects still require a description.
- UR/ME/IT can edit open reports. The original report and its linked history entry are overwritten atomically: no previous text or correction event is retained. Original operator and reporting time remain; the report exposes its last editor and edit time. Returning a pallet to production closes its reports.
- Unblocking requires a comment; blocked pallets show their reason in the scanner.
- Pallets have a required machine (`WSM`, `SSM`, `COAT`), independent of FIS. Migration 7 assigns WSM to existing pallets. No old damage reports are imported.
- `/reports` provides paginated history/current-state reports for UR/ME/IT and complete XLSX export. Report filters use Europe/Warsaw and cover complete days by default. Add `from_time` or `to_time` in `HH:mm` format alongside `from` or `to` to narrow either boundary. The end time includes the entire selected minute. Current-state dates refer to status entry, not the last production cycle. Project/model/machine columns show current metadata.
- `pnpm test:postgres` runs endpoint and migration tests on its own disposable PostgreSQL Docker container; it does not require Encore's daemon or touch the application's database.
- Run `node backend/scripts/run-postgres-tests.mjs --verify-restore` from the repository root to benchmark a 100,000-entry synthetic audit history. The runner dumps its disposable database, restores it into a second database in the same container and compares row counts and checksums for pallets, audit entries and LAB policy changes. This checks the restore procedure on test data only.
- After `pnpm build`, run `pnpm --filter @paletki/frontend run test:browser` with Google Chrome installed. Playwright serves the built application with local API fixtures. The suite covers dialog scroll position, quick search, report analysis and download, LAB refresh failure, scanning, damage reports, washing and narrow screens in Polish and English.

### Updated navigation and audit

The menu has one Dashboard entry (`/dashboards`) with Live and Operations choices. Maintenance (`/maintenance`) opens a choice of service (`/maintenance/service`) and the separate defect catalog (`/maintenance/defects`). Public `/live` and `/dashboard` links remain available.

Migration 8 stops logging automatic washing transitions, tracks status entry time separately and preserves dashboard service durations in service periods. Unblocking displays its own comment separately from the status. Legacy combined release descriptions are corrected without changing the original comment, author or date.

Frontend scripts resolve Vite, ESLint and tsx from the workspace directly to avoid stale Windows `.bin` paths after pnpm hoisting.

The UR after-washing scanner (`/maintenance/washing`) confirms completed washing on Active/Washing_Required pallets, including early washing. `POST /pallets/confirm-washing` requires UR/ME/IT, the scanned cycle count and its updated_at version, resets only current cycles and records one manual audit event. Damaged/Blocked pallets and stale scanned counts are rejected. No extra database migration is required beyond migration 8.

The Maintenance hub uses four tiles in a 2×2 desktop layout. `/maintenance/history` accepts a scanned or typed pallet ID and opens the existing history viewer at `/maintenance/pallets/:palletId/history`. Individual history is available to UR/ME/IT; bulk audit remains ME/IT only. The operator scanner displays Damaged and Blocked pallets as read-only reason cards. The defect description field appears only for Other and is cleared when switching to a catalog defect; washing reports need no operator comment.

Frontend area bundles (operator, maintenance, dashboards and admin) load on first entry through a shared Suspense resource per area. Once resolved, all views in that area read the module synchronously, avoiding a loading flash on their first visit. All screens within an area share its module; documentation is loaded separately. The authenticated shell remains visible during loading or module errors. Returning to an area retries a failed load. Reload remains available when the deployed asset no longer exists. Full inventory queries run only for admin and maintenance service, with router catalog queries only for admin. Production build emits a Vite manifest and verifies that area modules are absent from the shell static dependency graph and do not eagerly import each other; XLSX stays deferred until export.

### LAB and strain measurements

LAB (`/lab`) is available to members of the FIS `cpe` group. Sign in again after gaining access. LAB records the date of approved strain measurements and keeps the login and timestamp of each entry. The queue flags missing and overdue measurements and shows deadlines within 30 days. A measurement is valid through the measurement date plus 365 days in Europe/Warsaw.

Migration 17 adds versioned LAB policy updates and history. Apply it before releasing the updated API and UI together. The LAB settings response includes a revision. Send it as `expected_revision` on each update and include `expected_project_id` for model changes. Refresh earlier browser sessions after deployment.

The FIS Outbox view at `/fis-outbox` lists synchronization jobs and lets pallet managers look up the latest retained operation by pallet ID. The PostgreSQL reading uses a live query. The FIS and LDAP readings show the latest observed communication in the current backend process, with a timestamp. An empty reading can also occur after a restart or if services use separate processes.

Report shift boundaries use Warsaw local time at 06:00, 14:00 and 22:00. The time filter includes both endpoint minutes. An overnight shift ends at 05:59 on the following day.

Migration 13 creates the measurement history. Migration 16 stores the blocking switch and project and model rules in the database. The switch starts off after migration, including on installations that previously enabled blocking via environment configuration. To enable it, open **LAB → Blokowanie FIS** after recording current measurements and verifying that the production stations use the Encore checks. With the switch on, the model rule takes precedence over the project rule, and pallets without an override are checked. The rule applies at pallet lookup, station assignment and cycle registration. Deploy the updated Encore station scripts on FIS 1 and FIS 2 for the Polish operator messages. The legacy PHP flow bypasses these Encore checks.

### HTTPS deployment prerequisites

The supplied web ingress is HTTP. To enable HTTPS, provide a DNS name pointing to the application server, a matching server certificate with its intermediate chain and private key, and an available HTTPS listener (normally port 443) or an existing company reverse proxy. Company-issued certificates must be trusted by employee browsers.

Terminate TLS at that reverse proxy or in the existing Nginx container. Redirect browser HTTP traffic to HTTPS and prevent clients from bypassing the proxy through the old HTTP application port. Keep `VITE_PROD_API_BASE_URL` empty for same-origin API requests; rebuild the frontend if it previously embedded an HTTP API URL. Keep the machine ingress on its separate restricted network. Certificate renewal and key permissions must be assigned to the deployment owner. Reference: https://nginx.org/en/docs/http/configuring_https_servers.html

Service charts group days in Europe/Warsaw. Station service statistics use the current project and the current machine type, while the live monitor retains the last three projects. Current-state reports match the actor to the current status entry rather than an earlier service cycle.
