import { compactNumber, comparisonRows, formatRatio, shortDate, tokenDates, type Comparison, type YearSummary } from "../comparison";
import { formatNumberFull } from "../utils/format";
import { colors, typography } from "./design-tokens";
import { CODEX_LOGO_DATA_URL } from "./logo";
import { ComparisonCalendars, lavender as previousColors, mint as currentColors } from "./comparison-calendars";

export const comparisonCanvas = { width: 1500, height: 1500 };
const rule = "2px solid " + colors.surfaceBorder;
const lavender = previousColors[5];
const mint = currentColors[5];
const flex = { display: "flex", alignItems: "center", justifyContent: "space-between" } as const;

export function ComparisonTemplate({ report }: { report: Comparison }) {
  const { baseline, current, cutoff, yearToDate } = report;
  return (
    <div style={{
      ...comparisonCanvas, ...flex, flexDirection: "column", alignItems: "stretch",
      padding: "52px 72px 54px", backgroundColor: colors.background,
      color: colors.text.primary, fontFamily: typography.fontFamily.mono,
    }}>
      <div style={{ ...flex, paddingBottom: 32, borderBottom: rule }}>
        <div style={{ ...flex, gap: 20, fontSize: 50, fontWeight: 700, letterSpacing: -2 }}>
          <img width={64} height={64} src={CODEX_LOGO_DATA_URL} />
          Codex Wrapped
        </div>
        <div style={{ ...flex, gap: 22, fontSize: 34, fontWeight: 500 }}>
          {yearToDate && <span style={{ fontSize: 26, color: colors.text.secondary }}>{`Through ${shortDate(cutoff)}`}</span>}
          <span style={{ color: lavender }}>{baseline.year}</span>
          <svg width="86" height="32" viewBox="0 0 86 32">
            {[lavender, "#A7B9F4", "#86D2E1", mint].map((fill, i) =>
              <path key={fill} d={`M${i * 20} 32l14 -32h12l-14 32z`} fill={fill} />
            )}
          </svg>
          <span style={{ color: mint }}>{current.year}</span>
        </div>
      </div>
      <div style={flex}>
        <TokenTotal stats={baseline} color={lavender} />
        <div style={{ ...flex, flex: 1, gap: 16, padding: "0 16px", fontWeight: 700, fontSize: 54 }}>
          <div style={{ flex: 1, height: 3, backgroundColor: lavender }} />
          {baseline.totalTokens > 0 && current.totalTokens > 0 && formatRatio(baseline.totalTokens, current.totalTokens)}
          <div style={{ ...flex, flex: 1 }}>
            <div style={{ flex: 1, height: 3, backgroundColor: mint }} />
            <svg width="16" height="26" viewBox="0 0 16 26">
              <path d="M0 0L16 13L0 26Z" fill={mint} />
            </svg>
          </div>
        </div>
        <TokenTotal stats={current} color={mint} right />
      </div>
      <ComparisonCalendars report={report} />
      <Metrics report={report} />
    </div>
  );
}

function TokenTotal({ stats, color, right }: { stats: YearSummary; color: string; right?: boolean }) {
  const number = compactNumber.format(stats.totalTokens);
  return (
    <div style={{
      display: "flex", flexDirection: "column", alignItems: right ? "flex-end" : "flex-start",
      width: 480, fontSize: 32, fontWeight: 500,
    }}>
      <div>{`Total tokens in ${stats.year}`}</div>
      <div style={{ fontSize: Math.min(116, 800 / number.length), fontWeight: 700, letterSpacing: -6, color }}>
        {number}
      </div>
      <div style={{ color: colors.text.secondary, fontSize: 28 }}>{tokenDates(stats)}</div>
    </div>
  );
}

function Metrics({ report }: { report: Comparison }) {
  const cell = { width: 285, textAlign: "right", justifyContent: "flex-end", display: "flex" } as const;
  const last = { ...cell, width: 225 };
  return (
    <div style={{ display: "flex", flexDirection: "column", fontSize: 34 }}>
      <div style={{ ...flex, fontWeight: 700, paddingBottom: 16, fontSize: 32 }}>
        <div style={{ flex: 1 }}>Usage</div>
        <div style={{ ...cell, color: lavender }}>{report.baseline.year}</div>
        <div style={{ ...cell, color: mint }}>{report.current.year}</div>
        <div style={last}>Ratio</div>
      </div>
      {comparisonRows(report).map(({ label, before, after, tokens }) => {
        const format = tokens ? compactNumber.format : formatNumberFull;
        return (
          <div key={label} style={{ ...flex, borderTop: rule, height: 68, fontWeight: 500 }}>
            <div style={{ flex: 1, color: colors.text.secondary }}>{label}</div>
            <div style={{ ...cell, color: lavender }}>{format(before)}</div>
            <div style={{ ...cell, color: mint }}>{format(after)}</div>
            <div style={{ ...last, fontWeight: 700 }}>{formatRatio(before, after)}</div>
          </div>
        );
      })}
    </div>
  );
}
