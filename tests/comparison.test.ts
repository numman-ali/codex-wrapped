import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { calculateComparison, comparisonRows, comparisonSummary, formatRatio, tokenDates } from "../src/comparison";

let home: string;
let data: string;
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "wrapped-compare-"));
  data = join(home, ".codex");
  await mkdir(join(data, "archived_sessions"), { recursive: true });
});
afterEach(async () => { await rm(home, { recursive: true }); });

async function save(date: Date, count: number, compressed = false) {
  const timestamp = date.toISOString();
  const name = "rollout-" + timestamp.replaceAll(":", "-") + ".jsonl";
  const usage = { input_tokens: count - 2, output_tokens: 2, cached_input_tokens: 4 };
  const text = [
    { timestamp, type: "event_msg", payload: { type: "user_message" } },
    { timestamp, type: "token_usage_record", payload: { usage } },
  ].map(event => JSON.stringify(event)).join("\n");
  const path = join(data, "archived_sessions", name);
  if (compressed) await writeFile(path + ".zst", Bun.zstdCompressSync(text));
  else await writeFile(path, text);
}

test("year to date aligns the local cutoff, even on February 29", async () => {
  for (const year of [2023, 2024]) {
    const last = year === 2024 ? 29 : 28;
    await save(new Date(year, 1, last, 11), 10);
    await save(new Date(year, 1, last, 14), 20);
    await save(new Date(year, 2, 1, 10), 30);
  }
  const now = new Date(2024, 1, 29, 12);
  const ytd = await calculateComparison(2024, 2023, now, true, data);
  expect(ytd.baselineCutoff).toBe("2023-02-28");
  expect(ytd.cutoff).toBe("2024-02-29");
  for (const s of [ytd.baseline, ytd.current]) {
    expect(s.totalSessions).toBe(1);
    expect(s.totalTokens).toBe(10);
    expect(s.totalMessages).toBe(1);
  }
  const full = await calculateComparison(2024, 2023, new Date(2025, 0, 5), true, data);
  expect(full.yearToDate).toBe(false);
  expect(full.baseline.totalTokens).toBe(60);
  expect(full.current.totalTokens).toBe(60);
  expect(full.current.maxStreak).toBe(2);
});

test("both years use actual token dates, daily messages and uncached totals", async () => {
  const legacy = join(data, "archived_sessions", "rollout-2023-08-22-legacy.jsonl");
  await writeFile(legacy, JSON.stringify({ id: "legacy", timestamp: "2023-08-22T12:00:00Z" }));
  await save(new Date(2023, 8, 15, 12), 10, true);
  await save(new Date(2023, 8, 17, 12), 15);
  await save(new Date(2025, 0, 1, 12), 50);
  const report = await calculateComparison(2025, 2023, new Date(2026, 5, 1), false, data);
  expect(tokenDates(report.baseline)).toBe("Sep 15 – Sep 17");
  expect(report.baseline.totalSessions).toBe(3);
  expect(tokenDates(report.current)).toBe("Jan 1");
  expect(comparisonRows(report)[0]).toMatchObject({ before: 17, after: 46 });
  expect(report.baseline.dailyActivity.size).toBe(2);
  expect(comparisonSummary(report)).toMatch(/Total tokens\s+25\s+50\s+2×/);
});

test("ratios handle a missing baseline, declines, and small changes", () => {
  expect(formatRatio(0, 10)).toBe("–");
  expect(formatRatio(0, 0)).toBe("–");
  expect(formatRatio(10, 0)).toBe("0×");
  expect(formatRatio(100, 1)).toBe("<0.1×");
  expect(formatRatio(4, 2)).toBe("0.5×");
  expect(formatRatio(4, 4)).toBe("1×");
  expect(formatRatio(100, 101)).toBe(">1×");
  expect(formatRatio(100, 99)).toBe("<1×");
});

function run(...args: string[]) {
  const result = Bun.spawnSync([process.execPath, join(import.meta.dir, "../src/index.ts"), ...args], {
    env: { ...process.env, HOME: home, USERPROFILE: home, CI: "1", NO_COLOR: "1" },
    stdin: "ignore",
  });
  return { code: result.exitCode, text: result.stdout.toString() + result.stderr.toString() };
}

test("the CLI accepts the previous year implicitly or explicitly and preserves existing PNGs", async () => {
  await save(new Date(2024, 6, 25, 12), 100, true);
  await save(new Date(2025, 7, 1, 12), 300);
  const file = join(home, "two years.png");
  const explicit = join(home, "explicit.png");
  const first = run("--year", "2025", "--compare", "-o", file);
  expect(first.code).toBe(0);
  expect(first.text).toMatch(/Total tokens\s+100\s+300\s+3×/);
  const png = await readFile(file);
  expect(png.toString("hex", 0, 8)).toBe("89504e470d0a1a0a");
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1500, 1500]);
  expect(run("--compare", "2024", "-y", "2025", "--output", explicit).code).toBe(0);
  expect((await readFile(explicit)).equals(png)).toBe(true);
  expect(run("--compare=2024", "-y", "2025", "-o", file).code).toBe(1);
  expect((await readFile(file)).equals(png)).toBe(true);
}, 20000);

test("invalid years and missing history never produce a comparison", async () => {
  const out = join(home, "missing.png");
  for (const year of ["2025", "2026", "2024x", "25", "0"]) {
    const result = run("--year", "2025", "--compare", year, "-o", out);
    expect(result.code).toBe(1);
    expect(result.text).toContain("earlier than 2025");
  }
  await save(new Date(2025, 6, 25, 12), 100);
  const result = run("--year", "2025", "-o", out, "--compare");
  expect(result.code).toBe(1);
  expect(result.text).toContain("No Codex activity found for 2024");
  expect(await Bun.file(out).exists()).toBe(false);
});
