# Code Review: Full codebase — 2026-12-13

**Reviewed**: 2026-12-13
**Scope**: entire committed codebase (HEAD `ba6eada`, clean tree); user asked for bugs to be implemented phase by phase
**Decision**: APPROVE — no confirmed CRITICAL/HIGH defects; nothing to implement

## Summary

The codebase passes its full validation baseline (229 frontend checks, 393 backend
tests, Ruff, Mypy, ESLint, tsc) and survived an exhaustive read of both stacks.
Two high-risk suspicions were empirically disproven against SQLAlchemy before being
discarded; the remaining findings are documentation-level or intentional design notes.

## Findings

### CRITICAL

None.

### HIGH

None. Two candidates were investigated and disproven:

1. **Cross-tenant capacity counts** — `apps/api/app/api/v1/projects.py:102` and
   `apps/api/app/api/v1/resume.py` `_ensure_capacity` count rows via
   `select(func.count()).select_from(Model)` without an explicit `user_id` filter,
   relying on `TenantSession`'s `do_orm_execute` `with_loader_criteria` guard.
   Compile-level probe confirmed the criteria _does_ apply to aggregate counts
   (`WHERE projects.user_id = ...` emitted for the exact production query shape).
   Not a bug.
2. **`Session.get()` bypassing the tenant filter** — `resume.py` uses
   `db.get(Model, id)` for PATCH/DELETE lookups. Runtime probe with a seeded
   cross-tenant row confirmed `get()` honors loader criteria: the row was invisible
   and the bound parameter contained the tenant id. Not a bug.

### MEDIUM

None.

### LOW

1. **Stale comment contradicts constant** — `apps/api/app/api/v1/avatar.py:56-58`
   says "A successful public read is cacheable for a short while", but
   `AVATAR_CACHE_CONTROL = "private, no-store"` (line 58). The constant reflects
   current intent (cache-busting image-proxy fixes #12/#13 and the `?v=` param);
   the comment predates it. Comment-only fix, not applied in this review.
2. **No-op statement** — `apps/web/src/lib/api.ts:227` sets `controller = null` in
   `fetchHealth`'s `finally`; the local goes out of scope immediately. Harmless.
3. **Sentinel display order** — staged skill items append with `APPEND_ORDER = 999`
   (`resume-sections.tsx:74`), sorting after imported items ordered 0..n.
   Intended "append" semantics; noted for awareness.

## Validation Results

| Check                                              | Result                                        |
| -------------------------------------------------- | --------------------------------------------- |
| Frontend lint (`npm run lint:web`)                 | Pass                                          |
| Frontend typecheck (`npm run typecheck:web`)       | Pass                                          |
| Frontend tests (`npm run test:web`)                | Pass — 229 tests                              |
| Backend Ruff (`ruff check .`)                      | Pass                                          |
| Backend Mypy (`mypy --explicit-package-bases app`) | Pass                                          |
| Backend pytest (default, no DB)                    | Pass — 393 passed, 40 integration-skipped     |
| Secret scan (`detect-secrets-hook`)                | Not run locally (stale hook path; CI runs it) |

Environment note: the local `apps/api/.venv` was created at a previous repo path
(`python-project/online-resume-render`), so `uv run` could not spawn mypy/pytest.
`.venv/bin/python -m mypy / -m pytest` works; CI is unaffected. Recreating the venv
(`uv sync --frozen --group dev` in `apps/api`) repairs it.

## Empirical probes

- `select(func.count()).select_from(Project).options(with_loader_criteria(...))`
  compiled against the PostgreSQL dialect emits `WHERE projects.user_id = :param`.
- `TenantSession.get(SkillItem, 1)` for a row owned by another tenant returns
  `None`; captured SQL binds `('tenant-a',)` as the user filter.

## Files Reviewed

All backend `app/**` (routes, core, db, models, schemas, services, scripts), all
migrations, all frontend `src/**` (app routes, api routes, components, lib),
tests/conftest, workflows, compose.yaml, render.yaml, scripts/_.mjs, scripts/_.py.

## Next steps

- Optionally fix the avatar.py comment (one line).
- The working tree remains clean; no code changes were made.
