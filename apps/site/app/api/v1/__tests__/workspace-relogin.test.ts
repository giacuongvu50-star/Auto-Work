import { createHash } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { isPgAvailable } from '@/lib/db/__tests__/setup';
import { authedRequest, cleanDb, pg, seedUser, setupApiTests, teardownApiTests } from './helpers';
const device = '12345678-1234-4234-8234-123456789abc';
const otherDevice = '22345678-1234-4234-8234-123456789abc';
const scope = (token: string) => 'session:' + createHash('sha256').update(token).digest('hex');
function req(token: string, body?: unknown, id: string | null = device) {
  return authedRequest('http://localhost/api/v1/profiles', { headers: { 'x-gravity-workspace': 'session-v1', ...(id ? { 'x-gravity-workspace-device': id } : {}), 'content-type': 'application/json' }, ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}) }, token);
}
async function newToken(userId: string, token: string) { await pg().query("INSERT INTO sessions(token_hash,user_id,created_at,expires_at) VALUES($1,$2,now(),now()+interval '1 day')", [createHash('sha256').update(token).digest('hex'), userId]); return token; }
async function save(token: string, id: string, deviceId: string | null = device) {
  const { POST } = await import('../profiles/route');
  expect((await POST(req(token, { profile: { id, kind: 'product', name: id } }, deviceId))).status).toBe(200);
  const { POST: switchProfile } = await import('../profiles/switch/route');
  expect((await switchProfile(req(token, { profileId: id }, deviceId))).status).toBe(200);
}
async function active(token: string, deviceId: string | null = device) { const { GET } = await import('../profiles/route'); return (await (await GET(req(token, undefined, deviceId))).json()).profile; }
describe.skipIf(!isPgAvailable())('本机工作空间跨重新登录恢复', () => {
  beforeAll(setupApiTests); afterAll(teardownApiTests); beforeEach(cleanDb);
  it('same account and installation retain the selected profile after old token is revoked', async () => {
    const { token, userId } = await seedUser(); await save(token, 'last-profile');
    const replacement = await newToken(userId, 'new-login-token');
    await pg().query('DELETE FROM sessions WHERE token_hash=$1', [createHash('sha256').update(token).digest('hex')]);
    expect((await active(replacement)).id).toBe('last-profile');
    const { GET } = await import('../workbench/kv/route');
    const request = req(replacement);
    const line = await GET(new Request('http://localhost/api/v1/workbench/kv?key=active_line', { headers: request.headers }));
    expect((await line.json()).value).toBe('product');
  });
  it('migrates current session profile and remembered chats instead of stale legacy selection', async () => {
    const { token, userId } = await seedUser(); await save(token, 'old-session-profile', null);
    await pg().query(`INSERT INTO "tenant_${userId}".tenant_kv(key,value) VALUES($1,'remembered-chat'),('active_profile_id','stale-legacy')`, [scope(token) + ':active_session_id:profile:old-session-profile']);
    expect((await active(token)).id).toBe('old-session-profile');
    const rows = await pg().query(`SELECT value FROM "tenant_${userId}".tenant_kv WHERE key=$1`, ['device:' + device + ':active_session_id:profile:old-session-profile']);
    expect(rows.rows[0].value).toBe('remembered-chat');
  });
  it('different devices and different accounts never replace one another', async () => {
    const a = await seedUser('device-a@example.com'), b = await seedUser('device-b@example.com');
    await save(a.token, 'a-on-first'); await save(a.token, 'a-on-second', otherDevice); await save(b.token, 'b-on-first');
    expect((await active(a.token)).id).toBe('a-on-first');
    expect((await active(a.token, otherDevice)).id).toBe('a-on-second');
    expect((await active(b.token)).id).toBe('b-on-first');
  });
  it('explicit reset remains empty after login rather than resurrecting legacy selection', async () => {
    const { token, userId } = await seedUser(); await save(token, 'before-reset');
    const { POST } = await import('../workbench/reset/route'); await POST(req(token, { line: 'product' }));
    const replacement = await newToken(userId, 'after-reset-token');
    expect(await active(replacement)).toBeNull();
  });
  it('archived profile is not restored and a new account stays empty', async () => {
    const a = await seedUser(); await save(a.token, 'archived');
    await pg().query(`UPDATE "tenant_${a.userId}".profiles SET deleted_at=1 WHERE id='archived'`);
    expect(await active(await newToken(a.userId, 'archived-login'))).toBeNull();
    const b = await seedUser('empty-account@example.com'); expect(await active(b.token)).toBeNull();
  });
  it('migration respects an intentionally empty initialized legacy session', async () => {
    const { token, userId } = await seedUser(); await save(token, 'left-profile', null);
    await pg().query(`DELETE FROM "tenant_${userId}".tenant_kv WHERE key=$1`, [scope(token) + ':active_profile_id']);
    await pg().query(`INSERT INTO "tenant_${userId}".tenant_kv(key,value) VALUES('active_profile_id','left-profile')`);
    expect(await active(token)).toBeNull();
  });
});
