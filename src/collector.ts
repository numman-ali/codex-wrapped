// Data collector - reads Codex CLI storage and returns raw data

import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import os from "node:os";
import { findSessions, readSession } from "./session-files";
import { formatDateKey } from "./utils/dates";

const CODEX_DATA_PATH = join(os.homedir(), ".codex");
const CODEX_HISTORY_PATH = join(CODEX_DATA_PATH, "history.jsonl");

export interface CodexUsageEvent {
  timestamp: string;
  model: string;
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  reasoningOutputTokens: number;
  totalTokens: number;
}

export interface CodexUsageData {
  events: CodexUsageEvent[];
  dailyActivity: Map<string, number>;
  totalMessages: number;
  totalSessions: number;
  projects: Set<string>;
  earliestSessionDate: Date | null;
}

export async function checkCodexDataExists(): Promise<boolean> {
  for (const dir of ["sessions", "archived_sessions"]) {
    if (await stat(join(CODEX_DATA_PATH, dir)).then((s) => s.isDirectory(), () => false)) return true;
  }
  return false;
}

export async function listCodexSessionFiles(year: number, dataPath = CODEX_DATA_PATH): Promise<string[]> {
  const files = await findSessions(dataPath, year);
  return files.filter((file) => file.year === year).map((file) => file.path);
}

export async function getCodexFirstPromptTimestamp(): Promise<number | null> {
  try {
    const raw = await readFile(CODEX_HISTORY_PATH, "utf8");
    let minTs: number | null = null;
    for (const line of raw.split("\n")) {
      if (!line.trim()) continue;
      try {
        const entry = JSON.parse(line) as { ts?: number };
        if (!entry.ts) continue;
        if (minTs === null || entry.ts < minTs) {
          minTs = entry.ts;
        }
      } catch {
        // Skip malformed lines
      }
    }
    return minTs;
  } catch {
    return null;
  }
}

export async function collectCodexUsageData(year: number, dataPath = CODEX_DATA_PATH): Promise<CodexUsageData> {
  const events: CodexUsageEvent[] = [];
  const summary = await scanCodexUsage(year, (event) => events.push(event), dataPath);
  events.sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
  return { ...summary, events };
}

// Keep only a fixed-size fingerprint per event, never prompts or response IDs.
class SeenEvents {
  private fingerprints = new Set<bigint>();

  repeated(key: string): boolean {
    const fingerprint = Bun.hash.xxHash64(key);
    if (this.fingerprints.has(fingerprint)) return true;
    this.fingerprints.add(fingerprint);
    return false;
  }
}

// The CLI only needs totals. Stream events to it instead of retaining millions
// of objects and sorting the entire year's history.
export async function scanCodexUsage(
  year: number,
  onUsage: (event: CodexUsageEvent, timestampMs: number) => void,
  dataPath = CODEX_DATA_PATH,
  until = Date.now(),
): Promise<Omit<CodexUsageData, "events">> {
  const files = await findSessions(dataPath, year);
  const start = new Date(year, 0, 1).getTime();
  const end = Math.min(until, new Date(year + 1, 0, 1).getTime());
  const dailyActivity = new Map<string, number>();
  const projects = new Set<string>();
  const seen = new SeenEvents();
  let totalMessages = 0;
  let totalSessions = 0;
  let earliestSessionDate: Date | null = null;

  for (const file of files) {
    const usage = new SessionUsage(seen);
    const messages = new Map<string, number>();
    const legacyMessages = new Map<string, number>();
    // A filename alone cannot place a session before a year-to-date cutoff.
    let inYear = false;
    let sessionDate: Date | undefined;
    let cwd: string | undefined;

    for await (const entry of readSession(file.path)) {
      const { type, payload, timestamp } = entry;
      // Older rollouts start with an untyped session header. These sessions
      // still count even when the client did not record token usage.
      if (type === "session_meta" || (!type && entry.id && timestamp)) {
        sessionDate = new Date(payload?.timestamp ?? timestamp);
        if (Number.isFinite(sessionDate.getTime())) {
          inYear = sessionDate.getTime() >= start && sessionDate.getTime() < end;
        }
        cwd = payload?.cwd;
        continue;
      }
      if (type === "turn_context") {
        usage.model = extractModel(payload) ?? usage.model;
        continue;
      }

      // Advance the counters even outside the reporting period so a resumed
      // thread's first cumulative snapshot excludes earlier usage.
      const event = usage.read(type, payload, timestamp);
      const completed = payload?.type === "item_completed" && payload.item?.type === "UserMessage";
      const message = type === "event_msg" && (completed || payload?.type === "user_message");
      if (!event && !message) continue;
      if (completed && payload.turn_id && payload.item.id) {
        // Forks can replay an older message with a new timestamp. Early Codex
        // builds reused short IDs, even for messages with different content.
        const key = JSON.stringify([payload.turn_id, payload.item.id, payload.item.content]);
        if (seen.repeated(key)) continue;
      }
      const time = Date.parse(timestamp);
      if (!(time >= start && time < end)) continue;
      inYear = true;
      if (event) onUsage(event, time);
      if (message) {
        const day = formatDateKey(new Date(time));
        const counts = completed ? messages : legacyMessages;
        counts.set(day, (counts.get(day) ?? 0) + 1);
      }
    }

    if (!inYear) continue;
    totalSessions++;
    if (cwd) projects.add(cwd);
    if (sessionDate && Number.isFinite(sessionDate.getTime()) &&
        (!earliestSessionDate || sessionDate < earliestSessionDate)) {
      earliestSessionDate = sessionDate;
    }
    // Some releases emit both representations of the same user message.
    for (const [day, count] of legacyMessages) {
      if (!messages.has(day)) messages.set(day, count);
    }
    for (const [day, count] of messages) {
      totalMessages += count;
      dailyActivity.set(day, (dailyActivity.get(day) ?? 0) + count);
    }
  }

  return { dailyActivity, totalMessages, totalSessions, projects, earliestSessionDate };
}

