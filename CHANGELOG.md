# Changelog

## v3.0 — Initial public release

The first public, sanitized release of FundTrail as a generic financial
transaction trail analysis framework.

This repository starts from a clean history. Earlier development happened in a
private repository whose commit history is not published: it referenced a
specific organisation, its internal security assessments, and its document
formats, none of which belong in a public repository. See
[`DISCLAIMER.md`](DISCLAIMER.md).

### Included

- Layered fund-trail reconstruction from uploaded transaction spreadsheets
- Interactive D3 flow graph — collapse/expand, hold marking, repeat-account
  highlighting
- Repeat-account ("mule") detection across cases, with state and district
  concentration breakdowns
- Offline IFSC → bank/branch/state lookup, rebuildable from public data via
  `main/scripts/build_ifsc_cache.py`
- Bulk `.docx` document generation, grouped and zipped per bank or per recipient,
  from neutral placeholder templates
- Case workflow: assignment, notes, status, hold/refund tracking, timeline
- Role-based access with per-analyst case isolation, TOTP two-factor auth, audit
  log, idle auto-logout, password expiry
- Analytics dashboards, global search, bulk export
- Docker and PyInstaller packaging; SQLite by default, MySQL via `DATABASE_URL`

### Configuration introduced for this release

- `ORG_NAME` / `ORG_ADDRESS` — organisation identity on generated documents.
  Both default to placeholders; the repository ships no real organisation's
  details.
- `HOME_STATE` — the deployment's own state, enabling the district-level
  breakdown. Previously hardcoded; now unset by default.
