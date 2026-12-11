import { headers } from "next/headers";
import { redirect } from "next/navigation";
import type * as React from "react";
import { Suspense } from "react";
import { auth } from "@repo/auth";

/**
 * The auth screens are for signed-out visitors only.
 *
 * A visitor who already has a session has nothing to do on sign-in or
 * sign-up, so the whole `/auth` segment sends them back into the product
 * instead of showing a second identity form.
 */
async function AnonymousOnlyAuthLayout({
  children,
}: {
  children: React.ReactNode;
}): Promise<React.JSX.Element> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (session?.user) redirect("/");
  return <>{children}</>;
}

export default function AuthLayout({ children }: { children: React.ReactNode }): React.JSX.Element {
  return (
    <Suspense fallback={<div className="min-h-64" aria-busy="true" />}>
      <AnonymousOnlyAuthLayout>{children}</AnonymousOnlyAuthLayout>
    </Suspense>
  );
}
