import { dispatchFirebaseS1Tasks } from "../src/lib/firebase-s1";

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

if (time < "08:55") {
  throw new Error(`S1 dispatch opens at 08:55 Hong Kong time (now ${time})`);
}

dispatchFirebaseS1Tasks(date)
  .then((result) => {
    console.log(`S1 ${date}: dispatched ${result.dispatched} pending tasks`);
    process.exit(0);
  })
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
