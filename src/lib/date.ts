export function getTodayInHongKong(): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Hong_Kong",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());

  const year = parts.find((p) => p.type === "year")?.value ?? "1970";
  const month = parts.find((p) => p.type === "month")?.value ?? "01";
  const day = parts.find((p) => p.type === "day")?.value ?? "01";
  return `${year}-${month}-${day}`;
}

/** Convert a Hong Kong local date/time to a UTC timestamp. */
export function getHongKongTimestamp(date: string, time: string): number {
  return Date.parse(`${date}T${time}:00+08:00`);
}

export function isBeforeS1BatchCutoff(createdAt: number, date: string): boolean {
  return createdAt < getHongKongTimestamp(date, "08:55");
}

/** Format an ISO date for display while keeping YYYY-MM-DD for data keys. */
export function formatDateDDMMYY(date: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  return match ? `${match[3]}-${match[2]}-${match[1].slice(-2)}` : date;
}
