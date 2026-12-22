import { once } from "node:events";

import { StandIn } from "../stand-in/server";
import { SENDERS } from "./senders";

function report(...numbers: number[]): void {
  process.send?.(numbers);
}

/** Reports the port, then, once told to stop, the emails, requests and connections the stand-in saw. */
async function serve([pem, latencyMs]: string[]): Promise<void> {
  const standIn = await StandIn.start({ key: pem, cert: pem });
  standIn.latencyMs = Number(latencyMs);
  report(Number(new URL(standIn.url).port));
  await once(process, "message");
  report(
    standIn.delivered.length,
    standIn.requests.length,
    standIn.connections,
  );
  await standIn.stop();
  process.disconnect();
}

/** Reports the emails accepted, then the wall-clock and CPU milliseconds they took. */
async function send([name, url, emails, concurrency]: string[]): Promise<void> {
  const sender = SENDERS.get(name);
  if (!sender) {
    throw new Error(`No sender is called ${name}`);
  }
  const cpu = process.cpuUsage();
  const start = performance.now();
  const accepted = await sender({
    url,
    emails: Number(emails),
    concurrency: Number(concurrency),
  });
  const elapsed = performance.now() - start;
  const { user, system } = process.cpuUsage(cpu);
  report(accepted, elapsed, (user + system) / 1000);
  process.disconnect();
}

const [role, ...args] = process.argv.slice(2);
void (role === "serve" ? serve(args) : send(args));
