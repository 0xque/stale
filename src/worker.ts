import { IncrementalScan } from "./incremental.js";
import { run, type Request } from "./run.js";

let cache: IncrementalScan | undefined;
process.on(
  "message",
  ({ request, keepAlive }: { request: Request; keepAlive: boolean }) => {
    const report = run(
      request,
      (seconds) => process.send?.({ seconds }),
      keepAlive ? (cache ??= new IncrementalScan()) : undefined,
    );
    process.send?.({ report }, () => {
      if (!keepAlive && process.connected) process.disconnect();
    });
  },
);
