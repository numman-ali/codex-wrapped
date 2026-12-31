import { expect, test } from "bun:test";
import { generateWeeksForYear } from "../src/utils/dates";
import { components, layout } from "../src/image/design-tokens";

test("the first and last partial weeks keep their real weekdays", () => {
  const weeks = generateWeeksForYear(2025);
  expect(weeks.length).toBe(53);
  expect(weeks[0][3]).toBe("2025-01-01");
  expect(weeks.at(-1)?.[3]).toBe("2025-12-31");
  expect(weeks.flat().filter(Boolean)).toHaveLength(365);
});

test("even a 54-week calendar fits on one row", () => {
  const weeks = generateWeeksForYear(2000);
  expect(weeks.length).toBe(54);
  expect(weeks.flat().filter(Boolean)).toHaveLength(366);
  const { gap, size } = components.heatmapCell;
  const width = weeks.length * size + (weeks.length - 1) * gap;
  expect(width).toBeLessThanOrEqual(layout.canvas.width - 2 * layout.padding.horizontal);
});
