import { type ChildProcess, execFileSync, fork } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { join } from "node:path";

const RUNS = 5;
/** What a request took from a cloud host in Europe to api.sendgrid.com, its connection already open. */
const LATENCY_MS = 60;
const WORKER = join(__dirname, "worker.js");
const PEM = createCertificate();

interface Case {
  sender: string;
  emails: number;
  concurrency: number;
}

interface Run {
  elapsed: number;
  cpu: number;
  requests: number;
  connections: number;
}

const CLIENTS: Case[] = [
  "module (fetch), own bodies",
  "official client (axios)",
  "node:https, connections reused",
  "node:https, a connection per email",
].map((sender) => ({ sender, emails: 2000, concurrency: 16 }));

const CONCURRENCY: Case[] = [1, 4, 16, 64, 256].map((concurrency) => ({
  sender: "module (fetch), own bodies",
  emails: Math.min(concurrency * 50, 5000),
  concurrency,
}));

const BATCHES: Case[] = [
  "module (fetch), one shared body",
  "module (fetch), own bodies",
].map((sender) => ({ sender, emails: 5000, concurrency: 16 }));

/** A key and its certificate for 127.0.0.1, in one PEM text. */
function createCertificate(): string {
  const args = [
    "req -x509 -nodes -days 1 -subj /CN=localhost -newkey ec",
    "-pkeyopt ec_paramgen_curve:prime256v1 -addext subjectAltName=IP:127.0.0.1",
    "-keyout - -out -",
  ].flatMap((line) => line.split(" "));
  return execFileSync("openssl", args, { encoding: "utf8", stdio: "pipe" });
}

function isNumber(value: unknown): value is number {
  return typeof value === "number";
}

function isReport(value: unknown): value is number[] {
  return Array.isArray(value) && value.every(isNumber);
}

async function reportOf(child: ChildProcess): Promise<number[]> {
  const answer: unknown[] = await once(child, "message");
  const report = answer[0];
  if (!isReport(report)) {
    throw new Error("A worker sent something else than its numbers");
  }
  return report;
}

async function runOnce(
  { sender, emails, concurrency }: Case,
  certificatePath: string,
): Promise<Run> {
  const server = fork(WORKER, ["serve", PEM, String(LATENCY_MS)]);
  const [port] = await reportOf(server);
  const client = fork(
    WORKER,
    [
      "send",
      sender,
      `https://127.0.0.1:${port}`,
      String(emails),
      String(concurrency),
    ],
    { env: { ...process.env, NODE_EXTRA_CA_CERTS: certificatePath } },
  );
  const [accepted, elapsed, cpu] = await reportOf(client);
  server.send("stop");
  const [delivered, requests, connections] = await reportOf(server);
  if (accepted !== emails || delivered !== emails) {
    throw new Error(
      `${sender}: ${accepted} accepted and ${delivered} delivered of ${emails}`,
    );
  }
  return { elapsed, cpu, requests, connections };
}

function summary(values: number[], digits: number): string {
  const sorted = values.toSorted((a, b) => a - b);
  const [low, median, high] = [0, sorted.length >> 1, sorted.length - 1].map(
    (index) => sorted[index].toFixed(digits),
  );
  return `${median} (${low} to ${high})`;
}

async function compare(
  title: string,
  cases: Case[],
  certificatePath: string,
): Promise<void> {
  const results = cases.map((item) => ({ ...item, runs: Array<Run>() }));
  for (let run = 0; run < RUNS; run += 1) {
    for (const result of results) {
      result.runs.push(await runOnce(result, certificatePath));
    }
  }
  const header = [
    "Sender",
    "Emails",
    "Concurrency",
    "Emails per second",
    "Client CPU per email, ms",
    "Requests",
    "Connections",
  ];
  const rows = results.map(({ sender, emails, concurrency, runs }) => [
    sender,
    emails,
    concurrency,
    summary(
      runs.map(({ elapsed }) => (emails / elapsed) * 1000),
      0,
    ),
    summary(
      runs.map(({ cpu }) => cpu / emails),
      2,
    ),
    Math.max(...runs.map(({ requests }) => requests)),
    Math.max(...runs.map(({ connections }) => connections)),
  ]);
  const lines = [header, header.map(() => "---"), ...rows].map(
    (row) => `| ${row.join(" | ")} |`,
  );
  process.stdout.write(`\n### ${title}\n\n${lines.join("\n")}\n`);
}

async function main(): Promise<void> {
  process.stdout.write(
    `Node.js ${process.version}, ${availableParallelism()} cores, ${LATENCY_MS} ms per answer over TLS, median (range) of ${RUNS} runs\n`,
  );
  const folder = mkdtempSync(join(tmpdir(), "sendgrid-benchmark-"));
  const certificatePath = join(folder, "certificate.pem");
  writeFileSync(certificatePath, PEM);
  await compare("Clients", CLIENTS, certificatePath);
  await compare("Concurrency", CONCURRENCY, certificatePath);
  await compare("Batches", BATCHES, certificatePath);
  rmSync(folder, { recursive: true });
}

void main();