class SessionUsage {
  model = LEGACY_FALLBACK_MODEL;
  private previous: RawUsage | null = null;
  private hasRecords = false;
  private turnId?: string;

  constructor(private readonly seen: SeenEvents) {}

  read(type: string, payload: any, timestamp: string): CodexUsageEvent | null {
    if (type === "event_msg" && payload?.type === "task_started") {
      this.turnId = payload.turn_id;
      this.hasRecords = false;
      return null;
    }

    let raw: RawUsage | null;
    let key: string | undefined;
    if (type === "token_usage_record") {
      raw = normalizeRawUsage(payload?.usage);
      if (!raw) return null;
      this.hasRecords = true;
      if (payload.response_id) key = "response:" + payload.response_id;
    } else {
      if (type !== "event_msg" || payload?.type !== "token_count") return null;
      const totals = normalizeRawUsage(payload.info?.total_token_usage);
      const previous = this.previous;
      if (totals) this.previous = totals;
      // Newer turns report each response directly. Status updates can mirror
      // that response multiple times, including on rate-limit changes.
      if (this.hasRecords || sameTotals(totals, previous)) return null;
      raw = normalizeRawUsage(payload.info?.last_token_usage);
      if (!raw && totals) raw = subtractRawUsage(totals, previous);
      if (this.turnId && totals && raw) {
        // A fork can copy the parent turn and rewrite the timestamps. Keep
        // equal-sized requests when the turn or running token count differs.
        key = ["legacy", this.turnId, totals.total_tokens, raw.input_tokens,
          raw.output_tokens, raw.cached_input_tokens, raw.reasoning_output_tokens].join(":");
      }
    }
    if (!raw || (!raw.input_tokens && !raw.output_tokens && !raw.reasoning_output_tokens)) return null;
    if (key && this.seen.repeated(key)) return null;
    this.model = extractModel(payload) ?? this.model;
    return { timestamp, model: this.model, ...convertToDelta(raw) };
  }
}

type RawUsage = {
  input_tokens: number;
  cached_input_tokens: number;
  output_tokens: number;
  reasoning_output_tokens: number;
  total_tokens: number;
};

const LEGACY_FALLBACK_MODEL = "gpt-5";

function ensureNumber(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function normalizeRawUsage(value: unknown): RawUsage | null {
  if (value == null || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const input = ensureNumber(record.input_tokens);
  const cached = ensureNumber(record.cached_input_tokens ?? record.cache_read_input_tokens);
  const output = ensureNumber(record.output_tokens);
  const reasoning = ensureNumber(record.reasoning_output_tokens);
  const total = ensureNumber(record.total_tokens);

  return {
    input_tokens: input,
    cached_input_tokens: cached,
    output_tokens: output,
    reasoning_output_tokens: reasoning,
    total_tokens: total > 0 ? total : input + output,
  };
}

function sameTotals(a: RawUsage | null, b: RawUsage | null): boolean {
  return !!a && !!b && a.total_tokens === b.total_tokens &&
    a.input_tokens === b.input_tokens && a.output_tokens === b.output_tokens &&
    a.cached_input_tokens === b.cached_input_tokens && a.reasoning_output_tokens === b.reasoning_output_tokens;
}

function subtractRawUsage(current: RawUsage, previous: RawUsage | null): RawUsage {
  return {
    input_tokens: Math.max(current.input_tokens - (previous?.input_tokens ?? 0), 0),
    cached_input_tokens: Math.max(current.cached_input_tokens - (previous?.cached_input_tokens ?? 0), 0),
    output_tokens: Math.max(current.output_tokens - (previous?.output_tokens ?? 0), 0),
    reasoning_output_tokens: Math.max(current.reasoning_output_tokens - (previous?.reasoning_output_tokens ?? 0), 0),
    total_tokens: Math.max(current.total_tokens - (previous?.total_tokens ?? 0), 0),
  };
}

function convertToDelta(raw: RawUsage): Omit<CodexUsageEvent, "timestamp" | "model"> {
  const total = raw.total_tokens > 0 ? raw.total_tokens : raw.input_tokens + raw.output_tokens;
  const cached = Math.min(raw.cached_input_tokens, raw.input_tokens);
  return {
    inputTokens: raw.input_tokens,
    cachedInputTokens: cached,
    outputTokens: raw.output_tokens,
    reasoningOutputTokens: raw.reasoning_output_tokens,
    totalTokens: total,
  };
}

function extractModel(value: unknown): string | undefined {
  if (value == null || typeof value !== "object") return undefined;
  const payload = value as Record<string, unknown>;

  const info = payload.info;
  if (info && typeof info === "object") {
    const infoRecord = info as Record<string, unknown>;
    const direct = [infoRecord.model, infoRecord.model_name];
    for (const candidate of direct) {
      const model = asNonEmptyString(candidate);
      if (model) return model;
    }
    if (infoRecord.metadata && typeof infoRecord.metadata === "object") {
      const model = asNonEmptyString((infoRecord.metadata as Record<string, unknown>).model);
      if (model) return model;
    }
  }

  const fallbackModel = asNonEmptyString(payload.model);
  if (fallbackModel) return fallbackModel;

  if (payload.metadata && typeof payload.metadata === "object") {
    const model = asNonEmptyString((payload.metadata as Record<string, unknown>).model);
    if (model) return model;
  }

  return undefined;
}

function asNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
}
