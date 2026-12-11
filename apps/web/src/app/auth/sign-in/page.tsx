import { RequestLocalizedMetadataBoundary } from "@/lib/request-localized-metadata";
import { SignInScreen } from "@/features/auth/sign-in-screen";

type SignInSearchParams = { reset?: string | string[] };

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<SignInSearchParams>;
}) {
  const query = await searchParams;
  return (
    <>
      <RequestLocalizedMetadataBoundary />
      <SignInScreen passwordReset={first(query.reset) === "success"} />
    </>
  );
}
