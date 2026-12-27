import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runMigrations } from "../../src/db/migrate.js";
import { seed } from "../../src/db/seeds/seed.js";
import { createDatabase, type Database } from "../../src/db/scoped.js";
import { listMemberships } from "../../src/security/access.js";
import { adminUrl, SITES, USERS } from "../support/db.js";

/** Render/Neon style: one non-superuser role owns the database and is also what the API connects as. */
const NAME = "managed_db_test";
let url: string;
let db: Database;

async function asSuperuser(...statements: string[]): Promise<void> {
  const client = new pg.Client({ connectionString: adminUrl() });
  await client.connect();
  try {
    for (const q of statements) await client.query(q);
  } finally {
    await client.end();
  }
}
const drop = [`DROP DATABASE IF EXISTS ${NAME}`, `DROP ROLE IF EXISTS ${NAME}`];

const boot = async () => {
  await runMigrations(url, url);
  await seed(url, { demoData: true });
};

beforeAll(async () => {
  await asSuperuser(...drop, `CREATE ROLE ${NAME} LOGIN PASSWORD 'pw' NOSUPERUSER NOBYPASSRLS`, `CREATE DATABASE ${NAME} OWNER ${NAME}`);
  const u = new URL(adminUrl());
  u.username = NAME;
  u.password = "pw";
  u.pathname = `/${NAME}`;
  url = u.toString();
  await boot();
  db = createDatabase(url, 2);
});
afterAll(async () => {
  await db?.close();
  await asSuperuser(...drop);
});

describe("managed database without a superuser", () => {
  it("seeds sites, memberships and stock on an empty database", async () => {
    const admin = await listMemberships(db, { id: USERS.admin, isPlatformAdmin: true });
    expect(admin.map((m) => m.siteSlug)).toEqual(["central-stores", "distribution", "service-centre"]);
    expect(admin.every((m) => m.permissions.length > 0)).toBe(true);
    const keeper = await listMemberships(db, { id: USERS.storekeeper, isPlatformAdmin: false });
    expect(keeper.map((m) => m.siteSlug)).toEqual(["central-stores"]);
    const stock = await db.withTenant({ siteId: SITES.centralStores, userId: USERS.admin }, (tx) => tx.execute("select 1 from inventory_items"));
    expect(stock.rows.length).toBeGreaterThan(0);
  });

  it("leaves row-level security forced on every tenant table", async () => {
    const { rows } = await db.pool.query("select relname from pg_class where relrowsecurity and not relforcerowsecurity");
    expect(rows).toEqual([]);
    expect((await db.pool.query("select 1 from inventory_items")).rows).toEqual([]);
  });

  it("keeps the active release when the API restarts", async () => {
    const ctx = { siteId: SITES.distribution, userId: USERS.admin };
    await db.withTenant(ctx, async (tx) => {
      await tx.execute(`insert into site_releases (site_id, version, configuration, note, published_by)
        select site_id, 2, configuration, 'v2', published_by from site_releases where version = 1`);
      await tx.execute("update site_active_releases set version = 2, release_id = (select id from site_releases where version = 2)");
    });
    await boot();
    const { rows } = await db.withTenant(ctx, (tx) => tx.execute("select a.version, r.version as release from site_active_releases a join site_releases r on r.id = a.release_id"));
    expect(rows).toEqual([{ version: 2, release: 2 }]);
  });
});
