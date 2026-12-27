import { loadEnv } from "./config/env.js";
import { createApp } from "./app.js";
import { createDatabase } from "./db/scoped.js";
import { runMigrations } from "./db/migrate.js";
import { seed } from "./db/seeds/seed.js";
import { isDatabaseUnavailable } from "./utils/errors.js";

const env = loadEnv();

const db = createDatabase(env.DATABASE_URL);
const logError = (msg: string, err: unknown) => {
  const e = err instanceof Error ? err : new Error(String(err));
  const cause = e.cause instanceof Error ? e.cause : e;
  console.error(JSON.stringify({ level: "error", msg, error: cause.message, stack: e.stack }));
};

/** Migrates and seeds. Returns false (having changed nothing) when the database cannot be reached. */
async function initDatabase(): Promise<boolean> {
  if (!(await db.ping())) return false;
  const adminUrl = env.DATABASE_ADMIN_URL || env.DATABASE_URL;
  try {
    await runMigrations(adminUrl, env.DATABASE_URL);
    console.log(JSON.stringify({ level: "info", msg: "Migrations checked." }));
  } catch (err) {
    logError("Migration check error", err);
    if (isDatabaseUnavailable(err)) return false;
  }
  try {
    await seed(adminUrl, { demoData: true });
    console.log(JSON.stringify({ level: "info", msg: "Seed completed or verified." }));
  } catch (err) {
    logError("Seed check error", err);
    if (isDatabaseUnavailable(err)) return false;
  }
  return true;
}

// Start serving even without a database (requests answer 503) and finish setup once it is reachable.
const RETRY_MS = 15_000;
async function initInBackground(): Promise<void> {
  while (!(await initDatabase())) {
    console.error(JSON.stringify({ level: "error", msg: "Database unreachable: check that it exists and that DATABASE_URL is correct. Retrying.", host: new URL(env.DATABASE_URL).hostname, retryMs: RETRY_MS }));
    await new Promise((r) => setTimeout(r, RETRY_MS));
  }
}
if (!(await initDatabase())) void initInBackground();

const app = createApp({
  db,
  env,
  log: (msg, meta) => console.error(JSON.stringify({ level: "error", msg, ...meta })),
});
const port = env.PORT ?? env.API_PORT ?? 4000;
const server = app.listen(port, "0.0.0.0", () => {
  console.log(JSON.stringify({ level: "info", msg: "opshub-api listening", port }));
});

const shutdown = () => {
  server.close(() => process.exit(0));
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

