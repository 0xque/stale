import { run, type Request } from "./run.js";

process.once("message", (request: Request) => {
  const report = run(request, (seconds) => process.send?.({ seconds }));
  process.send?.({ report }, () => process.disconnect());
});
