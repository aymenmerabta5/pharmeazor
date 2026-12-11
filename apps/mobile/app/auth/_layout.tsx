import { Redirect, Stack } from "expo-router";
import { useAuthSessionQuery } from "@/features/auth/queries";

/**
 * The auth screens are for signed-out visitors only.
 *
 * A visitor who already has a session has nothing to do on sign-in or
 * sign-up, so the whole `/auth` segment sends them back into the product
 * instead of showing a second identity form.
 */
export default function AuthLayout() {
  const { data: session, isPending } = useAuthSessionQuery();
  if (!isPending && session?.user) return <Redirect href="/" />;
  return <Stack screenOptions={{ headerShown: false }} />;
}
