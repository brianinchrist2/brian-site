import { describe, it, expect, beforeEach } from 'vitest';
import { setupTestDB } from '../../helpers/setup-db.js';
import { signJWT } from '../../../functions/_utils/jwt.js';
import { dayKey } from '../../../functions/_utils/analytics.js';
import { onRequestPost } from '../../../functions/api/ev.js';

const SECRET = 'test-secret-analytics';
const TODAY = () => dayKey(Date.now());
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MicroMessenger/8.0.44 NetType/WIFI Language/zh_CN';

const V1 = '11111111-1111-4111-8111-111111111111';
const V2 = '22222222-2222-4222-8222-222222222222';
const S1 = '33333333-3333-4333-8333-333333333333';
const P1 = '44444444-4444-4434-8434-444444444444';
const P2 = '55555555-5555-4535-8535-555555555555';

async function setup() {
  return setupTestDB(['migrations-analytics/001_init.sql']);
}

function makeReq(body, { host = 'http://jiadongli.online', ua = UA, token = null, raw = null, cf = null } = {}) {
  const headers = { 'Content-Type': 'application/json', 'User-Agent': ua };
  if (token) headers.Authorization = `Bearer ${token}`;
  const req = new Request(host + '/api/ev', {
    method: 'POST',
    headers,
    body: raw !== null ? raw : JSON.stringify(body),
  });
  if (cf) req.cf = cf;
  return req;
}

function ctx(db, request) {
  return {
    env: { ANALYTICS_DB: db, JWT_SECRET: SECRET, ENVIRONMENT: 'test' },
    request,
    waitUntil: () => {},
  };
}

const pvBody = (over = {}) => ({
  t: 'pv', id: P1, vid: V1, sid: S1, ns: 1, p: 'post:7323', lg: 'zh-CN', sw: 390, ...over,
});

async function count(db, table, where = '') {
  const row = await db.prepare(`SELECT COUNT(*) AS c FROM ${table}${where ? ' WHERE ' + where : ''}`).first();
  return row.c;
}

