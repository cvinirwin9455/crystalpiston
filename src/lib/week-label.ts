/**
 * Week labels like "Jan 4 - Jan 10" carry no year. Guessing "the current year" breaks as
 * soon as a plan crosses New Year: with a plan of Nov 16, 2026 to May 17, 2027, the week
 * "Jan 4 - Jan 10" was read as January 2026 and rejected as "outside the plan".
 * These helpers pick the year from context instead.
 */

const MONTHS: Record<string, number> = {
  jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11,
}

// Strict "Mon D" (e.g. "Jan 4"), so junk such as "garbage" is rejected rather than guessed at.
function parseMonthDay(text: string): { month: number; day: number } | null {
  const m = /^([A-Za-z]{3,9})\.? (\d{1,2})$/.exec((text || '').trim())
  if (!m) return null
  const month = MONTHS[m[1].slice(0, 3).toLowerCase()]
  const day = Number(m[2])
  if (month === undefined || day < 1 || day > 31) return null
  return { month, day }
}

function splitLabel(label: string): { start: { month: number; day: number }; end: { month: number; day: number } } | null {
  const [startStr, endStr] = (label || '').split(' - ')
  const start = parseMonthDay(startStr)
  const end = parseMonthDay(endStr ?? startStr)
  return start && end ? { start, end } : null
}

function localDate(year: number, month: number, day: number): Date {
  return new Date(year, month, day, 0, 0, 0, 0)
}

/**
 * Resolve a week label to real start/end dates using the plan as the anchor. Each candidate
 * year is scored by how much of the week falls OUTSIDE the plan, so a year that keeps the
 * whole week inside wins (score 0). Overlapping the plan is not enough: with a plan of
 * Jan 1, 2026 to Jan 16, 2027, "Dec 28 - Jan 3" overlaps in 2025 (its last 3 days) but only
 * fits in 2026, and picking 2025 wrongly blocked the week. If no year fits, the closest one
 * wins, so a week that really is outside the plan is still reported as outside. Ties (a plan
 * longer than a year can fit the same label twice) go to the year nearest today.
 *
 * Weeks in the app always start on a Monday, so a year in which the start date is a Monday
 * is preferred over every other year. That pins the year down: "Oct 20 - Oct 26" is the week
 * of Monday Oct 20, 2025, not Tuesday Oct 20, 2026.
 */
export function resolveWeekRangeNearPlan(label: string, planStart: Date, planEnd: Date, today: Date = new Date()): { start: Date; end: Date } | null {
  const parts = splitLabel(label)
  if (!parts) return null
  let best: { start: Date; end: Date; notMonday: number; outside: number; fromToday: number } | null = null
  for (let year = planStart.getFullYear() - 1; year <= planEnd.getFullYear() + 1; year++) {
    const start = localDate(year, parts.start.month, parts.start.day)
    // A week that runs over New Year ("Dec 28 - Jan 3") ends in the following year.
    let end = localDate(year, parts.end.month, parts.end.day)
    if (end.getTime() < start.getTime()) end = localDate(year + 1, parts.end.month, parts.end.day)
    // How much of the week sticks out before the plan starts or after it ends (0 = fits).
    const outside = Math.max(0, planStart.getTime() - start.getTime()) + Math.max(0, end.getTime() - planEnd.getTime())
    const fromToday = Math.abs(start.getTime() - today.getTime())
    const notMonday = start.getDay() === 1 ? 0 : 1
    const better = !best
      || notMonday < best.notMonday
      || (notMonday === best.notMonday && (outside < best.outside
        || (outside === best.outside && fromToday < best.fromToday)))
    if (better) best = { start, end, notMonday, outside, fromToday }
  }
  return best ? { start: best.start, end: best.end } : null
}

/** Monday of a week label, using whichever year puts it closest to `reference` (default today). */
export function weekStartNearest(label: string, reference: Date = new Date()): Date | null {
  const parts = splitLabel(label)
  if (!parts) return null
  // Prefer a year in which the date is a Monday (weeks start on Mondays), then the nearest.
  let best: { date: Date; notMonday: number; distance: number } | null = null
  for (let year = reference.getFullYear() - 1; year <= reference.getFullYear() + 1; year++) {
    const date = localDate(year, parts.start.month, parts.start.day)
    const distance = Math.abs(date.getTime() - reference.getTime())
    const notMonday = date.getDay() === 1 ? 0 : 1
    if (!best || notMonday < best.notMonday || (notMonday === best.notMonday && distance < best.distance)) {
      best = { date, notMonday, distance }
    }
  }
  return best ? best.date : null
}
