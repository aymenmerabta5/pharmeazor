/**
 * Header names for the signed application-internal envelope.
 *
 * The harness signs every internal request with these names and every internal
 * route reads them, so they live here instead of being repeated as string
 * literals in each process. The HMAC construction itself stays in the node-only
 * signer and verifier; this module is safe to import from any runtime.
 */
export const EVE_INTERNAL_SIGNATURE_HEADER = "X-GhostInit-Eve-Signature";
export const EVE_INTERNAL_TIMESTAMP_HEADER = "X-GhostInit-Eve-Timestamp";
