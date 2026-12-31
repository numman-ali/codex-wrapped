import { expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("the CLI reads only archived data and saves a PNG without overwriting an earlier card", async () => {
  const home = await mkdtemp(join(tmpdir(), "wrapped-cli-"));
  try {
    const archive = join(home, ".codex", "archived_sessions");
    const preload = join(home, "offline.ts");
    const output = join(home, "wrapped 2025.png");
    await mkdir(archive, { recursive: true });
    await writeFile(preload, "globalThis.fetch = async () => new Response(null, {status: 503})");
    const event = JSON.stringify({
      timestamp: "2025-03-15T12:00:00Z", type: "event_msg", payload: { type: "user_message" },
    });
    await writeFile(join(archive, "rollout-2025-03-15-test.jsonl.zst"), Bun.zstdCompressSync(event));
    const args = [process.execPath, "--preload", preload, join(import.meta.dir, "../src/index.ts"),
      "--year", "2025", "--output", output];
    const env = { ...process.env, HOME: home, USERPROFILE: home, CI: "1" };
    const first = Bun.spawnSync(args, { env, stdin: "ignore" });
    expect(first.exitCode).toBe(0);
    const png = await readFile(output);
    expect(png.toString("hex", 0, 8)).toBe("89504e470d0a1a0a");
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1500, 1400]);
    await writeFile(output, "previous report");
    const second = Bun.spawnSync(args, { env, stdin: "ignore" });
    expect(second.exitCode).toBe(1);
    expect(await readFile(output, "utf8")).toBe("previous report");
  } finally {
    await rm(home, { recursive: true });
  }
}, 20000);

test("one choice saves the comparison and opens an X draft for both years", async () => {
  const home = await mkdtemp(join(tmpdir(), "wrapped-share-"));
  try {
    const archive = join(home, ".codex", "archived_sessions");
    const preload = join(home, "offline.ts");
    const urlPath = join(home, "intent.txt");
    await mkdir(archive, { recursive: true });
    for (const year of [2024, 2025]) {
      const event = JSON.stringify({
        timestamp: `${year}-03-15T12:00:00Z`, type: "token_usage_record",
        payload: { usage: { input_tokens: year, output_tokens: 5 } },
      });
      await writeFile(join(archive, `rollout-${year}-03-15-test.jsonl`), event);
    }
    // Intercept platform commands, including clipboard helpers and URL openers.
    await writeFile(preload, `
      import { writeFileSync } from "node:fs";
      globalThis.prompt = () => "B";
      globalThis.fetch = async () => new Response(null, {status: 503});
      Bun.spawn = ([command, url]) => {
        const draft = ["open", "xdg-open", "start"].includes(command);
        if (draft) writeFileSync(${JSON.stringify(urlPath)}, url);
        const exitCode = draft ? 0 : 1;
        return { exitCode, exited: Promise.resolve(exitCode), stderr: null };
      };
    `);
    const result = Bun.spawnSync([
      process.execPath, "--preload", preload, join(import.meta.dir, "../src/index.ts"),
      "--year", "2025", "--compare",
    ], {
      env: { ...process.env, HOME: home, USERPROFILE: home, TMPDIR: home, CI: "1" },
      stdin: "ignore", timeout: 10000,
    });
    expect(result.exitCode).toBe(0);
    const png = await readFile(join(home, "codex-wrapped-2024-vs-2025.png"));
    expect(png.toString("hex", 0, 8)).toBe("89504e470d0a1a0a");
    const draft = new URL(await readFile(urlPath, "utf8"));
    expect(draft.origin + draft.pathname).toBe("https://x.com/intent/tweet");
    const message = draft.searchParams.get("text");
    expect(message).toMatch(/2024.*2,029 tokens/);
    expect(message).toMatch(/2025.*2,030 tokens/);
    expect(message).not.toContain(home);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
}, 20000);
