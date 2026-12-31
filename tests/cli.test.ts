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
