# Billing webhooks - raw body pattern

Every rail verifies the signature over the raw request bytes before parsing
(the route handlers read a bounded raw body; never call req.json() first) else 403.
Idempotent via webhook_events unique(provider+providerEventId).
Routes: Next.js handlers at apps/web/src/app/api/webhooks/stripe/route.ts and
apps/web/src/app/api/webhooks/chargily/route.ts.

Every handler writes into the one subscription row per (user, plan) through
the shared subscription lifecycle, so a customer holds a single subscription no
matter which rail pays for it.
