import { randomBytes } from "node:crypto";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isPgAvailable, pgUrl } from "./__tests__/setup";
import { getPool, getMigrationPool, resetPool } from "./client";
import { runMigrations } from "./migrate";
import { withTenant, __resetTenantMigrationCacheForTests } from "./tenantDb";
import { tenantKv } from "./tenantSchema";
import { POST as register } from "@/app/api/v1/auth/register/route";

describe.skipIf(!isPgAvailable())("独立 PostgreSQL 角色", () => {
  const suffix = randomBytes(5).toString("hex");
  const database = `gravity_test_permissions_${suffix}`;
  const runtime = `gravity_test_runtime_${suffix}`, migrator = `gravity_test_migrator_${suffix}`;
  const rolePassword = randomBytes(24).toString("hex");
  const original = { url: process.env.DATABASE_URL, migration: process.env.MIGRATION_DATABASE_URL };
  let admin: Client;
  beforeAll(async () => {
    await resetPool();
    admin = new Client({ connectionString: pgUrl() }); await admin.connect();
    await admin.query(`CREATE ROLE ${runtime} LOGIN PASSWORD '${rolePassword}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS`);
    await admin.query(`CREATE ROLE ${migrator} LOGIN PASSWORD '${rolePassword}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`);
    await admin.query(`CREATE DATABASE ${database} OWNER ${migrator}`);
    const url = new URL(pgUrl()); url.pathname = `/${database}`; url.username = runtime; url.password = rolePassword;
    process.env.DATABASE_URL = url.toString(); url.username = migrator;
    process.env.MIGRATION_DATABASE_URL = url.toString();
    await getMigrationPool().query("REVOKE CREATE ON SCHEMA public FROM PUBLIC");
    await getMigrationPool().query(`REVOKE TEMPORARY ON DATABASE ${database} FROM PUBLIC`);
    await runMigrations();
  });
  afterAll(async () => {
    await resetPool(); __resetTenantMigrationCacheForTests();
    if (original.url === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = original.url;
    if (original.migration === undefined) delete process.env.MIGRATION_DATABASE_URL; else process.env.MIGRATION_DATABASE_URL = original.migration;
    if (admin) {
      await admin.query(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
      await admin.query(`DROP ROLE IF EXISTS ${runtime}, ${migrator}`);
      await admin.end();
    }
  });
  it("业务角色可读写，不能建表、删表、清空表或改迁移记录", async () => {
    await getPool().query("SELECT * FROM public.users");
    for (const sql of ["CREATE TABLE public.forbidden(id int)", "CREATE TEMP TABLE forbidden(id int)", "DROP TABLE public.users", "TRUNCATE public.users CASCADE", "DELETE FROM public.schema_migrations"]) {
      await expect(getPool().query(sql)).rejects.toMatchObject({ code: "42501" });
    }
  });
  it("注册的原子事务仍可建租户；业务连接按租户隔离且没有 DDL 权限", async () => {
    const response = await register(new Request("http://localhost/api/v1/auth/register", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: `${suffix}@example.com`, password: "Testpassword123" }),
    }));
    expect(response.status).toBe(201);
    const { user } = await response.json();
    await withTenant(user.id, async (db) => { await db.insert(tenantKv).values({ key: "private", value: "alice" }); });
    await withTenant(`other${suffix}`, async (db) => { expect(await db.select().from(tenantKv)).not.toContainEqual({ key: "private", value: "alice" }); });
    const schema = `tenant_${user.id.replace(/-/g, "")}`;
    await expect(getPool().query(`CREATE TABLE "${schema}".forbidden(id int)`)).rejects.toMatchObject({ code: "42501" });
    await expect(getPool().query(`DELETE FROM "${schema}".tenant_migrations`)).rejects.toMatchObject({ code: "42501" });
  });
  it("审计可追加与读取，重复迁移不重新开放修改历史权限", async()=>{
    for(let i=0;i<2;i++) {
      await runMigrations();
      await getPool().query("INSERT INTO admin_audit_events(actor,action,target,outcome,request_id) VALUES('test','test','test','completed','test')");
      expect((await getPool().query("SELECT count(*)::int n FROM admin_audit_events")).rows[0].n).toBeGreaterThan(0);
      for(const sql of ["UPDATE admin_audit_events SET actor='forged'","DELETE FROM admin_audit_events","TRUNCATE admin_audit_events"])
        await expect(getPool().query(sql)).rejects.toMatchObject({code:"42501"});
    }
  });
  it("拒绝旧角色遗留的 TRUNCATE 权限，避免表面分离却保留破坏能力", async () => {
    await getMigrationPool().query(`GRANT TRUNCATE ON public.users TO ${runtime}`);
    try { await expect(runMigrations()).rejects.toThrow("TRUNCATE/TRIGGER"); }
    finally { await getMigrationPool().query(`REVOKE TRUNCATE ON public.users FROM ${runtime}`); }
    await runMigrations();
  });

});
