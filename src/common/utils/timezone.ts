const WEEKDAY_INDEX: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

export function isValidTimeZone(timeZone: string): boolean {
  try {
    Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

export function getBusinessDateInTimeZone(
  timeZone: string,
  date: Date = new Date()
): string {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });

  const parts = formatter.formatToParts(date);
  const year = parts.find((p) => p.type === "year")?.value;
  const month = parts.find((p) => p.type === "month")?.value;
  const day = parts.find((p) => p.type === "day")?.value;

  if (!year || !month || !day) {
    throw new Error(`Unable to compute business date for timezone: ${timeZone}`);
  }

  return `${year}-${month}-${day}`;
}

export function getLocalDayAndTime(
  timeZone: string,
  date: Date = new Date()
): { dayOfWeek: number; timeString: string } {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });

  const parts = formatter.formatToParts(date);
  const weekday = parts.find((p) => p.type === "weekday")?.value ?? "Sun";
  const hourRaw = parts.find((p) => p.type === "hour")?.value ?? "00";
  const minute = parts.find((p) => p.type === "minute")?.value ?? "00";
  const second = parts.find((p) => p.type === "second")?.value ?? "00";

  const hour = hourRaw === "24" ? "00" : hourRaw.padStart(2, "0");

  return {
    dayOfWeek: WEEKDAY_INDEX[weekday] ?? 0,
    timeString: `${hour}:${minute.padStart(2, "0")}:${second.padStart(2, "0")}`,
  };
}

function normalizeTime(time: string): string {
  return time.length === 5 ? `${time}:00` : time;
}

export function isWithinOperatingHours(
  timeZone: string,
  hours: Array<{
    dayOfWeek: number;
    isClosed: boolean;
    openTime: string;
    closeTime: string;
  }>,
  date: Date = new Date()
): boolean {
  if (hours.length === 0) {
    return true;
  }

  const { dayOfWeek, timeString } = getLocalDayAndTime(timeZone, date);
  const today = hours.find((h) => h.dayOfWeek === dayOfWeek);
  if (!today || today.isClosed) {
    return false;
  }

  const open = normalizeTime(today.openTime);
  const close = normalizeTime(today.closeTime);
  return timeString >= open && timeString <= close;
}
