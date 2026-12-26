# Deployment

Needs a host that runs a long-lived Node 22+ process, and MongoDB Atlas (or another replica set).

| Setting | Value |
| --- | --- |
| Build command | `npm ci --include=dev && npm run build` |
| Start command | `npm start` |
| Health check | `GET /health` (200 when the database answers, 503 otherwise) |

## Environment variables

Required: `NODE_ENV=production`, `MONGODB_URI`, `DB_NAME`, `CLIENT_URL` (frontend origin, https, no
path), `BETTER_AUTH_URL` (same value the frontend uses), `SERVER_URL` (this API's public https URL), `TRUST_PROXY=1` behind one proxy.
Production start is refused for localhost or http URLs.

Features: `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `PAYMENT_CURRENCY`;
`CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`; `GEMINI_API_KEY`, `GEMINI_MODEL`.

Most hosts set `PORT` themselves. `.env.example` lists the optional ones.

## Order

1. Deploy the frontend with `BETTER_AUTH_URL` set to its public URL and
   `NEXT_PUBLIC_SERVER_URL` set to the backend URL (no `/api/v1`).
2. Deploy this backend. In Atlas, allow the host's outbound addresses.
3. From your machine, with `.env` pointing at the production database: `npm run seed:admin`
   (needs `BETTER_AUTH_SECRET` equal to the frontend's, and `ADMIN_*`) and `npm run seed:centers`.
   Remove the `ADMIN_*` values afterwards.
4. In Stripe, add the webhook `https://<backend>/api/v1/webhooks/stripe` with the events listed in the
   README, and copy its signing secret into `STRIPE_WEBHOOK_SECRET`.
5. Run `npm run check:integrations` with test keys, then complete one test payment end to end.

## Notes

- Logs go to stdout. Tokens and secrets are not logged.
- Rate limits are held in memory, so they apply per instance.
- If startup warns that the `user` collection could not be indexed, look for duplicate emails.
