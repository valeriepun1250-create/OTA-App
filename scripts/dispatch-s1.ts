import { dispatchFirebaseS1Tasks } from "../src/lib/firebase-s1";
import { getHongKongTimestamp } from "../src/lib/date";

const parts = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Hong_Kong",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
}).formatToParts(new Date());
const part = (type: string) => parts.find((item) => item.type === type)?.value ?? "";
const date = `${part("year")}-${part("month")}-${part("day")}`;
const time = `${part("hour")}:${part("minute")}`;

if (time < "08:50") {
  throw new Error(`S1 dispatch preparation opens at 08:50 Hong Kong time (now ${time})`);
}

const waitMs = Math.max(0, getHongKongTimestamp(date, "08:55") - Date.now());
if (waitMs > 0) console.log(`Waiting ${Math.ceil(waitMs / 1000)} seconds until 08:55 HKT`);

new Promise<void>((resolve) => setTimeout(resolve, waitMs))
  .then(() => dispatchFirebaseS1Tasks(date))
  .then((result) => {
    console.log(`S1 ${date}: dispatched ${result.dispatched} of ${result.eligible} eligible tasks; ${result.availableAssistants} assistants available`);
    process.exit(0);
  })
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
