// The days of one month as a calendar shows them, Monday first. Days are local, never UTC.

export interface Month {
  y: number;
  /** 0 = January. */
  m: number;
}

export const monthOf = (ms: number): Month => {
  const d = new Date(ms);
  return { y: d.getFullYear(), m: d.getMonth() };
};

/** The month `by` months later, or earlier with a negative number. */
export const addMonths = ({ y, m }: Month, by: number): Month => monthOf(new Date(y, m + by, 1).getTime());

/** Months in order: comparable with < and >. */
export const monthIndex = ({ y, m }: Month): number => y * 12 + m;

/**
 * Always six weeks of seven, so the calendar never changes its height; null = no day of this month.
 * A day is its number, 1 to 31.
 */
export function weeksOf({ y, m }: Month): (number | null)[][] {
  const lead = (new Date(y, m, 1).getDay() + 6) % 7; // Monday = 0
  const count = new Date(y, m + 1, 0).getDate();
  return Array.from({ length: 6 }, (_, week) =>
    Array.from({ length: 7 }, (__, i) => {
      const day = week * 7 + i - lead + 1;
      return day >= 1 && day <= count ? day : null;
    }),
  );
}
