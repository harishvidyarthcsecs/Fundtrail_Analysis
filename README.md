# FundTrail — Financial Transaction Trail Analysis

**Version 3.0** · Python 3.11+ · Flask · fully offline-capable

A web application for reconstructing how money moved between bank accounts.
Analysts upload bank-transaction spreadsheets; the app rebuilds the
account-to-account flow, draws an interactive layered graph, flags accounts that
recur across multiple cases, and generates document requests to banks from
templates.

> **This repository is a sanitized, generic version of a tool built during an
> educational internship.** It contains no case data, no organisational identity,
> and no statutory instruments. Please read [`DISCLAIMER.md`](DISCLAIMER.md) and
> [`LICENSE`](LICENSE) before anything else.

New to the codebase? [`docs/HOW_IT_WORKS.md`](docs/HOW_IT_WORKS.md) explains the
whole thing from the basics.

## License

Copyright (c) 2026 Harish Vidyarth. All rights reserved. No permission is
granted to copy, modify, or distribute this software. It is published for
portfolio and academic review only, "as is" and without warranty of any kind.
See [`LICENSE`](LICENSE).

## What it does

| Capability | Where |
|---|---|
| Layered fund-trail reconstruction from uploaded spreadsheets | `main/app.py` |
| Interactive D3 flow graph with collapse/expand and hold marking | `main/static/graph.js` |
| Repeat-account ("mule") detection across cases | `_repeated_accounts_breakdown` |
| Offline IFSC → bank/branch/state lookup | `main/ifsc_utils.py` |
| State and district analytics, refund/hold dashboards | `main/templates/*analytics*` |
| Bulk document generation to `.docx`, zipped per bank/recipient | `_render_bulk_letter`, `_render_notice35` |
| Role-based access with per-analyst case isolation | `check_case_access`, `_cases_q` |
| TOTP two-factor auth, audit log, idle logout, password expiry | `main/app.py` |

## Setup

### A) Docker *(one command)*

```bash
git clone git@github.com:harishvidyarthcsecs/Fundtrail_Analysis.git && cd Fundtrail_Analysis
chmod +x fundtrail.sh
./fundtrail.sh                         # builds + starts -> http://127.0.0.1:5050
```

Windows: double-click `fundtrail.bat`, or run it from Command Prompt.

Your first-login password is random and unique to the machine:

```bash
docker compose exec fundtrail cat /data/INITIAL_CREDENTIALS.txt
```

Afterwards, `./fundtrail.sh` starts and `./fundtrail.sh stop` stops it. Don't run
`docker compose down -v` — the `-v` deletes the data volume.

### B) Plain Python 3.11+

```bash
git clone git@github.com:harishvidyarthcsecs/Fundtrail_Analysis.git && cd Fundtrail_Analysis
python3 -m venv .venv && source .venv/bin/activate
pip install --upgrade pip && pip install -r main/requirements.txt
python main/scripts/build_ifsc_cache.py    # one-time: fetch the public IFSC dataset
cd main && python scripts/create_user.py   # creates .env + first users (prints passwords)
python app.py                              # -> http://127.0.0.1:5050
```

`create_user.py` prints the admin and analyst passwords and saves them to
`data/INITIAL_CREDENTIALS.txt`. They are random per machine, and a change is
forced on first login. Run it again to reset both accounts; your `.env` is never
overwritten.

> **Port note:** macOS uses port 5000 for AirPlay Receiver, so the default is
> 5050 via `PORT` in `.env`.

### Reference data

The IFSC bank-branch dataset (~180k records, ~35 MB) is **not committed** — it is
public reference data with no reason to live in git history. Build it once with
`python main/scripts/build_ifsc_cache.py`; after that the app is fully offline.

## Configuration

Copy `main/.env.example` to `main/.env`. Beyond the standard Flask settings:

| Variable | Effect |
|---|---|
| `ORG_NAME` | Organisation name printed on generated documents. Defaults to a placeholder. |
| `ORG_ADDRESS` | Address block on generated documents. Defaults to a placeholder. |
| `HOME_STATE` | The deployment's own state, enabling the district-level breakdown. Unset (default) means no district breakdown; every state reports as a total instead. |

