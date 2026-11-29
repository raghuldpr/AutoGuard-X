# Autoguard X

Autoguard X is a college capstone that demonstrates an India-focused used-car marketplace. Visitors can browse fictional cars and compare prices. Demo accounts let reviewers try the buyer, seller, and admin workflows.

[Live demo][demo] · [Demo sign-in][sign-in]

[![Autoguard X home page showing a graphite car and the Browse cars action](Docs/assets/autoguard-x-home.jpg)][demo]

## What you can try

| Role | Workflows |
|---|---|
| **Guest** | Browse published cars, filter by vehicle details or budget, and open a listing. |
| **Buyer** | Save cars, compare up to three, read evidence reports, calculate ownership costs, enquire, request a test drive, and make a non-binding offer. |
| **Seller** | Create a listing, submit it for review, respond to enquiries and test drives, and manage offers. |
| **Admin** | Approve, reject, or request changes to listings and resolve complaints. |

The live demo offers four fictional accounts under **Demo login**. Sign in as **Buyer** to open the [Aster Metro evidence report][evidence] or as **Admin** to see the [sample complaint][complaints].

Evidence reports use deterministic rules and fictional asking prices. Vehicle records and seller claims are unverified. Listings and evidence reports link to official Parivahan checks for registration, pending challans, insurance, and pollution certificates. Payments are simulations.

## Run locally

Requires Node.js **22.13+**, pnpm **11.25.0**, and OpenSSL for generating a session secret. Run the commands from the repository root.

```sh
pnpm install --frozen-lockfile
cp .dev.vars.example .dev.vars
openssl rand -hex 32
```

In `.dev.vars`, paste the generated value into `SESSION_SECRET` and set `DEMO_MODE=true`. Then apply the local D1 migrations, seed the fictional data, and start the app.

```sh
pnpm db:migrate
pnpm db:seed
pnpm dev
```

Open [localhost:5173](http://127.0.0.1:5173/) and choose **Sign in** to switch between demo roles.

## Project structure

```text
src/
  client/      React screens, components, and the API client
  server/      Hono Worker routes and business rules
  shared/      TypeScript contracts used by the client and Worker
migrations/    Versioned Cloudflare D1 schema changes
public/images/ Illustrative vehicle images served as static assets
scripts/       Local seed, smoke test, and demo rehearsal
tests/         Schema and API integration tests
Docs/assets/   README screenshot
```

Vite builds the React and TypeScript frontend. Cloudflare Static Assets serves the app and vehicle photos. The browser calls the Hono Worker at `/api/v1`, and the Worker stores marketplace data in Cloudflare D1.

## Verify

```sh
pnpm typecheck
pnpm build
node --test tests/*.test.mjs tests/*.integration.mjs
pnpm test:rehearsal
pnpm release:dry-run
```

The integration tests and role rehearsal use disposable local D1 databases. With the local app running, run `pnpm test:smoke` to check routes, static assets, and public API access.

## Deployment

The demo runs on Cloudflare Workers with a separate hosted D1 database. The [release configuration template](wrangler.release.example.jsonc) defines the Worker and its bindings. Use `pnpm release:dry-run` to check the release bundle locally.

[demo]: https://autoguard-x.innovatexcrew.workers.dev/
[sign-in]: https://autoguard-x.innovatexcrew.workers.dev/login
[evidence]: https://autoguard-x.innovatexcrew.workers.dev/reports/6fd6711d-8918-40b0-90fb-57e89b2f3fa2
[complaints]: https://autoguard-x.innovatexcrew.workers.dev/admin/complaints?status=open
