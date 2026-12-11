import { headers } from "next/headers";
import { redirect } from "next/navigation";
import type * as React from "react";
import { Suspense } from "react";
import { auth } from "@repo/auth";

/**
 * The auth screens are for signed-out visitors and unverified sessions.
 *
 * A visitor whose email is verified has nothing to do on sign-in or sign-up,
 * so the segment sends them back into the product. An unverified session is
 * different: the `/agent` and share guards send it to `/auth/verify-email`, and
 * bouncing every session holder to `/` would make that screen unreachable.
 */
async function AnonymousOnlyAuthLayout({
  children,
}: {
  children: React.ReactNode;
}): Promise<React.JSX.Element> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (session?.user && session.user.emailVerified) redirect("/");
  return <>{children}</>;
}

export default function AuthLayout({ children }: { children: React.ReactNode }): React.JSX.Element {
  return (
    <Suspense fallback={<div className="min-h-64" aria-busy="true" />}>
      <AnonymousOnlyAuthLayout>{children}</AnonymousOnlyAuthLayout>
    </Suspense>
  );
}
