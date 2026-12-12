import { useLocalSearchParams } from "expo-router";
import { SharedConversationScreen } from "@/features/share/screen";

/** The public share link: `/share/[token]`, the mobile twin of the web page. */
export default function ShareTokenRoute() {
  const params = useLocalSearchParams<{ token: string | string[] }>();
  const token = Array.isArray(params.token) ? (params.token[0] ?? "") : (params.token ?? "");
  return <SharedConversationScreen token={token} />;
}