describe('/api/ev', () => {
  let db;
  beforeEach(async () => {
    db = await setup();
  });

  it('rejects oversized payloads, bad hosts, bots, bad JSON without writing', async () => {
    const big = await onRequestPost(ctx(db, makeReq(null, { raw: 'x'.repeat(5000) })));
    expect(big.status).toBe(204);
    const badHost = await onRequestPost(ctx(db, makeReq(pvBody(), { host: 'http://evil.pages.dev' })));
    expect(badHost.status).toBe(204);
    const local = await onRequestPost(ctx(db, makeReq(pvBody(), { host: 'http://localhost:8788' })));
    expect(local.status).toBe(204);
    const bot = await onRequestPost(ctx(db, makeReq(pvBody(), { ua: 'curl/8.4.0' })));
    expect(bot.status).toBe(204);
    const noUa = await onRequestPost(ctx(db, makeReq(pvBody(), { ua: '' })));
    expect(noUa.status).toBe(204);
    const badJson = await onRequestPost(ctx(db, makeReq(null, { raw: '{nope' })));
    expect(badJson.status).toBe(204);
    const badType = await onRequestPost(ctx(db, makeReq({ t: 'xx', id: P1, vid: V1 })));
    expect(badType.status).toBe(204);
    const badPage = await onRequestPost(ctx(db, makeReq(pvBody({ p: 'https://evil.com' }))));
    expect(badPage.status).toBe(204);
    expect(await count(db, 'events')).toBe(0);
    expect(await count(db, 'visitors')).toBe(0);
  });

  it('returns 204 when ANALYTICS_DB is missing', async () => {
    const res = await onRequestPost({
      env: { JWT_SECRET: SECRET, ENVIRONMENT: 'test' },
      request: makeReq(pvBody()),
      waitUntil: () => {},
    });
    expect(res.status).toBe(204);
  });

  it('stores pv with enrichment and upserts visitors on new session', async () => {
    const res = await onRequestPost(ctx(db, makeReq(pvBody(), { cf: { country: 'CN', regionCode: 'GD' } })));
    expect(res.status).toBe(204);
    const row = await db.prepare('SELECT * FROM events WHERE id = ?').bind(P1).first();
    expect(row).toMatchObject({
      type: 'pageview', page_id: 'post:7323', visitor_id: V1, session_id: S1,
      is_new_session: 1, day: TODAY(), ref_type: 'wechat', // 无来源 + 微信 in_app
      country: 'CN', region: 'GD', device: 'mobile', os: 'iOS', in_app: 'wechat', lang: 'zh-Hans',
    });
    const vis = await db.prepare('SELECT * FROM visitors WHERE visitor_id = ?').bind(V1).first();
    expect(vis).toMatchObject({ sessions: 1, active_days: 1, first_day: TODAY(), last_day: TODAY() });
  });

  it('treats invalid/expired tokens as anonymous, never 401', async () => {
    const res = await onRequestPost(ctx(db, makeReq(pvBody(), { token: 'bad.token.here' })));
    expect(res.status).toBe(204);
    const row = await db.prepare('SELECT * FROM events WHERE id = ?').bind(P1).first();
    expect(row.user_id).toBeNull();
    expect(row.is_admin).toBe(0);
  });

  it('stores user_id, roles JSON and is_admin from a valid JWT', async () => {
    const token = await signJWT({ sub: 'admin9', roles: ['admin', 'teacher'], exp: Date.now() + 86400000 }, SECRET);
    const res = await onRequestPost(ctx(db, makeReq(pvBody(), { token })));
    expect(res.status).toBe(204);
    const row = await db.prepare('SELECT * FROM events WHERE id = ?').bind(P1).first();
    expect(row.user_id).toBe('admin9');
    expect(row.roles).toBe('["admin","teacher"]');
    expect(row.is_admin).toBe(1);
    expect(row.ref_type).toBe('wechat'); // 无来源 + 微信 in_app
  });

  it('classifies internal source from pp and stores utm', async () => {
    await onRequestPost(ctx(db, makeReq(pvBody({
      pp: 'blog', rh: 'www.baidu.com', us: 'wechat', um: 'group', uc: 'fall-study',
    }), { ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120 Safari/537.36' })));
    const row = await db.prepare('SELECT * FROM events WHERE id = ?').bind(P1).first();
    expect(row.ref_type).toBe('internal');
    expect(row.ref_host).toBe('www.baidu.com');
    expect(row.utm_source).toBe('wechat');
    expect(row.utm_campaign).toBe('fall-study');
    expect(row.device).toBe('desktop');
  });

  it('pv retry is idempotent (INSERT OR IGNORE)', async () => {
    await onRequestPost(ctx(db, makeReq(pvBody())));
    await onRequestPost(ctx(db, makeReq(pvBody())));
    expect(await count(db, 'events')).toBe(1);
  });

  it('en updates only the matching visitor row and takes MAX', async () => {
    await onRequestPost(ctx(db, makeReq(pvBody())));
    const en1 = await onRequestPost(ctx(db, makeReq({ t: 'en', id: P1, vid: V1, ms: 1000, sc: 50, end: 0 })));
    expect(en1.status).toBe(204);
    await onRequestPost(ctx(db, makeReq({ t: 'en', id: P1, vid: V1, ms: 500, sc: 90, end: 1 })));
    const row = await db.prepare('SELECT * FROM events WHERE id = ?').bind(P1).first();
    expect(row.engaged_ms).toBe(1000);
    expect(row.max_scroll).toBe(90);
    expect(row.read_end).toBe(1);
  });

  it('en from another visitor cannot touch the row', async () => {
    await onRequestPost(ctx(db, makeReq(pvBody())));
    await onRequestPost(ctx(db, makeReq({ t: 'en', id: P1, vid: V2, ms: 9999, sc: 99, end: 1 })));
    const row = await db.prepare('SELECT * FROM events WHERE id = ?').bind(P1).first();
    expect(row.engaged_ms).toBeNull();
    expect(row.read_end).toBe(0);
  });

  it('en older than 6 hours is ignored', async () => {
    const oldTs = Date.now() - 7 * 3600 * 1000;
    await db.prepare(
      `INSERT INTO events (id, type, ts, day, page_id, visitor_id, session_id)
       VALUES (?, 'pageview', ?, ?, 'post:1', ?, ?)`
    ).bind(P2, oldTs, dayKey(oldTs), V1, S1).run();
    await onRequestPost(ctx(db, makeReq({ t: 'en', id: P2, vid: V1, ms: 5000, sc: 80, end: 1 })));
    const row = await db.prepare('SELECT * FROM events WHERE id = ?').bind(P2).first();
    expect(row.engaged_ms).toBeNull();
  });

  it('en validates ranges', async () => {
    const bad = await onRequestPost(ctx(db, makeReq({ t: 'en', id: P1, vid: V1, ms: 99999999, sc: 10 })));
    expect(bad.status).toBe(204);
    expect(await count(db, 'events')).toBe(0);
  });

  it('ev enforces the name whitelist', async () => {
    const ok = await onRequestPost(ctx(db, makeReq({
      t: 'ev', id: P1, pv: P2, vid: V1, sid: S1, p: 'post:7323', n: 'outbound', k: 'youtube.com',
    })));
    expect(ok.status).toBe(204);
    expect(await count(db, 'events', "type = 'event'")).toBe(1);
    const bad = await onRequestPost(ctx(db, makeReq({
      t: 'ev', id: P2, vid: V1, sid: S1, p: 'post:1', n: 'steal', k: 'x',
    })));
    expect(bad.status).toBe(204);
    expect(await count(db, 'events', "type = 'event'")).toBe(1);
    const row = await db.prepare('SELECT * FROM events WHERE id = ?').bind(P1).first();
    expect(row).toMatchObject({ name: 'outbound', ev_key: 'youtube.com', pv_id: P2, page_id: 'post:7323' });
  });
});
