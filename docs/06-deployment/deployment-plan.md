# Deployment plan

Purpose: say how the MVP is released and how a bad release is undone.

| Status | Version | Date |
| --- | --- | --- |
| Draft; nothing is deployed | 0.1 | 2026-11-28 |

Platform details here are to be checked against current Vercel and Neon documentation when the projects are created.

## 1. What is deployed where

| Part | Platform | Address |
| --- | --- | --- |
| Demo site | Vercel, static | To be decided |
| Authoring studio | Vercel, static | To be decided |
| Registry API | Vercel functions | A subdomain of the publisher's domain |
| Database | Neon Postgres | Not public |
| Demo video | Vercel for the trailer | With CORS headers |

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
