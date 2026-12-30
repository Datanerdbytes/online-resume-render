# Production releases through GitHub Actions

The workflow in `.github/workflows/ci.yml` checks pull requests and pushes to
`main`. Only successful checks on `main` can reach the production deployment
job. A manual run from the Actions page also runs every check before deployment;
manual runs on other branches cannot deploy.

## Release sequence

1. Frontend lint, TypeScript, tests, release-check tests, and production build.
2. Backend Ruff, Mypy, unit tests, PostgreSQL integration tests, and secret scan.
   PostgreSQL 16 runs as a temporary service on the GitHub runner. Tests create
   their own disposable database and apply the full Alembic migration chain;
   they do not connect to Neon.
3. Repository formatting and file checks.
4. Owner approval in the GitHub `production` environment, restricted to `main`.
5. Build both Vercel projects with production settings, then upload those exact
   build outputs using `--prebuilt --prod --skip-domain`. Neither live domain
   changes during staging.
6. Check staged API health, real database readiness, resume and project reads.
7. Promote the API and verify the live API domain.
8. Check the staged frontend homepage and its health, resume and project proxies
   against the promoted live API. Protected deployment checks use `vercel curl`;
   no protection settings are disabled. Requests are read-only.
9. Promote the frontend and verify the live frontend domain and frontend-to-API
   reads.

Production runs are serialized and an in-progress release is not cancelled by
another push. Pull request checks can be cancelled when a newer commit arrives.
Actions are pinned to exact commits; Vercel CLI is pinned to `64.2.0`. Check and
update these pins deliberately. Node.js 24 matches the frontend's Vercel runtime.

## One-time credentials and environment

The GitHub repository is `Datanerdbytes/online-resume-render`.
Its `production` environment must have:

- A deployment branch rule for `main` only.
- The repository owner as required reviewer. Self-review is permitted for this
  single-owner repository.
- An environment secret named `VERCEL_TOKEN`, created by the owner in Vercel,
  scoped to the `quantum-data1` team, with an appropriate expiry.
- The API project's production `DATABASE_URL` in Vercel (the existing Neon
  pooled URL, `postgresql+psycopg://` scheme). The deploy workflow does not run
  migrations; apply any new Alembic revisions to that database separately
  before approving a release that needs them.

Create the token at <https://vercel.com/account/settings/tokens> and save it
through GitHub's environment settings. Do not paste it into chat, commit it,
or use an application API secret as the deployment token. Rotate it before
expiry. The workflow checks for a missing token before deployment starts.

The workflow contains public project identifiers:

| Target   | Working directory                        | Vercel project ID                  |
| -------- | ---------------------------------------- | ---------------------------------- |
| Frontend | repository root (Vercel root `apps/web`) | `prj_VXii6uwjoJQEVC3vxKNENSa7hEjk` |
| Backend  | `apps/api`                               | `prj_zCARYAVtSKyajyNtlApkIu54eg1b` |

Both use organization `team_IQsWOL4NBtX0MYo8KKz1AcS3`. Application secrets
remain in Vercel. `vercel pull` downloads settings into the runner's ignored
`.vercel` directories; these files are never uploaded as workflow artifacts.
The deployment token is supplied only to authenticated deployment steps.

The backend's `vercel.json` excludes local environment files, media, tests, and
caches from the Python function bundle itself. This complements `.vercelignore`:
prebuilt function source maps must not reference files that upload rules omit.
The deployment job checks the generated source map before uploading the backend.
The frontend build uses `--standalone` to inline traced dependencies into the
build output instead of referring to ignored source `node_modules` files.

Both Vercel projects are connected to this repository for pull-request preview
deployments. Automatic Git deployments never release to production: the root
`vercel.json` disables every Git-triggered deployment for the backend project,
whose Git builds start at the repository root and cannot find the FastAPI
entrypoint under `apps/api`, and `apps/web/vercel.json` disables only the `main`
branch for the frontend so previews keep working. Keep these settings in place;
without them a commit could be released before the checks above pass.
Routine production changes should go through this workflow rather than a
direct local CLI deployment.

## Database changes and recovery

The pipeline tests migrations against disposable PostgreSQL. It does not apply
migrations to production: the shared Neon database is already migrated, so run
`uv run alembic upgrade head` from `apps/api` against the production database
separately before approving a release that needs new schema changes. Review
schema changes and arrange a backup before doing so. Keep old and new
application versions compatible during the rollout; production data is never
seeded automatically.

These are two independent Vercel projects; promotion is not atomic. Backend
staging failures leave both live domains unchanged. The staged frontend is
checked after backend promotion so its proxy routes are verified against the
live backend before frontend promotion; if staged frontend checks fail, the
already-verified backend remains live and the frontend domain stays unchanged.
If promotion or the final live checks fail, inspect both projects before
retrying. The Actions summary lists staged URLs and the exact Git commit.

For a bad release, inspect the failed workflow run and prepare a reviewed forward
fix through GitHub Actions. Any needed rollback must be implemented as an authorized
workflow operation with an exact known production revision. Preserve schema and data;
never downgrade automatically. Direct CLI/API/dashboard deployment recovery is not
an alternative to the workflow. Report missing workflow support before proceeding.

## Verification commands

```bash
node --test scripts/tests/deployment-smoke.test.mjs
node scripts/deployment-smoke.mjs api https://online-resume-api.vercel.app
node scripts/deployment-smoke.mjs web https://online-resume-web.vercel.app
```

The last two commands require a Vercel-authenticated CLI and make no data writes.
These smoke checks cover public reads, not a full browser or owner-editing test.
Workflow runs and their results are available in the repository's Actions tab.

## Publication schema rollout

Migrations are applied separately against the production Neon database (see
"Database changes and recovery" above), never by the deploy workflow itself.
`scripts/migrate-production.py` remains available as a guarded manual migration
helper; it is not invoked by CI.

Migration `84ac7d2e19f0` snapshots existing public portfolios while preserving the
original editable rows and media. It briefly locks content tables against writes
so the backfill is consistent; public readers can continue. Back up production
before approving a release that changes schema. If migration or staged checks
fail, the job stops before promotion. The previous API can keep serving during
the additive schema backfill. After the new flow accepts private draft edits,
reverting to the pre-publication API would expose those drafts through its old
anonymous read behavior. Use a reviewed forward fix; the migration deliberately
rejects an automatic downgrade that would expose private drafts.
