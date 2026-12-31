import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { collectCodexUsageData, listCodexSessionFiles, scanCodexUsage } from "../src/collector";

let home: string;
const day = "sessions/2025/03/15/";
const stamp = "2025-03-15T12:00:00Z";
const row = (type: string, payload: object, timestamp = stamp) => JSON.stringify({ timestamp, type, payload });
const event = (type: string, fields: object, timestamp = stamp) => row("event_msg", { type, ...fields }, timestamp);
const prompt = event("user_message", {});
const usage = (input: number, output: number) => ({
  input_tokens: input, output_tokens: output, total_tokens: input + output,
  cached_input_tokens: 3, reasoning_output_tokens: 1,
});
const snapshot = (total: number) => event("token_count", {
  info: { last_token_usage: usage(8, 2), total_token_usage: usage(total - 2, 2) },
});
const sample = [
  row("session_meta", { cwd: "/tmp/example" }),
  row("turn_context", { model: "test-model" }),
  "malformed",
  prompt,
  snapshot(10),
].join("\r\n");

beforeEach(async () => { home = await mkdtemp(join(tmpdir(), "wrapped-test-")); });
afterEach(async () => { await rm(home, { recursive: true }); });

async function save(name: string, data: string | Uint8Array) {
  const path = join(home, name);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, typeof data === "string" && name.endsWith(".zst") ? Bun.zstdCompressSync(data) : data);
  return path;
}

test("plain and Zstandard streams produce identical results, including the final unterminated line", async () => {
  const file = await save(day + "with spaces.jsonl", sample);
  const plain = await collectCodexUsageData(2025, home);
  await rm(file);
  await save(day + "with spaces.jsonl.zst", sample);
  const zipped = await collectCodexUsageData(2025, home);
  expect(zipped).toEqual(plain);
  expect(zipped.events).toEqual([{
    timestamp: stamp, model: "test-model", inputTokens: 8, cachedInputTokens: 3,
    outputTokens: 2, reasoningOutputTokens: 1, totalTokens: 10,
  }]);
  expect(zipped.projects.has("/tmp/example")).toBe(true);
  expect(zipped.totalMessages).toBe(1);
  expect(await readdir(dirname(file))).toEqual(["with spaces.jsonl.zst"]);
});

test("accepts independent archives, preferring the plain copy of a rollout during compression", async () => {
  await save(day + "rollout-2025-03-15-a.jsonl.zst", snapshot(10));
  const plain = await save(day + "rollout-2025-03-15-a.jsonl", sample);
  await save("archived_sessions/rollout-2025-03-15-a.jsonl.zst", sample);
  await save("archived_sessions/rollout-2025-03-15-b.jsonl.zst", sample);
  await save(day + "notes.zst", "unrelated");
  await save(day + "incomplete.jsonl.zst.tmp", "incomplete");
  expect(await listCodexSessionFiles(2025, home)).toContain(plain);
  const result = await collectCodexUsageData(2025, home);
  expect(result.totalSessions).toBe(2);
  expect(result.events).toHaveLength(2);
  expect(result.totalMessages).toBe(2);
});

test("skips large tool payloads and preserves UTF-8 across chunks and concatenated zstd frames", async () => {
  const bytes = Buffer.from([row("response_item", { text: "x".repeat(3_000_000) }),
    row("turn_context", { padding: "y".repeat(200_000), model: "λ-test" }), prompt, snapshot(10)].join("\n"));
  const split = bytes.indexOf("λ") + 1;
  await save(day + "test.jsonl.zst", Buffer.concat([
    Bun.zstdCompressSync(bytes.subarray(0, split)), Bun.zstdCompressSync(bytes.subarray(split)),
  ]));
  const result = await collectCodexUsageData(2025, home);
  expect(result.events[0].model).toBe("λ-test");
  expect(result.totalMessages).toBe(1);
});

test("fails on a corrupt or incomplete compressed stream instead of returning partial stats", async () => {
  const bytes = Bun.zstdCompressSync(sample);
  await save(day + "broken.jsonl.zst", Buffer.concat([bytes, bytes.subarray(0, -1)]));
  await expect(collectCodexUsageData(2025, home)).rejects.toThrow("broken.jsonl.zst");
});

