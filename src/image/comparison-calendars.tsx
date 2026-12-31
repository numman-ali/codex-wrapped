import type { Comparison, YearSummary } from "../comparison";
import { generateWeeksForYear, getIntensityLevel } from "../utils/dates";
import { colors } from "./design-tokens";

const empty = "#1C263A";
export const lavender = [empty, "#49406E", "#69559E", "#8A73C5", "#A58AE6", "#BCA8FF", "#E0D6FF"];
export const mint = [empty, "#174954", "#147078", "#1C9F99", "#3FC5B4", "#60EBD1", "#ABFFEA"];
const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const width = 1216;
const height = 157;
const row = { display: "flex", alignItems: "center", justifyContent: "space-between" } as const;

export function ComparisonCalendars({ report }: { report: Comparison }) {
  const { baseline, current, cutoff, baselineCutoff } = report;
  const peak = Math.max(0, ...baseline.dailyActivity.values(), ...current.dailyActivity.values());
  const before = generateWeeksForYear(baseline.year, new Date(baseline.year, 11, 31));
  const after = generateWeeksForYear(current.year, new Date(current.year, 11, 31));
  // A leap year starting on Saturday spans 54 calendar weeks.
  const step = (width + 3) / Math.max(53, before.length, after.length);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div style={{ ...row, fontSize: 36, fontWeight: 700 }}>
        Daily messages
        {peak > 0 && (
          <div style={{ ...row, gap: 12, fontWeight: 500, fontSize: 24, color: colors.text.secondary }}>
            0
            <svg width="164" height="32" viewBox="0 0 164 32">
              {[lavender, mint].map((palette, y) => palette.map((fill, x) =>
                <rect key={y * 7 + x} x={24 * x} y={y * 18} width="20" height="14" rx="3" fill={fill} />
              ))}
            </svg>
            {peak.toLocaleString("en-US")}
          </div>
        )}
      </div>
      <div style={{ ...row, width, alignSelf: "flex-end", color: colors.text.tertiary, fontSize: 23 }}>
        {months.map(name => <div key={name} style={{ width: width / 12 }}>{name}</div>)}
      </div>
      <Calendar stats={baseline} weeks={before} palette={lavender} end={baselineCutoff} step={step} peak={peak} />
      <Calendar stats={current} weeks={after} palette={mint} end={cutoff} step={step} peak={peak} />
    </div>
  );
}

interface CalendarProps {
  stats: YearSummary;
  weeks: string[][];
  palette: string[];
  end: string;
  step: number;
  peak: number;
}

function Calendar({ stats, weeks, palette, end, step, peak }: CalendarProps) {
  return (
    <div style={{ ...row, fontSize: 36, color: palette[5], fontWeight: 700 }}>
      {stats.year}
      <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`}>
        {weeks.map((week, x) => week.map((day, y) => {
          if (!day) return null;
          if (day > end) {
            return <circle key={day} cx={x * step + 10} cy={y * 23 + 10} r="3" fill={colors.surfaceBorder} />;
          }
          const level = getIntensityLevel(stats.dailyActivity.get(day) ?? 0, peak);
          return (
            <rect key={day} x={x * step} y={y * 23} width={step - 3} height="19" rx="4" fill={palette[level]} />
          );
        }))}
      </svg>
    </div>
  );
}
