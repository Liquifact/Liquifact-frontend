# Contributing to LiquiFact Frontend

1. Use Node.js 20.9+ and install with `npm ci`.
2. Branch from `main` and keep changes focused.
3. Run `npm run lint`, `npm run typecheck`, `npm test`, `npm run test:ui`, and `npm run build` before opening a PR.
   - `npm run typecheck` runs `tsc -p tsconfig.typecheck.json` (`checkJs`) across `lib/**/*.js`, `components/**/*.jsx`, and `app/**/*.jsx`.
4. If you change dependencies, commit the regenerated `package-lock.json`.
5. To check UI test coverage, run `npm run test:coverage`.

## End-to-end tests

`e2e/` holds Playwright smoke tests that drive the production build in a real
browser. They cover marketplace filtering and URL sync, opening an invoice, the
submit wizard, the offline demo-data fallback, theme persistence, and on-chain
invoice funding (wallet connect, review dialog, signing, confirmation, activity
drawer, signature rejection, and wrong-network blocking). They need no backend
or live Stellar network: the app is built with
`NEXT_PUBLIC_API_URL=http://127.0.0.1:4010` and each spec answers that origin
with `page.route` (see `e2e/fixtures.mjs`), while `e2e/funding.spec.mjs` uses a
stubbed Freighter wallet (`e2e/wallet-stub.mjs`) and a route-mocked Soroban RPC
and Horizon server (`e2e/rpc-mock.mjs`).

One-time setup:

```bash
npm ci
npx playwright install chromium          # on Linux CI also: --with-deps
```

Run:

```bash
npm run test:e2e                          # builds, starts the app on port 3100, runs headless
npx playwright test e2e/funding.spec.mjs  # on-chain funding flow only
npx playwright test e2e/submit.spec.mjs   # a single file
npx playwright test --headed              # watch it run
npx playwright show-report                # open the HTML report after a CI run
```

Notes:

- `npm run test:e2e` runs `npm run build` first, so it replaces `.next/`. Stop
  `npm run dev` before running it. Set `E2E_PORT` to use another port.
- A running server on the port is reused outside CI.
- Every test fails on a browser-logged Content-Security-Policy violation or an
  uncaught page error (including hydration errors).
- `npm test` and `npm run test:ui` do not run `e2e/`.

Styling lives in `app/globals.css` (design tokens at the top, light and dark
themes). Shared UI is in `components/`, API access and config in `lib/`.
See the [Documentation Index](docs/README.md) for an overview of all repository docs under `docs/`.