test("counts unchanged snapshots once, but keeps equally sized requests and independent sessions", async () => {
  await save(day + "one.jsonl.zst", [snapshot(10), snapshot(10), snapshot(20)].join("\n"));
  await save(day + "two.jsonl", snapshot(10));
  const result = await collectCodexUsageData(2025, home);
  expect(result.events.map((e) => e.totalTokens)).toEqual([10, 10, 10]);
});

test("counts completed messages and per-response records without duplicating their status events", async () => {
  await save(day + "modern.jsonl.zst", [
    snapshot(10),
    event("item_completed", { turn_id: "one", item: { type: "UserMessage", id: "m1" } }),
    prompt,
    row("token_usage_record", { model: "actual", usage: usage(8, 2) }),
    snapshot(20),
    row("token_usage_record", { model: "actual", usage: usage(9, 2) }),
    event("item_completed", { turn_id: "two", item: { type: "UserMessage", id: "m2" } }),
  ].join("\n"));
  const result = await collectCodexUsageData(2025, home);
  expect(result.totalMessages).toBe(2);
  expect(result.events.map((e) => e.totalTokens)).toEqual([10, 10, 11]);
  expect(result.events[1].model).toBe("actual");
});

test("counts just the reporting period in a resumed session, keeping earlier cumulative counters", async () => {
  const old = "2024-12-30T12:00:00Z";
  const count = (input: number, timestamp: string) =>
    event("token_count", { info: { total_token_usage: usage(input, 2) } }, timestamp);
  await save("sessions/2024/12/30/older.jsonl.zst", [
    row("session_meta", { cwd: "/tmp/old" }, old), count(100, old), count(115, stamp),
    prompt, count(200, "2025-04-01T12:00:00Z"),
  ].join("\n"));
  await save("sessions/2024/12/29/old.jsonl", count(12, old));
  const totals: number[] = [];
  const result = await scanCodexUsage(2025, (e) => totals.push(e.totalTokens), home, Date.parse("2025-03-16T00:00:00Z"));
  expect(totals).toEqual([15]);
  expect(result.totalMessages).toBe(1);
  expect(result.totalSessions).toBe(1);
  expect(result.projects.size).toBe(1);
});

test("keeps new work in a fork and skips replayed turns even when timestamps change", async () => {
  const turn = event("task_started", { turn_id: "parent" });
  const message = event("item_completed", {
    turn_id: "parent", item: { id: "p1", type: "UserMessage", content: ["request"] },
  });
  const original = [turn, message, snapshot(10)].join("\n");
  await save(day + "rollout-2025-03-15-a.jsonl", original);
  await save("archived_sessions/rollout-2025-03-16-b.jsonl.zst", [
    original.replaceAll("03-15", "03-16"),
    event("task_started", { turn_id: "child" }),
    snapshot(20),
    event("item_completed", {
      turn_id: "child", item: { id: "p1", type: "UserMessage", content: ["request"] },
    }, "2025-03-16T12:00:00Z"),
  ].join("\n"));
  const result = await collectCodexUsageData(2025, home);
  expect(result.totalSessions).toBe(2);
  expect(result.events).toHaveLength(2);
  expect(result.dailyActivity.get("2025-03-15")).toBe(1);
  expect(result.dailyActivity.get("2025-03-16")).toBe(1);
});

test("reused item IDs with different message content are not copies", async () => {
  for (const value of ["a", "b"]) {
    await save(day + value + ".jsonl", event("item_completed", {
      turn_id: "1", item: { id: "1", type: "UserMessage", content: [value] },
    }));
  }
  expect((await collectCodexUsageData(2025, home)).totalMessages).toBe(2);
});

test("different response IDs count separately, even at the same size", async () => {
  const rec = (id: string) => row("token_usage_record", { response_id: id, usage: usage(8, 2) });
  await save(day + "one.jsonl", [rec("a"), rec("b"), snapshot(20)].join("\n"));
  await save(day + "two.jsonl.zst", [rec("b"), rec("c"), snapshot(20)].join("\n"));
  expect((await collectCodexUsageData(2025, home)).events).toHaveLength(3);
});

test("runs from archived sessions alone and handles an empty directory", async () => {
  expect((await collectCodexUsageData(2025, home)).totalSessions).toBe(0);
  await save("archived_sessions/rollout-2025-03-15-a.jsonl.zst", sample);
  const result = await collectCodexUsageData(2025, home);
  expect(result.totalSessions).toBe(1);
  expect(result.events[0].totalTokens).toBe(10);
});
