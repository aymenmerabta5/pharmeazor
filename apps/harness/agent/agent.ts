import { createGroq } from "@ai-sdk/groq";
import { defineAgent, type EveLanguageModel } from "eve";

// Groq is a direct provider: the key stays server-side and the model is
// resolved in code instead of through the Vercel AI Gateway.
const groq = createGroq({
  apiKey: process.env.GROQ_API_KEY,
});

const model: EveLanguageModel = groq.languageModel("openai/gpt-oss-120b");

export default defineAgent({
  model,
  // AI Gateway has no metadata for a direct provider model, so eve needs the
  // window to decide when to compact. Groq reports 131,072 tokens for
  // openai/gpt-oss-120b.
  modelContextWindowTokens: 131_072,
  modelOptions: {
    providerOptions: {
      // gpt-oss always reasons, and Groq picks the reasoning format per
      // request unless it is pinned. `parsed` keeps the reasoning in its own
      // field so the transcript can show it as a separate part; `raw` would
      // inline the channel markers in the answer text.
      groq: { reasoningFormat: "parsed" },
    },
  },
});
