# GypCraft Store Reset Worker

This is a separate Cloudflare Worker backend. The Admin App now contains the preview and confirmation UI, but the action stays unavailable until the Worker is deployed and its URL is configured. Do not deploy until the origin and service-account secrets are configured and the preview flow is tested against a disposable test Store.

## Endpoints

- `POST /preview` — verifies a recently signed-in Firebase Admin, validates selected Store IDs, and counts records under each selected Store root.
- `POST /execute` — requires the exact confirmation phrase `RESET SELECTED STORES`, creates a revocation tombstone, recursively deletes only the selected Store documents and their nested subcollections, then writes an Admin audit record.

## Protected data

The Worker never traverses or deletes global `catalog`, `directSales`, `admins`, Admin Stock, or other top-level collections. Existing `revokedUsers` entries are retained; selected Store IDs receive a `reason: deleted` tombstone. Store Auth users are not deleted by this endpoint.

## Required Cloudflare secrets

Set these with `wrangler secret put` (never commit them):

- `SERVICE_ACCOUNT_EMAIL`
- `SERVICE_ACCOUNT_PRIVATE_KEY`

The Google service account must have only the Firestore permissions needed for reading and deleting Store documents and writing revocation/audit records. Do not paste its private key into ChatGPT or GitHub.

## Required configuration

1. Replace `ALLOWED_ORIGIN` in `wrangler.toml` with the exact Admin App origin.
2. Create the Cloudflare Worker and add the two secrets above.
3. Run the preview endpoint with a disposable test Store and inspect the returned Store IDs and document count.
4. Test execute only on a disposable test Store after the preview has been reviewed.
5. Add the deployed Worker base URL to the Admin App build environment as `VITE_STORE_RESET_API_URL` (no trailing slash), then rebuild/redeploy the Admin App. The Settings screen already contains the confirmation UI.

## Safety notes

- The Worker requires a Firebase ID token whose `auth_time` is no older than five minutes and checks `/admins/{uid}` server-side.
- The 6-digit App PIN is not treated as backend authorization.
- A single fixed lock document prevents simultaneous reset operations. If a Worker is terminated unexpectedly, the lock may need manual Admin review before another reset.
- A failed operation can be retried because deleting already-removed documents is treated as safe.
- The reset is limited to 30 selected Stores and 20,000 nested documents per operation.
- This code has not been deployed or run against production Firestore.
