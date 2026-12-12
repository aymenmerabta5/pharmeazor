import { Redirect, Stack } from "expo-router";
import { useAuthSessionQuery } from "@/features/auth/queries";
import { sessionEmailVerified } from "@/lib/auth-model";

/**
 * The auth screens are for signed-out visitors and unverified sessions.
 *
 * A visitor whose email is verified has nothing to do on sign-in or sign-up,
 * so the whole `/auth` segment sends them back into the product. An
 * unverified session is different: guards send it to `/auth/verify-email`,
 * and bouncing every session holder to `/` would make that screen
 * unreachable. Mirrors the web auth layout.
 */
export default function AuthLayout() {
  const { data: session, isPending } = useAuthSessionQuery();
  if (!isPending && session?.user && sessionEmailVerified(session.user))
    return <Redirect href="/" />;
  return <Stack screenOptions={{ headerShown: false }} />;
}
