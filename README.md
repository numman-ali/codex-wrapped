<div align="center">

# codex-wrapped

**Your year in code, beautifully visualized.**

<p>
  <strong>Credit:</strong> Built on top of
  <a href="https://github.com/moddi3/opencode-wrapped">opencode-wrapped</a>
  by moddi3 (<a href="https://x.com/moddi3io">@moddi3io</a>).
</p>
<p>
  Found this useful? Follow <a href="https://x.com/nummanali">@nummanali</a> for more AI tooling!
</p>

Generate a personalized "Spotify Wrapped"-style summary of your [Codex](https://openai.com/codex) usage.

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Bun](https://img.shields.io/badge/Bun-%23000000.svg?logo=bun&logoColor=white)](https://bun.sh)

<img src="./assets/images/demo-wrapped.png" alt="Codex Wrapped Example" width="600" />

</div>

---

## Installation

### Quick Start

Run directly without installing:

```bash
npx codex-wrapped # or bunx, or yarn/pnpm dlx
```

### Global Install

```bash
npm install -g codex-wrapped # or bun/yarn/pnpm
```

Then run anywhere:

```bash
codex-wrapped
```

## Run from source

Install [Bun](https://bun.sh/) and [Zstandard](https://facebook.github.io/zstd/) (`brew install zstd` on macOS).
Only compressed sessions require the `zstd` executable on your PATH.

```bash
bun install --frozen-lockfile
bun start --year 2026 --output ./wrapped-2026.png
```

With `--output`, the command writes a new PNG and leaves the clipboard alone. It refuses to overwrite an existing file.
Use `--preview` for a year-to-date card before December 20.

### Compare two years

Use `--compare` to put two years on one PNG. Omit the year after `--compare` to use the previous year.

<img src="./assets/images/demo-comparison.png" alt="Example comparison with two message calendars, token totals and usage ratios based on sample data" width="600" />

```bash
bun start --year 2026 --compare 2025 --output ./2025-vs-2026.png
bun start --preview --compare --output ./year-to-date.png
```

The first command compares all recorded activity in each year. The dates beneath the totals show the first and last token records. Older sessions without token records still count as sessions. The second command compares the current year with the previous year through the same local date and time. February 29 maps to February 28 in a shorter year.

Both calendars use the same scale for daily user messages. Each ratio divides the later count by the earlier count. A dash means the earlier count was zero. Total tokens include cached input. The first table row subtracts that input. The comparison runs locally without looking up model prices.

## Usage Options

| Option          | Description                          |
| --------------- | ------------------------------------ |
| `--year, -y`    | Generate wrapped for a specific year |
| `--compare [YYYY]` | Compare with an earlier year, defaulting to the previous year |
| `--preview`     | Generate current year wrapped before Dec 20 (year-to-date preview) |
| `--output, -o <path>` | Save a new PNG without interactive prompts or sharing |
| `--help, -h`    | Show help message                    |
| `--version, -v` | Show version number                  |

## Features

- Sessions, messages, tokens, projects, and streaks
- GitHub-style activity heatmap
- Top models and providers breakdown
- Usage cost (when available)
- Shareable PNG image
- Inline image display (Ghostty, Kitty, iTerm2, WezTerm, Konsole)
- Auto-copy to clipboard

## Terminal Support

The wrapped image displays natively in terminals that support inline images:

| Terminal                                   | Protocol       | Status                      |
| ------------------------------------------ | -------------- | --------------------------- |
| [Ghostty](https://ghostty.org)             | Kitty Graphics | Full support                |
| [Kitty](https://sw.kovidgoyal.net/kitty/)  | Kitty Graphics | Full support                |
| [WezTerm](https://wezfurlong.org/wezterm/) | Kitty + iTerm2 | Full support                |
| [iTerm2](https://iterm2.com)               | iTerm2 Inline  | Full support                |
| [Konsole](https://konsole.kde.org)         | Kitty Graphics | Full support                |
| Other terminals                            | —              | Image saved to file only    |

## Output

Run `bun start --compare` to see the summary in your terminal. Wrapped copies the PNG to the clipboard when supported and asks whether to save it to your home directory. If you choose to open an X draft, Wrapped fills in the text. Paste the card or attach the saved PNG, then review the post in X.

To save a PNG without touching the clipboard or opening X, pass `--output` with a new filename.

## Data Source

Codex Wrapped streams plain `.jsonl` files and Zstandard-compressed `.jsonl.zst` files from
`~/.codex/sessions/` and `~/.codex/archived_sessions/`. It leaves the originals in place.
If both copies exist, the plain file takes precedence. A damaged compressed file stops the run.

Messages and tokens count toward the year of the event in local time. That includes work in older threads
you resumed this year. A session counts once if it started in the year or recorded activity during it.
The reader uses per-response usage when available. It skips repeated status updates and identifies
replayed turns by their IDs and usage counters.

Input includes cached input. Output includes reasoning. The total already includes both.
The activity calendar counts user messages. The first-use date also checks `~/.codex/history.jsonl`.

The CLI reads Codex sessions locally.
The single-year card fetches the public model directory and pricing data for display names
and cost estimates. It leaves the estimate off the card when a model has no matching price.

## Building

### Development

```bash
# Run in development mode with hot reload
bun run dev

# Test both cards and the session reader (requires zstd)
bun test
```

### Production Build

```bash
# Build for all platforms
bun run build
```

### Releasing

Releases are automated via [semantic-release](https://semantic-release.gitbook.io). Merging PRs with [conventional commits](https://www.conventionalcommits.org) to `main` triggers a release.

## Tech Stack

- **Runtime**: [Bun](https://bun.sh)
- **Image Generation**: [Satori](https://github.com/vercel/satori) + [Resvg](https://github.com/nicolo-ribaudo/resvg-js)
- **CLI UI**: [@clack/prompts](https://github.com/natemoo-re/clack)
- **Font**: IBM Plex Mono

## Contributing

Contributions are welcome! Please feel free to submit a Pull Request.

## License

MIT License - see [LICENSE](LICENSE) for details.

---

<div align="center">

Built for the Codex community

Credit: <a href="https://github.com/ryoppippi/ccusage">ccusage</a>

</div>
