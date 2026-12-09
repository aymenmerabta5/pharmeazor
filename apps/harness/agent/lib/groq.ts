/**
 * The Groq credential the agent's model needs.
 *
 * The value is read when the check runs, never at module load, so a build with
 * a placeholder credential can still compile the agent. The error names the
 * variable and never includes the value.
 */
export function requireGroqApiKey(): string {
  const value = process.env.GROQ_API_KEY?.trim();
  if (!value || value.startsWith("REPLACE_WITH")) {
    throw new Error(
      "GROQ_API_KEY is not configured. Set a real Groq API key in the server environment " +
        "before starting an Eve turn.",
    );
  }
  return value;
}
