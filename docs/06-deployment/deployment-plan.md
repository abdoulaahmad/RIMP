# Deployment plan

Purpose: say how the MVP is released and how a bad release is undone.

| Status | Version | Date |
| --- | --- | --- |
| Draft; registry and demo site deployed to production on 2026-11-28 | 0.4 | 2026-11-28 |

Platform details were checked against Vercel's and Neon's documentation on 2026-11-28 and are recorded in section 1.1.

## 1. What is deployed where

| Part | Platform | Address |
| --- | --- | --- |
| Demo site | Vercel project `rimp-demo`, static | https://rimp-demo.vercel.app |
| Authoring studio | Vercel, static | To be decided |
| Registry API | Vercel project `rimp-registry`, one function | https://rimp-registry.vercel.app (a subdomain of the publisher's domain once there is one) |
| Database | Neon project `calm-frog-91798778`, Postgres 18, `us-east-2` | Not public |
| Demo video | Vercel for the trailer | With CORS headers |

### 1.1 Vercel, as set up on 2026-11-28

Both projects are in the team "Abdullahi's projects" (Hobby plan). Each is linked from its own folder, so commands are run there.

| | `rimp-registry` | `rimp-demo` |
| --- | --- | --- |
| Folder | `services/registry` | `apps/demo` |
| Build | `node scripts/build.mjs` bundles the registry and its workspace packages into `dist/registry.mjs`; `api/index.mjs` exports it as `{ fetch }` | `vite build` to `dist` |
| Routing | `/v1/...` is rewritten to the one function; `public/index.html` is the only static file | Static; cross-origin headers on the media and manifest files |
| Environment | `DATABASE_URL` (pooled) and `RATE_SALT`, set separately for Production (Neon `production`) and Preview (Neon `dev`); optional `STUDIO_ORIGINS` | None |

Facts from Vercel's documentation that shaped this:

- A new project's first deployment is always a production deployment.
- Preview deployments on this plan are behind Vercel Authentication: a request without a Vercel login is redirected. The production address is public.
- A function's request body is limited to 4.5 MB.
- Deployments are made from this machine with a local build, because the build needs the whole workspace:

```
cd services/registry            # or apps/demo
npx vercel pull --yes --environment=production     # or preview
npx vercel build --prod                            # omit --prod for a preview
npx vercel deploy --prebuilt --prod                # omit --prod for a preview
```

- A third project, `rimp-studio` (root `apps/studio`, https://rimp-studio.vercel.app), was added on 2026-11-29 and is deployed the same way. The registry's Production `STUDIO_ORIGINS` names it.
- Automatic deployments from GitHub are disconnected for both projects. Before reconnecting, each project's Root Directory must be set in Vercel, and the build must be shown to work there without a local prebuild.

Known wrinkle: the local build prints a warning about the rewrite's destination pattern. Routing works; the pattern should be tidied.

### Neon, as set up on 2026-11-28

- Project `calm-frog-91798778`, region `us-east-2`, Postgres 18. Branches: `production` (default; registry tables created 2026-11-28, no data) and `dev` (expires 2026-12-05, per `neon.ts`). The Vercel Preview environment points at `dev`, so it needs a new branch and a new `DATABASE_URL` before that date.
- `neon env pull` writes `DATABASE_URL` (pooled) and `DATABASE_URL_UNPOOLED` (direct) for the checked-out branch into `.env.local`, which is not committed.
- The registry reaches Neon through `node-postgres` (`services/registry/src/postgres.ts`). Serving uses the pooled address; migrations use the direct one.
- Commands, from the repository root:

```
neon checkout dev                                   # choose the branch; rewrites .env.local
REGISTRY_DB=neon npm run admin -w @rimp/registry -- list    # applies pending migrations, then lists
REGISTRY_DB=neon npm run dev -w @rimp/registry              # serve the registry from Neon
REGISTRY_TEST_DB=neon npx vitest run services/registry      # tests, each in a throwaway schema; refuses production
```

Without `REGISTRY_DB=neon` every command uses a local database.

## 2. Environments

| Environment | Source | Database | Purpose |
| --- | --- | --- | --- |
| Local | Working copy | Local Postgres or a Neon branch | Development |
| Preview | Each pull request | A Neon branch, separate from production | Review and end-to-end tests |
| Production | Main branch | Neon main branch | Public demo |

## 3. Configuration and secrets

| Item | Kept in | Notes |
| --- | --- | --- |
| Database connection string | Vercel environment variables | Different per environment |
| Publisher registration tokens | Stored hashed in the database | Issued by the operator |
| Publisher private key | The publisher's own machine | Never in the repository, Vercel or the database |
| Trust policy for the demo | Demo site source | Public by nature: it holds only public keys |

No secret is committed to the repository.

## 4. Release steps

1. All checks pass on the pull request, including end-to-end tests on its preview.
2. Database migrations are reviewed. Each migration is additive, so the previous code version keeps working.
3. Merge to main; Vercel builds and deploys.
4. Apply migrations to the production database.
5. Run the smoke test: the demo plays, the intact file activates, the stripped file recovers, the substitution attempt is ignored.
6. Record the release in the changelog.

## 5. Rollback

- **Application:** promote the previous Vercel deployment.
- **Database:** migrations are additive, so rolling back the application does not need a schema change. A destructive migration needs its own written plan and a backup first.
- **Bad manifest:** revoke the revision in the registry and publish a corrected, higher revision.
- **Exposed key:** mark it revoked in the registry and remove it from every trust policy we control.

Rollback is tried once on a preview before the first production release.

## 6. Monitoring

For the MVP: function error rate, response times for resolve, database size and connection count, and rate-limit hits. Descriptor queries are not logged against client identity.

## 7. Before the first public release

- Custom domain and HTTPS confirmed.
- CORS headers confirmed on the demo video.
- Vercel plan confirmed as suitable for the intended use.
- Licence chosen and added.
- Runbook written (Maintenance phase).
