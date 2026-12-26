# EcoTrack Backend (Phases 01-04)

Express 5 + TypeScript + Mongoose API. Authentication stays in the Next.js frontend (Better Auth);
this service only verifies its JWTs.

## Setup

Requires Node 22+ and a MongoDB **replica set** (transactions). Atlas already is one. Locally:
start `mongod --replSet rs0`, run `rs.initiate()` once in `mongosh`, and add `?replicaSet=rs0` to the URI.

```bash
npm install
cp .env.example .env      # fill in values
npm run seed:admin        # once
npm run seed:centers      # demo recycling centers
npm run dev               # http://localhost:5000
```

### One-time local Admin password recovery

Use only when the existing Admin cannot sign in. Set `ADMIN_EMAIL` in the backend `.env` to the
existing Admin's email, then from this backend directory run:

```powershell
npm.cmd run admin:recover
```

The command uses Node's bundled and Windows system CA stores for this process only. It verifies
that exactly one matching Admin and one linked Better Auth credential account exist, prompts twice
for a hidden 12-128 character password, and requires typing `RECOVER` before updating only that
credential's password hash. It then verifies the hash and confirms the same user ID, email, role,
and account linkage. It does not create a session or create/delete a user. If any check is
ambiguous or inconsistent, it stops before writing. After a successful recovery, remove the
`admin:recover` entry from `package.json` and delete `scripts/recover-admin.ts` so the local
recovery mechanism is no longer available.

Production: `npm run build && npm start`.

The frontend's Better Auth server must be running and reachable for protected routes to work,
because the backend downloads its public keys from `/api/auth/jwks`.

## Checks

```bash
npm run typecheck
npm run lint
npm test   # needs a replica set at 127.0.0.1:27017 (rs0), or set MONGODB_TEST_URI
```

Tests create and drop their own `ecotrack_test_*` database. Use a local or disposable server.

## Frontend configuration

Checked against the frontend's `auth.ts`: additional fields, blocked-session hook and custom JWT
payload. The tests mirror those settings (Google login and `nextCookies` are not exercised).

- Set `BETTER_AUTH_URL` explicitly in the frontend and use the same value here. It becomes the
  token's issuer and audience.
- Use the same `MONGODB_URI`, `DB_NAME` and `BETTER_AUTH_SECRET` in both apps.
- Call `clearJwt()` on sign-in and sign-out, because the browser caches a token for 60 seconds.
- The API expects `Authorization: Bearer <token>`. The token's `role` and `isBlocked` are ignored;
  both are read from MongoDB on every request.

## JWT verification

| Item | Used | Override |
| --- | --- | --- |
| JWKS | `<BETTER_AUTH_URL>/api/auth/jwks` | `BETTER_AUTH_JWKS_URL` |
| Issuer and audience | `BETTER_AUTH_URL` (both always checked) | `JWT_ISSUER`, `JWT_AUDIENCE` |
| User id | `sub` claim = `user._id` | none |
| User collection | `user` | `AUTH_USER_COLLECTION` |
| Role field | `role`, any letter case; missing = customer | none |
| Blocked field | `isBlocked` | none |

Role and blocked status are always read from MongoDB, never from the token.

`provisionAccount` (used by the seed) creates accounts with Better Auth's server API using
default password hashing. If the frontend sets a custom `password.hash`, copy it into
`src/modules/auth/provisioning.ts`, or seeded accounts will not be able to sign in.

## API

See [docs/API_CONTRACT.md](docs/API_CONTRACT.md). Deployment: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

Deleting a category, area or Operator that has collection records returns `409`; deactivate it instead.

## Structure

`models` (database), `modules/<feature>` (`*.routes.ts` validate and respond, `*.service.ts` and
`*.query.ts` hold the logic), `middleware` (auth, roles, validation, errors), `utils`, `config`.

## Status rules

| From | Allowed next |
| --- | --- |
| REQUESTED | APPROVED, REJECTED, CANCELLED |
| APPROVED | SCHEDULED, REJECTED, CANCELLED |
| SCHEDULED | COLLECTED, REJECTED, CANCELLED |
| COLLECTED | AWAITING_PAYMENT (same transaction) |
| AWAITING_PAYMENT | PAID (signed Stripe webhook only) |
| PAID | COMPLETED |

