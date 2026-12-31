import { scanYear } from "./stats";
import { formatDateKey } from "./utils/dates";
import { formatNumberFull } from "./utils/format";

export type YearSummary = Awaited<ReturnType<typeof scanYear>>;

export interface Comparison {
  baseline: YearSummary;
  current: YearSummary;
  yearToDate: boolean;
  cutoff: string;
  baselineCutoff: string;
}

// For year-to-date reports use the same local calendar date and time.
// February 29 maps to February 28 in a non-leap year.
function dateInYear(date: Date, year: number) {
  const endOfMonth = new Date(year, date.getMonth() + 1, 0).getDate();
  const copy = new Date(date);
  copy.setFullYear(year, date.getMonth(), Math.min(date.getDate(), endOfMonth));
  return copy;
}

export async function calculateComparison(
  year: number, previous: number, now: Date, preview: boolean, dataPath?: string,
): Promise<Comparison> {
  const yearToDate = preview && now.getFullYear() === year;
  const until = yearToDate ? dateInYear(now, previous) : now;
  // Scan sequentially to bound the memory used by deduplication and zstd.
  const baseline = await scanYear(previous, until.getTime(), dataPath);
  const current = await scanYear(year, now.getTime(), dataPath);
  return {
    baseline, current, yearToDate,
    cutoff: formatDateKey(now.getFullYear() === year ? now : new Date(year, 11, 31)),
    baselineCutoff: formatDateKey(yearToDate ? until : new Date(previous, 11, 31)),
  };
}

const multiplier = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });
export function formatRatio(before: number, after: number) {
  if (!before) return "–";
  const ratio = after / before;
  if (ratio > 0 && ratio < 0.1) return "<0.1×";
  if (before !== after && multiplier.format(ratio) === "1") {
    return ratio < 1 ? "<1×" : ">1×";
  }
  if (ratio >= 1000) return compactNumber.format(ratio) + "×";
  return multiplier.format(ratio) + "×";
}

export const compactNumber = new Intl.NumberFormat("en-US", {
  notation: "compact", maximumFractionDigits: 2,
});

export function comparisonRows({ baseline, current }: Comparison) {
  return [
    { label: "Tokens excl. cached input", value: (s: YearSummary) => s.totalTokens - s.totalCachedInputTokens, tokens: true },
    { label: "Output tokens", value: (s: YearSummary) => s.totalOutputTokens, tokens: true },
    { label: "Messages", value: (s: YearSummary) => s.totalMessages },
    { label: "Sessions", value: (s: YearSummary) => s.totalSessions },
    { label: "Projects", value: (s: YearSummary) => s.totalProjects },
    { label: "Active days", value: (s: YearSummary) => s.dailyActivity.size },
    { label: "Longest streak (days)", value: (s: YearSummary) => s.maxStreak },
  ].map(({ label, value, tokens }) => ({
    label, before: value(baseline), after: value(current), tokens,
  }));
}

const monthDay = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });
export const shortDate = (key: string) => monthDay.format(new Date(key + "T12:00:00"));

export function tokenDates({ firstTokenDate, lastTokenDate }: YearSummary) {
  if (!firstTokenDate || !lastTokenDate) return "No token records";
  if (firstTokenDate === lastTokenDate) return shortDate(firstTokenDate);
  return shortDate(firstTokenDate) + " – " + shortDate(lastTokenDate);
}

export function comparisonSummary(report: Comparison) {
  const { baseline, current } = report;
  const row = (label: string, a: string, b: string, ratio = "") =>
    [label.padEnd(25), a.padStart(16), b.padStart(16), ratio.padStart(8)].join(" ");
  const counts = (label: string, a: number, b: number) =>
    row(label, formatNumberFull(a), formatNumberFull(b), formatRatio(a, b));
  return [
    row("", String(baseline.year), String(current.year), "Ratio"),
    row("Token records", tokenDates(baseline), tokenDates(current)),
    counts("Total tokens", baseline.totalTokens, current.totalTokens),
    ...comparisonRows(report).map(r => counts(r.label, r.before, r.after)),
  ].join("\n");
}
