/**
 * Runs all four background workers in one container (cloud hosting, where a
 * separate container per worker would cost more than the work needs).
 *
 *   npm run worker:all
 *
 * Each worker is its own Node process, as in Docker Compose, with its own small
 * database pool so the total stays inside a small managed database's
 * connection limit. A worker that stops (for example it found another copy
 * still holding its lock during a redeploy) is started again after a pause.
 * SIGTERM / SIGINT stop every worker, then the launcher exits.
 */
import { spawn, type ChildProcess } from "node:child_process";

type Worker = { name: string; script: string; pool: number };

const WORKERS: Worker[] = [
  { name: "xelion", script: "scripts/xelion-worker.ts", pool: 2 },
  { name: "semble", script: "scripts/semble-worker.ts", pool: 2 },
  { name: "transcription", script: "scripts/transcription-worker.ts", pool: 2 },
  // Lock + notification listener + three parallel AI jobs.
  { name: "crm", script: "scripts/crm-worker.ts", pool: 6 },
];
const RESTART_DELAY_MS = 30_000;
const STOP_GRACE_MS = 20_000;

const running = new Map<string, ChildProcess>();
const timers = new Set<NodeJS.Timeout>();
let stopping = false;

const log = (msg: string) => console.log(`[workers] ${new Date().toISOString()} ${msg}`);

function start(w: Worker): void {
  const child = spawn(process.execPath, ["--import", "tsx", w.script], {
    stdio: "inherit",
    env: { ...process.env, DATABASE_POOL_MAX: String(w.pool) },
  });
  running.set(w.name, child);
  log(`${w.name} worker started (pid ${child.pid})`);
  child.on("exit", (code, signal) => {
    running.delete(w.name);
    if (stopping) {
      if (running.size === 0) process.exit(0);
      return;
    }
    log(`${w.name} worker stopped (${signal ?? `code ${code}`}); starting it again in ${RESTART_DELAY_MS / 1000}s`);
    const t = setTimeout(() => {
      timers.delete(t);
      if (!stopping) start(w);
    }, RESTART_DELAY_MS);
    timers.add(t);
  });
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    if (stopping) return;
    stopping = true;
    log(`${signal} received, stopping all workers…`);
    for (const t of timers) clearTimeout(t);
    if (running.size === 0) process.exit(0);
    for (const child of running.values()) child.kill("SIGTERM");
    setTimeout(() => {
      for (const child of running.values()) child.kill("SIGKILL");
      process.exit(0);
    }, STOP_GRACE_MS).unref();
  });
}

for (const w of WORKERS) start(w);
