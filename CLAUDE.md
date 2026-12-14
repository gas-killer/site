# CLAUDE.md: gas-killer/site

gaskiller.xyz: landing page, dashboard, user and integrator docs (`content/docs`), and the
analyzer UI. Maintainers with access to the private `gas-killer/roadmap` repo should read its `CLAUDE.md`
first for project-wide context.

## Which branch

Production deploys **`dormant-service`**, not `main`, while the Gas Killer service is torn down.
That branch is never merged into `main`. Changes production needs go on `dormant-service`, and on
`main` too if they should survive a return to the live service. Internal notes:
`gas-killer/roadmap`, `operations/site.md`.

## Commands

```bash
npm ci
npm run dev
GH_TOKEN=$(gh auth token) npm run check:openapi   # API docs vs service/router/docs/openapi.json (service is private; not run in CI)
npm test                  # needs TEST_DATABASE_URL (a throwaway Postgres)
npm run build
```

## Rules

- **Docs here are for users and integrators.** Developer and maintainer material belongs in
  the code repos' READMEs (or the internal `gas-killer/roadmap`), not in `content/docs`.
- **Never hard-code contract addresses** in docs. Pages resolve them from
  `https://testnet.gaskiller.xyz/avs-metadata` (the `<AvsContracts />` component). On
  `dormant-service` the router is gone (testnet torn down 2026-12-11), so the component shows `LAST_PUBLISHED` from
  `lib/avs-metadata.ts` instead.
- On `dormant-service`, `SERVICE_DORMANT` in `lib/service-status.ts` drives the docs banner, the
  notices and the playground's Send button. Turning it off does not restore the deleted demos.
- The analyzer runs the published `@gas-killer/analyzer-wasm`. To test unreleased analyzer changes, follow the
  README's `wasm-pack` + `npm install --no-save` flow, and never commit the `file:` dependency.
- RPC URLs (`RPC_ETHEREUM`, `RPC_SEPOLIA`) are server-side only. Never expose them to the client bundle.
- The WASM analyzer runs on empty state, so its savings figures are estimates. Don't make copy claim more.