- Rescheduling and reassignment keep the current status. A reassigned, scheduled request keeps its date.
- At least one actual weight must be above zero.
- Each item's `processingStatus` is `PENDING` after collection and `PROCESSED` once saved.

## Data and indexes

| Collection | Key indexes |
| --- | --- |
| categories | unique name (case-insensitive), unique slug |
| areas | unique name + city + district |
| recyclingCenters | unique name |
| requests | unique requestNumber; customer, operator, status, payment status, area (each with date); collectionDate; item category and processing status |
| payments | unique transactionId, unique gatewayReference, one PENDING and one PAID per request |
| webhookevents | unique eventId |
| notifications | userId + isRead + createdAt |
| user (Better Auth) | unique email, role |

Recycling results are stored on each entry of `requests.items[]`.

If you ran an earlier version of this backend against your database, run
`npm run reset:old-layout -- --yes` once. It **deletes** the old test data (not your users).

Users stay in Better Auth's `user` collection.

## Payments (Stripe Checkout)

Stripe sends the browser to `GET /api/v1/payments/success` or `/cancel` on this server. The session
is checked with Stripe there, then the browser is redirected to
`<CLIENT_URL>/dashboard/payments/success`, `/failed` or `/cancel` with `?requestId=`.

Stripe does not onboard businesses registered in Bangladesh (checked December 2026), so this
suits **test mode or an eligible foreign entity**. Taking real payments as a Bangladeshi business
needs a local gateway such as SSLCommerz.

The webhook is still needed in production, for payers who close the tab. Webhook: `POST /api/v1/webhooks/stripe`, events `checkout.session.completed`,
`checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`,
`checkout.session.expired`, `payment_intent.payment_failed`.

Local: `stripe listen --forward-to localhost:5000/api/v1/webhooks/stripe`, put the printed secret in
`STRIPE_WEBHOOK_SECRET`, restart, then pay with card `4242 4242 4242 4242`.

| Event | Payment record | Request `paymentStatus` / `status` |
| --- | --- | --- |
| Checkout created | PENDING | PENDING / AWAITING_PAYMENT |
| Card declined | stays PENDING (same session can retry) | FAILED / AWAITING_PAYMENT |
| Session expired, cancelled or creation failed | FAILED | FAILED / AWAITING_PAYMENT |
| Verified payment | PAID | PAID / PAID |

Stripe has a minimum card charge that depends on the account's settlement currency; smaller fees
are refused with a 400. A record whose `failureReason` starts with `Needs review` had a mismatch
and must be checked in the Stripe dashboard.

## Uploads

`POST /uploads`, multipart field `image`, JPG/PNG/WebP up to 2 MB. Returns
`{ url, publicId, format, width, height, bytes, purpose }`, stored under `ecotrack/<purpose>`.
Optional `?purpose=`: `category` (Admin), `profile` (anyone), `waste` (Customer), `proof`
(assigned Operator, with `requestId`), `general`. Without it, Admin uploads count as `category`
and others as `general`, because the current frontend sends no purpose.

## AI assistant

Gemini `generateContent` (`GEMINI_MODEL`, default `gemini-3.5-flash-lite`), 20 s timeout. The model
receives only active categories, prices and service areas, never account data. History is limited
to 20 turns and messages to 1,000 characters.

## Verifying the real services

`npm run check:integrations` calls Stripe (test key), Cloudinary and Gemini with your keys.
The webhook still needs the `stripe listen` test above.

## Deployment notes

- Set every variable in the host's settings; set `NODE_ENV=production` and `TRUST_PROXY=1`
  behind a proxy. Build `npm run build`, start `npm start`.
- `CLIENT_URL` must be the deployed frontend origin (the first one is used for Stripe return pages).
- Create a separate webhook endpoint in Stripe for the deployed URL and use its secret.
- The AI and request limits are kept in memory, so they are per server instance.

## Known limitations

- Several frontend pages have not been compared with the API (see the contract).
- Stripe, Cloudinary and Gemini have not been run against the real services.
- There is no admin payment-history or customer-list endpoint.
- A payment flagged "Needs review" has to be resolved by hand.
