/** The public snapshot the share route renders. No session or owner identity. */
export interface SharedConversationEntry {
  readonly role: "user" | "assistant";
  readonly text: string;
}

export interface SharedConversation {
  readonly token: string;
  readonly title: string;
  readonly createdAt: string;
  readonly transcript: readonly SharedConversationEntry[];
}