To brand a deployment, set those two variables and replace
`main/static/org_logo.png`. The shipped logo is a neutral placeholder mark.

## Database

Embedded SQLite by default — a single file at `data/fundtrail.db`, created on
first run. No server, no configuration. It can run on MySQL via `DATABASE_URL`;
see [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md).

## Project layout

```
Fundtrail_Analysis/
├── README.md             # this file
├── DISCLAIMER.md         # scope, non-affiliation, what is and isn't here
├── LICENSE               # all rights reserved
├── CHANGELOG.md          # release history
├── dev_seed.py           # DEV-ONLY: reset accounts to known passwords
├── pyproject.toml        # ruff lint + pytest configuration
├── fundtrail.sh / .bat   # one-click start/stop
├── .github/workflows/    # CI: tests + dependency audit + lint
├── docs/                 # architecture, routes, database, deployment…
└── main/
    ├── app.py            # the application (all routes)
    ├── models.py         # database tables (Transaction, User, Complaint…)
    ├── ifsc_utils.py     # local IFSC -> bank/branch/state lookup
    ├── letter_template_*.docx  # neutral document templates (placeholders only)
    ├── .env.example      # template; your real .env is git-ignored
    ├── templates/        # HTML pages (_layout.html = sidebar base layout)
    ├── static/           # design-system.css, app.js, vendored D3 libs
    ├── migrations/       # Alembic database migrations
    ├── tests/            # smoke, access-control, document-generation suites
    └── scripts/          # user creation + IFSC cache builder
```

## Roles

| Role | Can do |
|------|--------|
| **Admin** | Manage and assign analysts and cases, all analytics, metrics, audit logs, repeat-account detection |
| **Analyst** | Upload data, trace funds, put accounts on hold, generate documents, case notes and status |

Every account authenticates with a password; there is no read-only role.

## Document templates

The four `main/letter_template_*.docx` files are generic and contain placeholder
tokens only — no organisation name, address, emblem, or statutory citation. The
app substitutes tokens at render time:

- Account letters use angle-bracket tokens (`<Name>`, `<Bank Name>`, `<Case Ref>`, …)
- Bulk letters and notices use curly tokens (`{{Analyst_Name}}`, `{{Case_Ref}}`, `{{Bank}}`, …)

Edit the `.docx` files to change wording or layout; keep the tokens and the table
header cells intact, since `main/app.py` locates the tables by their headers.

## Running the tests

```bash
cd main
python tests/smoke_test.py            # routes, auth, pages render, CSRF
python tests/test_access_control.py   # per-analyst isolation, validators
python tests/test_bulk_letters.py     # bulk document generation
python tests/test_notice35.py         # per-recipient notice generation
python tests/test_mrm_workflow.py     # hold/refund workflow
python tests/test_sentry_scrubber.py  # PII scrubbing before telemetry
```

All suites are dependency-free, use a throwaway temp database and synthetic
fixtures, and run in CI on every push. Run them before and after every change.

## Docker

```bash
SECRET_KEY=$(python3 -c "import secrets; print(secrets.token_hex(32))") docker compose up -d
# -> http://127.0.0.1:5050   (DB persists in the fundtrail-data volume)
```

Gunicorn (2 workers, `--preload`), non-root user, `/healthz` healthcheck. The
image contains no secrets and no data — `.dockerignore` excludes `.env`,
databases, uploads and generated documents. For any non-localhost deployment put
an HTTPS reverse proxy in front and leave `SESSION_COOKIE_INSECURE=false`.

---

More: [`docs/HOW_IT_WORKS.md`](docs/HOW_IT_WORKS.md) (workflow and mental model) ·
[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) · [`docs/ROUTES.md`](docs/ROUTES.md) ·
[`docs/DATABASE.md`](docs/DATABASE.md)

App icon: [Money icons created by Freepik — Flaticon](https://www.flaticon.com/free-icon/money_3146459) (free license with attribution).
