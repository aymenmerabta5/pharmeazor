import type * as React from "react";
import { useLocalSearchParams } from "expo-router";
import { ResetPasswordScreen } from "@/features/auth/reset-password-screen";
function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}
/** Recovery tokens are opaque and short; anything else is treated as absent. */
function readToken(value: string | string[] | undefined): string {
  const token = first(value)?.trim() ?? "";
  return token.length > 0 && token.length <= 1024 ? token : "";
}
export default function ResetPasswordRoute(): React.JSX.Element {
  const params = useLocalSearchParams<{ token?: string | string[]; error?: string | string[] }>();
  return (
    <ResetPasswordScreen token={readToken(params.token)} queryError={first(params.error) ?? null} />
  );
}
