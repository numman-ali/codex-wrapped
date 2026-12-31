#!/usr/bin/env bun

import * as p from "@clack/prompts";
import { writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";

import { checkCodexDataExists } from "./collector";
import { calculateStats } from "./stats";
import { calculateComparison, comparisonSummary, tokenDates, type Comparison } from "./comparison";
import { generateComparisonImage, generateImage } from "./image/generator";
import { displayInTerminal, getTerminalName } from "./terminal/display";
import { copyImageToClipboard } from "./clipboard";
import { isWrappedAvailable } from "./utils/dates";
import { formatCostFull, formatNumber, formatNumberFull } from "./utils/format";
import type { CodexStats } from "./types";

const VERSION = "1.0.0";

function printHelp() {
  console.log(`
codex-wrapped v${VERSION}

Generate your Codex year in review stats card.

USAGE:
  codex-wrapped [OPTIONS]

OPTIONS:
  --year <YYYY>    Generate wrapped for a specific year (default: latest available year)
  --compare [YYYY] Compare with an earlier year (default: previous year)
  --preview        Generate current year wrapped before Dec 20 (year-to-date preview)
  --output <path>  Save a new PNG without prompts, clipboard access or sharing (-o)
  --help, -h       Show this help message
  --version, -v    Show version number

EXAMPLES:
  codex-wrapped              # Generate latest available wrapped
  codex-wrapped --year 2025  # Generate 2025 wrapped
  codex-wrapped --preview    # Generate current year (so far)
  codex-wrapped --year 2026 --output ./wrapped-2026.png
  codex-wrapped --year 2026 --compare 2025 -o ./comparison.png
  codex-wrapped --preview --compare  # Compare both years through today
`);
}

async function main() {
  // parseArgs has no optional string value, so expand a bare --compare.
  const args = process.argv.slice(2);
  const { values } = parseArgs({
    args: args.map((arg, i) => arg === "--compare" &&
      (args[i + 1] === undefined || args[i + 1].startsWith("-")) ? "--compare=previous" : arg),
    options: {
      year: { type: "string", short: "y" },
      compare: { type: "string" },
      preview: { type: "boolean" },
      output: { type: "string", short: "o" },
      help: { type: "boolean", short: "h" },
      version: { type: "boolean", short: "v" },
    },
    strict: true,
    allowPositionals: false,
  });

  if (values.help) {
    printHelp();
    process.exit(0);
  }

  if (values.version) {
    console.log(`codex-wrapped v${VERSION}`);
    process.exit(0);
  }

  p.intro("codex wrapped");

  const now = new Date();
  const currentYear = now.getFullYear();
  const wantsPreview = Boolean(values.preview);

  let requestedYear: number;
  if (values.year !== undefined) {
    requestedYear = Number(values.year);
    if (!/^[1-9]\d{3}$/.test(values.year)) {
      p.cancel("Invalid --year. Use a 4-digit year like 2025.");
      process.exit(1);
    }
  } else if (wantsPreview) {
    requestedYear = currentYear;
  } else {
    const currentYearAvailability = isWrappedAvailable(currentYear);
    requestedYear = currentYearAvailability.available ? currentYear : currentYear - 1;
    if (!currentYearAvailability.available) {
      p.log.info(`Codex Wrapped ${currentYear} unlocks on Dec 20 — generating ${requestedYear} instead. Use --preview for YTD.`);
    }
  }

  let baselineYear: number | undefined;
  if (values.compare !== undefined) {
    const previous = values.compare === "previous" ? String(requestedYear - 1) : values.compare;
    if (!/^[1-9]\d{3}$/.test(previous) || Number(previous) >= requestedYear) {
      p.cancel(`Use --compare with a four-digit year earlier than ${requestedYear}.`);
      process.exit(1);
    }
    baselineYear = Number(previous);
  }

  const availability = isWrappedAvailable(requestedYear);
  const shouldBypassAvailability = wantsPreview && requestedYear === currentYear;
  if (!availability.available && !shouldBypassAvailability) {
    if (Array.isArray(availability.message)) {
      availability.message.forEach((line) => p.log.warn(line));
    } else {
      p.log.warn(availability.message || "Wrapped not available yet.");
    }
    p.cancel();
    process.exit(0);
  }

  if (values.output !== undefined && await Bun.file(values.output).exists()) {
    p.cancel(`File already exists: ${values.output}. Choose a new output path.`);
    process.exit(1);
  }

  const dataExists = await checkCodexDataExists();
  if (!dataExists) {
    p.cancel("Codex data not found in ~/.codex\n\nMake sure you have used Codex at least once.");
    process.exit(baselineYear === undefined ? 0 : 1);
  }

  const spinner = p.spinner();
  spinner.start("Scanning your Codex history...");

  let stats: CodexStats | Comparison;
  try {
    stats = baselineYear === undefined
      ? await calculateStats(requestedYear, now.getTime())
      : await calculateComparison(requestedYear, baselineYear, now, wantsPreview);
  } catch (error) {
    spinner.stop("Failed to collect stats");
    p.cancel(`Error: ${error}`);
    process.exit(1);
  }

  const missing = ("baseline" in stats ? [stats.baseline, stats.current] : [stats])
    .filter(s => !s.totalSessions);
  if (missing.length) {
    spinner.stop("No data found");
    p.cancel(`No Codex activity found for ${missing.map(s => s.year).join(" or ")}`);
    process.exit("baseline" in stats ? 1 : 0);
  }

  spinner.stop("Found your stats!");

  // Display summary
  if ("baseline" in stats) {
    p.note(comparisonSummary(stats), stats.yearToDate ? "Codex year to date" : "Codex comparison");
  } else {
    showAnnualStats(stats, values.output !== undefined);
  }

  // Generate image
  spinner.start("Generating your wrapped image...");

  let image: { fullSize: Buffer; displaySize: Buffer };
  try {
    image = "baseline" in stats ? await generateComparisonImage(stats) : await generateImage(stats);
  } catch (error) {
    spinner.stop("Failed to generate image");
    p.cancel(`Error generating image: ${error}`);
    process.exit(1);
  }

  spinner.stop("Image generated!");

  if (values.output !== undefined) {
    try {
      await writeFile(values.output, image.fullSize, { flag: "wx", mode: 0o600 });
    } catch (error) {
      p.cancel(`Could not write ${values.output}: ${error}`);
      process.exit(1);
    }
    p.outro(`Saved to ${values.output} (snapshot ${now.toISOString()})`);
    return;
  }

  const displayed = await displayInTerminal(image.displaySize);
  if (!displayed) {
    p.log.info(`Terminal (${getTerminalName()}) doesn't support inline images`);
  }

  await saveAndShare(stats, image.fullSize);
}

function showAnnualStats(stats: CodexStats, full: boolean) {
  const count = full ? formatNumberFull : formatNumber;
  const summaryLines = [
    `Sessions:      ${count(stats.totalSessions)}`,
    `Messages:      ${count(stats.totalMessages)}`,
    `Total Tokens:  ${count(stats.totalTokens)}`,
    full && `Input:         ${count(stats.totalInputTokens)}`,
    full && `Output:        ${count(stats.totalOutputTokens)}`,
    stats.totalCachedInputTokens > 0 && `Cache Read:   ${count(stats.totalCachedInputTokens)}`,
    stats.totalReasoningTokens > 0 && `Reasoning:     ${count(stats.totalReasoningTokens)}`,
    `Projects:      ${count(stats.totalProjects)}`,
    `Streak:        ${stats.maxStreak} days`,
    stats.hasUsageCost && `Est. Cost:     ${formatCostFull(stats.totalCost)}`,
    stats.mostActiveDay && `Most Active:   ${stats.mostActiveDay.formattedDate}`,
  ].filter(Boolean);

  p.note(summaryLines.join("\n"), `Your ${stats.year} in Codex`);
}

async function saveAndShare(stats: CodexStats | Comparison, png: Buffer) {
  const filename = "baseline" in stats
    ? `codex-wrapped-${stats.baseline.year}-vs-${stats.current.year}${stats.yearToDate ? "-ytd" : ""}.png`
    : `codex-wrapped-${stats.year}.png`;
  const { success, error } = await copyImageToClipboard(png, filename);

  if (success) {
    p.log.success("Automatically copied image to clipboard!");
  } else {
    p.log.warn(`Clipboard unavailable: ${error}`);
    p.log.info("You can save the image to disk instead.");
  }

  const defaultPath = join(homedir(), filename);
  // Read a single line. Some Bun terminals close stdin after the first raw key.
  p.note([
    `S  Save PNG to ~/${filename}`,
    "B  Save PNG and open an X draft",
    "X  Open an X draft",
    "Q  Finish",
  ].join("\n"), "Your card");
  let action: string | null;
  do {
    action = prompt("Choose S, B, X or Q", "S")?.trim().toLowerCase() ?? null;
  } while (action !== null && !["", "s", "b", "x", "q"].includes(action));

  let saved = false;
  if (action === "" || action === "s" || action === "b") {
    try {
      await writeFile(defaultPath, png, { flag: "wx", mode: 0o600 });
      saved = true;
      p.log.success(`Saved to ${defaultPath}`);
    } catch (error) {
      p.log.error(`Failed to save: ${error}`);
      p.log.info("Use --output with a new filename to save another copy.");
    }
  }

  if (action === "x" || action === "b") {
    const tweetUrl = generateTweetUrl(stats);
    const opened = await openUrl(tweetUrl);
    if (opened) {
      p.log.success("Opened X in your browser.");
    } else {
      p.log.warn("Couldn't open browser. Copy this URL:");
      p.log.info(tweetUrl);
    }
    if (success) p.log.info("Paste the card with Cmd+V or Ctrl+V, then review the post.");
    else if (saved) p.log.info("Attach the saved PNG, then review the post.");
  }

  p.outro("Done");
  process.exit(0);
}

function generateTweetUrl(stats: CodexStats | Comparison): string {
  const url = new URL("https://x.com/intent/tweet");
  if ("baseline" in stats) {
    const lines = [stats.yearToDate ? "Codex Wrapped · Year to date" : "Codex Wrapped"];
    for (const year of [stats.baseline, stats.current]) {
      lines.push(`${year.year} (${tokenDates(year)}): ${formatNumberFull(year.totalTokens)} tokens, ${formatNumberFull(year.totalMessages)} messages`);
    }
    url.searchParams.set("text", lines.join("\n"));
    return url.toString();
  }
  const lines: string[] = [];
  lines.push(`Codex Wrapped ${stats.year}`);
  lines.push("");
  lines.push(`Total Tokens: ${formatNumberFull(stats.totalTokens)}`);
  lines.push(`Total Messages: ${formatNumberFull(stats.totalMessages)}`);
  lines.push(`Total Sessions: ${formatNumberFull(stats.totalSessions)}`);
  lines.push("");
  lines.push(`Longest Streak: ${stats.maxStreak} days`);
  lines.push(`Top model: ${stats.topModels[0]?.name ?? "N/A"}`);
  lines.push(
    `Total Estimated Cost: ${stats.hasUsageCost ? formatCostFull(stats.totalCost) : "N/A"}`
  );
  lines.push("");
  lines.push("Get yours: npx codex-wrapped");
  lines.push("");
  lines.push("Credit: @nummanali @moddi3io");

  const text = lines.join("\n");

  url.searchParams.set("text", text);
  return url.toString();
}

async function openUrl(url: string): Promise<boolean> {
  const platform = process.platform;
  let command: string;

  if (platform === "darwin") {
    command = "open";
  } else if (platform === "win32") {
    command = "start";
  } else {
    command = "xdg-open";
  }

  try {
    const proc = Bun.spawn([command, url], {
      stdout: "ignore",
      stderr: "ignore",
    });
    await proc.exited;
    return proc.exitCode === 0;
  } catch {
    return false;
  }
}

main().catch((error) => {
  console.error("Unexpected error:", error);
  process.exit(1);
});
