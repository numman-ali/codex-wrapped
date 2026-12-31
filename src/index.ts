#!/usr/bin/env bun

import * as p from "@clack/prompts";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";

import { checkCodexDataExists } from "./collector";
import { calculateStats } from "./stats";
import { generateImage } from "./image/generator";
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
  --preview        Generate current year wrapped before Dec 20 (year-to-date preview)
  --output <path>  Save a new PNG without prompts, clipboard access or sharing (-o)
  --help, -h       Show this help message
  --version, -v    Show version number

EXAMPLES:
  codex-wrapped              # Generate latest available wrapped
  codex-wrapped --year 2025  # Generate 2025 wrapped
  codex-wrapped --preview    # Generate current year (so far)
  codex-wrapped --year 2026 --output ./wrapped-2026.png
`);
}

async function main() {
  // Parse command line arguments
  const { values } = parseArgs({
    args: process.argv.slice(2),
    options: {
      year: { type: "string", short: "y" },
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
  if (values.year) {
    requestedYear = parseInt(values.year, 10);
    if (!Number.isFinite(requestedYear)) {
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
    process.exit(0);
  }

  const spinner = p.spinner();
  spinner.start("Scanning your Codex history...");

  let stats;
  try {
    stats = await calculateStats(requestedYear, now.getTime());
  } catch (error) {
    spinner.stop("Failed to collect stats");
    p.cancel(`Error: ${error}`);
    process.exit(1);
  }

  if (stats.totalSessions === 0) {
    spinner.stop("No data found");
    p.cancel(`No Codex activity found for ${requestedYear}`);
    process.exit(0);
  }

  spinner.stop("Found your stats!");

  // Display summary
  const count = values.output !== undefined ? formatNumberFull : formatNumber;
  const summaryLines = [
    `Sessions:      ${count(stats.totalSessions)}`,
    `Messages:      ${count(stats.totalMessages)}`,
    `Total Tokens:  ${count(stats.totalTokens)}`,
    values.output !== undefined && `Input:         ${count(stats.totalInputTokens)}`,
    values.output !== undefined && `Output:        ${count(stats.totalOutputTokens)}`,
    stats.totalCachedInputTokens > 0 && `Cache Read:   ${count(stats.totalCachedInputTokens)}`,
    stats.totalReasoningTokens > 0 && `Reasoning:     ${count(stats.totalReasoningTokens)}`,
    `Projects:      ${count(stats.totalProjects)}`,
    `Streak:        ${stats.maxStreak} days`,
    stats.hasUsageCost && `Est. Cost:     ${formatCostFull(stats.totalCost)}`,
    stats.mostActiveDay && `Most Active:   ${stats.mostActiveDay.formattedDate}`,
  ].filter(Boolean);

  p.note(summaryLines.join("\n"), `Your ${requestedYear} in Codex`);

  // Generate image
  spinner.start("Generating your wrapped image...");

  let image: { fullSize: Buffer; displaySize: Buffer };
  try {
    image = await generateImage(stats);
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

  const filename = `codex-wrapped-${requestedYear}.png`;
  const { success, error } = await copyImageToClipboard(image.fullSize, filename);

  if (success) {
    p.log.success("Automatically copied image to clipboard!");
  } else {
    p.log.warn(`Clipboard unavailable: ${error}`);
    p.log.info("You can save the image to disk instead.");
  }

  const defaultPath = join(process.env.HOME || "~", filename);

  const shouldSave = await p.confirm({
    message: `Save image to ~/${filename}?`,
    initialValue: true,
  });

  if (p.isCancel(shouldSave)) {
    p.outro("Cancelled");
    process.exit(0);
  }

  if (shouldSave) {
    try {
      await Bun.write(defaultPath, image.fullSize);
      p.log.success(`Saved to ${defaultPath}`);
    } catch (error) {
      p.log.error(`Failed to save: ${error}`);
    }
  }

  const shouldShare = await p.confirm({
    message: "Share on X (Twitter)? Don't forget to attach your image!",
    initialValue: true,
  });

  if (!p.isCancel(shouldShare) && shouldShare) {
    const tweetUrl = generateTweetUrl(stats);
    const opened = await openUrl(tweetUrl);
    if (opened) {
      p.log.success("Opened X in your browser.");
    } else {
      p.log.warn("Couldn't open browser. Copy this URL:");
      p.log.info(tweetUrl);
    }
    p.log.info("Press CMD / CTRL + V to paste the image.");
  }

  p.outro("Share your wrapped!");
  process.exit(0);
}

function generateTweetUrl(stats: CodexStats): string {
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
  lines.push("");
  lines.push("(Paste Image Stats with CMD / CTRL + V)");

  const text = lines.join("\n");

  const url = new URL("https://x.com/intent/tweet");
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
