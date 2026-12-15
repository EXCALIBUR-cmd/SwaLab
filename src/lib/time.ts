// The lab works in India time, but the server may run in UTC (e.g. on Vercel),
// so batch times are always worked out with a fixed +05:30 offset.
const IST_OFFSET_MIN = 330;

export function addMinutes(d: Date, m: number): Date {
  return new Date(d.getTime() + m * 60_000);
}

// Next batch start at or after `from`, for batch times like ["14:00","20:00"] in IST.
export function nextBatch(from: Date, times: string[]): Date {
  const shifted = new Date(from.getTime() + IST_OFFSET_MIN * 60_000); // IST wall clock, read with UTC getters
  for (let day = 0; day < 3; day++) {
    for (const t of [...times].sort()) {
      const [h, m] = t.split(":").map(Number);
      const candidate = Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate() + day, h, m);
      const real = new Date(candidate - IST_OFFSET_MIN * 60_000);
      if (real.getTime() >= from.getTime()) return real;
    }
  }
  throw new Error("no batch found");
}

/** "4:20 pm" for today, otherwise the full date and time (IST). Keeps a timeline readable. */
export function formatStepTime(d: Date | string, now: Date = new Date()): string {
  const day = (x: Date) => x.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" });
  const date = new Date(d);
  if (day(date) === day(now)) {
    return date.toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" });
  }
  return formatIST(date);
}

export function formatIST(d: Date | string): string {
  return new Date(d).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
}

// IST wall-clock minutes since midnight for a real Date.
function istMinutes(d: Date): number {
  const shifted = new Date(d.getTime() + IST_OFFSET_MIN * 60_000);
  return shifted.getUTCHours() * 60 + shifted.getUTCMinutes();
}

function toMin(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

// Day of week in IST (0 = Sunday).
function istWeekday(d: Date): number {
  return new Date(d.getTime() + IST_OFFSET_MIN * 60_000).getUTCDay();
}

export type StaffHours = { weekday: readonly [string, string]; sunday: readonly [string, string] };

/**
 * When a task done by staff (check, doctor review, release) that needs `minutes`
 * and can start at `earliest` will finish, given the lab's opening hours (IST).
 * If it can't finish before that day's closing, it moves to the next opening time.
 */
export function staffFinish(earliest: Date, minutes: number, hours: StaffHours): Date {
  let start = earliest;
  for (let i = 0; i < 14; i++) {
    const [open, close] = istWeekday(start) === 0 ? hours.sunday : hours.weekday;
    const o = toMin(open);
    const c = toMin(close);
    const now = istMinutes(start);
    if (now < o) start = addMinutes(start, o - now); // before opening: wait for opening
    else if (now + minutes > c) start = addMinutes(start, 24 * 60 - now); // too late today: go to midnight, retry
    else return addMinutes(start, minutes);
  }
  return addMinutes(start, minutes);
}

/** "Tue, 15 Dec, between 4:00 pm and 5:00 pm" */
export function formatWindow(w: { from: string; to: string }): string {
  const day = new Date(w.from).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short" });
  const t = (d: string) => new Date(d).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" });
  return `${day}, between ${t(w.from)} and ${t(w.to)}`;
}
