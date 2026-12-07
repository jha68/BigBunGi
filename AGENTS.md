# BigBunGi development and deployment

## SaaS development

- BigBunGi has one account-based app. Its production origin is `https://bigbungi.com`, and its API uses the same origin under `/api`. Development, staging, and production use the standard `npm run build --prefix web` build. Follow the [product terms](README.md) and [release guide](docs/saas-deployment.md).
- Keep Python execution and grading in the browser. Serve the Vite build with Workers Static Assets. Use R2 for assets exceeding 25 MiB, preserving the runtime manifest, hashes and public paths.
- Scope sessions, browser storage, learning records, conversations and entitlements to the authenticated account. Preserve the production database and encryption keys across releases.
- Verify signup grants, successful AI usage, payment confirmations and renewals are applied once across retries and concurrent requests. Keep SaaS provider credentials in Worker secrets. Exercise payments with the Toss test environment during development.

## Deployment workflow

- Use the existing checkout. Create a worktree only when requested.
- After appropriate validation, commit and push completed changes to `main`. Routine redeployment is authorized. Use [saas-production.yml](.github/workflows/saas-production.yml) for production releases.
- Serve the production app through the Cloudflare Workers Custom Domain. Give the SaaS Worker, D1, R2 and secrets their own environment bindings.
- Verify the workflow and public HTTPS application for SaaS releases at `https://bigbungi.com/`. Investigate failing deployments until they succeed or a concrete external blocker remains.
- Preserve unrelated user changes. Never commit credentials or generated caches.
