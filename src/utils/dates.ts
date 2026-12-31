// Date utilities for heatmap generation

export function generateWeeksForYear(year: number): string[][] {
  const weeks: string[][] = [];

  const now = new Date();
  const end = year === now.getFullYear() ? now : new Date(year, 11, 31);
  const day = new Date(year, 0, 1);
  while (day <= end) {
    if (!weeks.length || day.getDay() === 0) weeks.push(Array(7).fill(""));
    weeks[weeks.length - 1][day.getDay()] = formatDateKey(day);
    day.setDate(day.getDate() + 1);
  }

  return weeks;
}

export function formatDateKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function getIntensityLevel(count: number, maxCount: number): 0 | 1 | 2 | 3 | 4 | 5 | 6 {
  if (count === 0) return 0;
  if (maxCount === 0) return 0;

  const ratio = count / maxCount;

  // 6 non-zero levels for finer granularity
  if (ratio <= 0.1) return 1;
  if (ratio <= 0.25) return 2;
  if (ratio <= 0.4) return 3;
  if (ratio <= 0.6) return 4;
  if (ratio <= 0.8) return 5;
  return 6;
}

export function isWrappedAvailable(year: number): { available: boolean; message?: string | string[] } {
  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth() + 1; // 1-12
  const currentDay = now.getDate();

  if (year < currentYear) {
    return { available: true };
  }

  if (year > currentYear) {
    return {
      available: false,
      message: `Codex Wrapped ${year} isn't available yet. The future hasn't been written!`,
    };
  }

  const decemberLaunchDay = 20;
  if (currentMonth < 12 || (currentMonth === 12 && currentDay < decemberLaunchDay)) {
    const daysUntil = calculateDaysUntilLaunch(now, decemberLaunchDay);
    return {
      available: false,
      message: [
        `Codex Wrapped ${year} isn't ready yet!`,
        `Come back on December ${decemberLaunchDay}th to unwrap your coding year in review.`,
        `Only ${daysUntil} days to go!`,
      ],
    };
  }

  return { available: true };
}

function calculateDaysUntilLaunch(now: Date, launchDay: number): number {
  const launchDate = new Date(now.getFullYear(), 11, launchDay);
  const diffTime = launchDate.getTime() - now.getTime();
  return Math.ceil(diffTime / (1000 * 60 * 60 * 24));
}
