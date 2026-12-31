import { basename, join } from "node:path";

export interface SessionFile {
  path: string;
  year: number;
}

// A resumed thread can contain activity from a year after its creation.
export async function findSessions(dataPath: string, year: number): Promise<SessionFile[]> {
  const files = new Map<string, SessionFile>();
  for (const pattern of ["sessions/*/*/*/*.jsonl{,.zst}", "archived_sessions/*.jsonl{,.zst}"]) {
    const glob = new Bun.Glob(pattern);
    for await (const name of glob.scan({ cwd: dataPath, onlyFiles: true })) {
      const file = basename(name).replace(/\.zst$/, "");
      const start = name.match(/^sessions[/\\](\d{4})[/\\]/) ?? file.match(/^rollout-(\d{4})-/);
      if (!start || Number(start[1]) > year) continue;

      // Codex can leave both copies during compression or archival. Prefer the
      // writable JSONL file, which can have more recent turns.
      const key = file.startsWith("rollout-") ? file : name.replace(/\.zst$/, "");
      if (!files.has(key) || !name.endsWith(".zst")) {
        files.set(key, { path: join(dataPath, name), year: Number(start[1]) });
      }
    }
  }
  // Timestamped rollout names put an original before its later forks, even
  // when Codex has moved one of them into the archive.
  return [...files.values()].sort((a, b) => basename(a.path).localeCompare(basename(b.path)));
}

export async function* readSession(path: string) {
  if (!path.endsWith(".zst")) {
    yield* readEntries(Bun.file(path).stream());
    return;
  }

  // Streaming through zstd bounds memory even for multi-GB rollouts. Check the
  // exit status: a truncated frame can produce many valid lines before failing.
  const zstd = Bun.which("zstd");
  if (!zstd) throw new Error("Install zstd to read compressed Codex sessions (.jsonl.zst).");
  const child = Bun.spawn([zstd, "-qdc", "--", path], {
    stdin: "ignore",
    stdout: "pipe",
    stderr: "ignore",
  });
  try {
    yield* readEntries(child.stdout);
    if ((await child.exited) !== 0) throw new Error("Could not decompress " + path);
  } finally {
    if (child.exitCode === null) child.kill();
    await child.exited;
  }
}

// Rollouts include large images and tool results. Discard those records before
// joining their chunks. Unknown layouts fall back to ordinary JSON parsing.
function irrelevant(header: Buffer): boolean {
  const start = header.toString("latin1", 0, 512);
  const type = /^\{"timestamp":"[^"]+"(?:,"ordinal":\d+)?,"type":"([^"]+)"/.exec(start)?.[1];
  if (!type) return false;
  if (type !== "event_msg") {
    return type !== "session_meta" && type !== "turn_context" && type !== "token_usage_record";
  }
  const kind = /"payload":\{"type":"([^"]+)"/.exec(start)?.[1];
  if (kind === "item_completed") {
    const item = /"item":\{"type":"([^"]+)"/.exec(start)?.[1];
    return !!item && item !== "UserMessage";
  }
  return !!kind && kind !== "token_count" && kind !== "user_message" && kind !== "task_started";
}

function parseRecord(bytes: Buffer) {
  try {
    return JSON.parse(bytes.toString("utf8"));
  } catch {
    // An active file can end in an incomplete line.
    return undefined;
  }
}

async function* readEntries(stream: ReadableStream<Uint8Array>) {
  let parts: Buffer[] = [];
  let skip = false;
  for await (const bytes of stream) {
    const chunk = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let offset = 0;
    while (offset < chunk.length) {
      const end = chunk.indexOf(10, offset);
      const part = chunk.subarray(offset, end < 0 ? chunk.length : end);
      if (!skip && !parts.length) skip = irrelevant(part);
      if (end < 0) {
        if (!skip) parts.push(part);
        break;
      }
      if (!skip) {
        const entry = parseRecord(parts.length ? Buffer.concat([...parts, part]) : part);
        if (entry) yield entry;
      }
      parts = [];
      skip = false;
      offset = end + 1;
    }
  }
  if (parts.length) {
    const entry = parseRecord(Buffer.concat(parts));
    if (entry) yield entry;
  }
}
