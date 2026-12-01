# BigBunGi development and deployment

## SaaS development

- The production origin for the planned SaaS is `https://bigbungi.com`. Serve its API on the same origin under `/api`. Follow the product terms in [README.md](README.md) and the [domain and release guide](docs/saas-deployment.md).
- Keep Python execution and grading in the browser. Serve the Vite build with Workers Static Assets. Use R2 for assets exceeding 25 MiB, preserving the runtime manifest, hashes and public paths.
- Scope sessions, browser storage, learning records, conversations and entitlements to the authenticated account. Migrate the existing `owner` records only to the verified owner's account. Keep the original D1 backup and its encryption keys recoverable.
- Verify signup grants, successful AI usage, payment confirmations and renewals are applied once across retries and concurrent requests. Keep SaaS provider credentials in Worker secrets. Exercise payments with the Toss test environment during development.

## Deployment workflow

- Use the existing checkout. Create a worktree only when requested.
- After appropriate validation, commit and push completed changes to `main`. Routine redeployment is authorized. During the transition, [pages.yml](.github/workflows/pages.yml) publishes the personal edition at `https://bigbungi.junununseo.com/`.
- Keep the Pages CNAME, `sync/deploy.mjs` and its Free-plan check scoped to the personal edition. Give the SaaS Worker, D1, R2 and secrets their own environment bindings. Configure the apex as a Workers Custom Domain when the SaaS deployment is ready.
- Verify the workflow and public HTTPS application on the hostname actually deployed. After cutover, verify routine SaaS releases at `https://bigbungi.com/`. Investigate failing deployments until they succeed or a concrete external blocker remains.
- Preserve unrelated user changes. Never commit credentials or generated caches.
