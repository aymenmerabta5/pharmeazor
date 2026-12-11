import { describe, expect, it } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  buildJudgeCacheKey,
  buildJudgeMessages,
  createCachedJudge,
  JudgeCacheCorruptionError,
  type JudgeInput,
  type JudgeTransport,
} from "../../src/evaluation/judge";
import type { EvidencePassage } from "../../src/dataset/schema";

const EVIDENCE: EvidencePassage[] = [
  {
    evidence_id: "E1",
    text: "Amlodipine is a calcium channel blocker.",
    source_id: "SRC_TEST",
    source_name: "Test",
    section_code: "pharmacodynamics",
    chunk_id: null,
  },
];

const INPUT: JudgeInput = {
  arm: "oracle",
  questionId: "Q-1",
  question: "What is amlodipine?",
  answer: "Amlodipine is a calcium channel blocker.",
  evidence: EVIDENCE,
};

function fakeTransport(): JudgeTransport & { calls: number } {
  const transport = {
    calls: 0,
    async complete() {
      transport.calls += 1;
      return {
        content:
          '{"claims":[{"claim":"Amlodipine is a calcium channel blocker.","supported":true,"evidence_ids":["E1"]}]}',
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
        finish_reason: "stop",
        request_id: "req-1",
        latency_ms: 1,
      };
    },
  };
  return transport;
}

const CONFIG = {
  provider: "openrouter" as const,
  model: "openai/gpt-oss-120b",
  baseUrl: "https://openrouter.ai/api/v1",
};

describe("createCachedJudge", () => {
  it("calls the transport once and replays from disk afterwards", async () => {
    const dir = await mkdtemp(join(tmpdir(), "judge-cache-"));
    try {
      const transport = fakeTransport();
      const judge = createCachedJudge({ transport, cacheDir: dir, config: CONFIG });
      const first = await judge.judge(INPUT);
      const second = await judge.judge(INPUT);
      expect(transport.calls).toBe(1);
      expect(first.cached).toBe(false);
      expect(second.cached).toBe(true);
      expect(second.claims[0]!.outcome).toBe("supported");
      expect(judge.stats()).toEqual({ hits: 1, misses: 1 });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("keys the cache on the model, so a different model is a new call", async () => {
    const dir = await mkdtemp(join(tmpdir(), "judge-cache-"));
    try {
      const transport = fakeTransport();
      const first = createCachedJudge({ transport, cacheDir: dir, config: CONFIG });
      await first.judge(INPUT);
      const second = createCachedJudge({
        transport,
        cacheDir: dir,
        config: { ...CONFIG, model: "other/model" },
      });
      await second.judge(INPUT);
      expect(transport.calls).toBe(2);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("throws on a corrupt cache entry instead of silently calling again", async () => {
    const dir = await mkdtemp(join(tmpdir(), "judge-cache-"));
    try {
      const messages = buildJudgeMessages(INPUT);
      const key = buildJudgeCacheKey({
        provider: CONFIG.provider,
        model: CONFIG.model,
        baseUrl: CONFIG.baseUrl,
        promptVersion: "faithfulness-judge-v1",
        messages,
      });
      const path = join(dir, key.slice(0, 2), `${key}.json`);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, "{ not json", "utf8");
      const judge = createCachedJudge({
        transport: fakeTransport(),
        cacheDir: dir,
        config: CONFIG,
      });
      expect(judge.judge(INPUT)).rejects.toBeInstanceOf(JudgeCacheCorruptionError);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("throws when a cached entry's stored messages do not hash to its key", async () => {
    const dir = await mkdtemp(join(tmpdir(), "judge-cache-"));
    try {
      const messages = buildJudgeMessages(INPUT);
      const key = buildJudgeCacheKey({
        provider: CONFIG.provider,
        model: CONFIG.model,
        baseUrl: CONFIG.baseUrl,
        promptVersion: "faithfulness-judge-v1",
        messages,
      });
      const path = join(dir, key.slice(0, 2), `${key}.json`);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(
        path,
        JSON.stringify({
          cache_key: key,
          created_at: "2026-01-01T00:00:00Z",
          provider: CONFIG.provider,
          model: CONFIG.model,
          base_url: CONFIG.baseUrl,
          prompt_version: "faithfulness-judge-v1",
          arm: "oracle",
          question_id: "Q-1",
          answer_hash: "h",
          messages: { system: messages.system, user: `${messages.user} tampered` },
          response: {
            content: '{"claims":[]}',
            usage: {},
            finish_reason: "stop",
            request_id: null,
            latency_ms: 1,
          },
        }),
        "utf8",
      );
      const judge = createCachedJudge({
        transport: fakeTransport(),
        cacheDir: dir,
        config: CONFIG,
      });
      expect(judge.judge(INPUT)).rejects.toBeInstanceOf(JudgeCacheCorruptionError);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
