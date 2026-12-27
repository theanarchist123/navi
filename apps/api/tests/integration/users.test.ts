import request from "supertest";
import type { Express } from "express";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { loadEnv } from "../../src/config/env.js";
import type { Database } from "../../src/db/scoped.js";
import { DEV_PASSWORD, seed } from "../../src/db/seeds/seed.js";
import { appDb, freshDatabase, SITES, USERS } from "../support/db.js";

const H = { "x-opshub-client": "web" };
let app: Express;
let db: Database;

beforeAll(async () => {
  await freshDatabase();
  db = appDb();
  const env = loadEnv({ NODE_ENV: "test", DATABASE_URL: process.env.TEST_APP_URL!, JWT_SECRET: "x".repeat(40), WEB_ORIGIN: "http://localhost:5173" } as NodeJS.ProcessEnv);
  app = createApp({ db, env, loginRateLimit: 1000 });
});
afterAll(async () => {
  await db.close();
});

const attempt = (email: string, password: string) => request(app).post("/api/v1/auth/login").set(H).send({ email, password });
async function login(email: string, password = DEV_PASSWORD) {
  const agent = request.agent(app);
  await agent.post("/api/v1/auth/login").set(H).send({ email, password }).expect(200);
  return agent;
}

describe("user accounts", () => {
  const person = { email: "New.Person@example.com", displayName: "New Person", password: "first-password-1", memberships: [{ siteId: SITES.centralStores, role: "storekeeper" }] };

  it("lets only a platform administrator manage accounts", async () => {
    const other = await login("storekeeper@opshub.local");
    await other.get("/api/v1/users").expect(403);
    await other.post("/api/v1/users").set(H).send(person).expect(403);
  });

  it("creates, restricts, resets and deactivates an account", async () => {
    const admin = await login("admin@opshub.local");
    const list = (await admin.get("/api/v1/users").expect(200)).body.data;
    expect(list.sites.find((s: { id: string }) => s.id === SITES.centralStores).roles.map((r: { id: string }) => r.id)).toContain("storekeeper");

    await admin.post("/api/v1/users").set(H).send({ ...person, memberships: [{ siteId: SITES.centralStores, role: "nobody" }] }).expect(422);
    const id: string = (await admin.post("/api/v1/users").set(H).send(person).expect(201)).body.data.id;
    await admin.post("/api/v1/users").set(H).send(person).expect(409);

    const email = "new.person@example.com";
    const user = await login(email, person.password);
    const me = (await user.get("/api/v1/auth/me").expect(200)).body.data;
    expect(me.memberships.map((m: { siteId: string }) => m.siteId)).toEqual([SITES.centralStores]);

    await admin.patch(`/api/v1/users/${id}`).set(H).send({ password: "second-password-2", memberships: [] }).expect(200);
    await user.get("/api/v1/auth/me").expect(401);
    await attempt(email, person.password).expect(401);
    const again = await login(email, "second-password-2");
    expect((await again.get("/api/v1/auth/me")).body.data.memberships).toEqual([]);

    await admin.patch(`/api/v1/users/${id}`).set(H).send({ isActive: false }).expect(200);
    await again.get("/api/v1/auth/me").expect(401);
    await again.post("/api/v1/auth/refresh").set(H).expect(401);
    await attempt(email, "second-password-2").expect(401);
    await admin.patch(`/api/v1/users/${USERS.admin}`).set(H).send({ isActive: false }).expect(409);
  });

  it("changes a password and keeps it, and removed access, across a restart", async () => {
    const admin = await login("admin@opshub.local");
    await admin.patch(`/api/v1/users/${USERS.approver}`).set(H).send({ memberships: [] }).expect(200);
    const change = { currentPassword: DEV_PASSWORD, newPassword: "a-much-better-password" };
    await admin.post("/api/v1/auth/password").set(H).send({ ...change, currentPassword: "wrong" }).expect(422);
    await admin.post("/api/v1/auth/password").set(H).send(change).expect(200);
    await admin.get("/api/v1/auth/me").expect(200);

    await seed(process.env.TEST_ADMIN_URL!);

    await attempt("admin@opshub.local", DEV_PASSWORD).expect(401);
    await login("admin@opshub.local", change.newPassword);
    const approver = await login("approver@opshub.local");
    expect((await approver.get("/api/v1/auth/me")).body.data.memberships).toEqual([]);
  });
});
