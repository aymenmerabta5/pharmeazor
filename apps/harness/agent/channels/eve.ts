import { eveChannel } from "eve/channels/eve";
import { localDev, verifyHttpBasic, withAuthChallenges, type AuthFn } from "eve/channels/auth";

/**
 * Inbound eve HTTP channel.
 *
 * The browser never talks to this service directly: the Next application
 * proxies `/eve/v1/*` over the private loopback with the shared proxy
 * credential. HTTP Basic therefore authenticates the proxy, not an end user;
 * the forwarded end-user identity arrives only through `trustedForwarders`.
 *
 * The proxy password is the configured `EVE_INTERNAL_AUTH_SECRET` itself,
 * because `packages/api/src/harness/upstream.ts` sends that value. The signed
 * internal envelope does not use it directly: both signer and verifier derive a
 * separate HMAC key with a fixed purpose label (see
 * `agent/lib/internal-auth.ts`), so the Basic header value is not the envelope
 * key. A leaked Basic header still exposes the raw secret, and rotating
 * `EVE_INTERNAL_AUTH_SECRET` is the remedy; a fully separate Basic credential
 * would require changing the application-side sender too.
 *
 * IP allowlisting: `eve/channels/auth` exports `createIpAllowList` and
 * `isIpAllowed`, but eve exposes the trusted peer address (`requestIp`) only to
 * custom `defineChannel` route handlers. An `eveChannel` `AuthFn` receives a
 * bare `Request`, and reading `x-forwarded-for` there would trust a spoofable
 * header, so this channel does not pretend to enforce an IP policy. The
 * deployment must bind the harness to loopback or a private network and keep
 * the proxy credential secret. If a custom route is ever added, enforce
 * `isIpAllowed(args.requestIp, createIpAllowList([...]))` there.
 */

const PROXY_USERNAME = "ghostinit-web-proxy";

function configuredSecret(): string | null {
  const value = process.env.EVE_INTERNAL_AUTH_SECRET?.trim();
  if (!value || value.length < 32 || value.startsWith("REPLACE_WITH")) return null;
  return value;
}

const proxyAuth: AuthFn<Request> = withAuthChallenges(
  (request) => {
    const password = configuredSecret();
    if (!password) return null;
    const result = verifyHttpBasic(request.headers.get("authorization"), {
      username: PROXY_USERNAME,
      password,
    });
    if (!result.ok) return null;
    return { ...result.sessionAuth, principalType: "service" };
  },
  [{ scheme: "Basic", parameters: { realm: "ghostinit-eve", charset: "UTF-8" } }],
);

export default eveChannel({
  // In production the proxy credential is the only accepted auth. `localDev()`
  // is Eve's own helper: it authenticates only a loopback development server
  // reached without a cross-site browser origin, which is exactly how
  // `eve eval` starts its local host. It never authenticates a production
  // request, so the deployed boundary is unchanged.
  //
  // Order matters: the application proxy also reaches Eve over loopback with
  // no browser Origin, so `localDev()` would otherwise authenticate the
  // proxy's request itself (principal `local-dev`) before the Basic credential
  // is checked. That made every forwarded end-user principal untrusted and the
  // session route answered 403 "Caller is not authorized to assert a forwarded
  // principal". The proxy credential is tried first, and `localDev()` remains
  // the fallback for a direct loopback call such as `eve eval`.
  auth: [proxyAuth, localDev()],
  trustedForwarders: (forwarder) =>
    forwarder.authenticator === "http-basic" &&
    forwarder.principalId === PROXY_USERNAME &&
    forwarder.principalType === "service",
});
