import { describe, it, expect, beforeEach } from 'vitest';
import { setupTestDB } from '../../helpers/setup-db.js';
import { signJWT } from '../../../functions/_utils/jwt.js';
import { shiftDay, todayKey } from '../../../functions/_utils/rollup.js';
import { onRequestGet as overview } from '../../../functions/api/admin/analytics/overview.js';
import { onRequestGet as timeseries } from '../../../functions/api/admin/analytics/timeseries.js';
import { onRequestGet as pages } from '../../../functions/api/admin/analytics/pages.js';
import { onRequestGet as dimension } from '../../../functions/api/admin/analytics/dimension.js';
import { onRequestGet as book } from '../../../functions/api/admin/analytics/book.js';
import { onRequestGet as flow } from '../../../functions/api/admin/analytics/flow.js';
import { onRequestGet as events } from '../../../functions/api/admin/analytics/events.js';
import { onRequestGet as realtime } from '../../../functions/api/admin/analytics/realtime.js';
import { onRequestPost as rollup } from '../../../functions/api/admin/analytics/rollup.js';
import { onRequestGet as exportCsv } from '../../../functions/api/admin/analytics/export.js';
import { onRequestGet as users } from '../../../functions/api/admin/analytics/users/index.js';
import { onRequestGet as userOne } from '../../../functions/api/admin/analytics/users/[id].js';

const SECRET = 'test-secret-analytics';
const noon = (day) => Date.parse(day + 'T12:00:00+08:00');

let core, adb, env;
let adminToken, admin2Token, studentToken;

async function seed() {
  core = await setupTestDB(['001_init.sql']);
  adb = await setupTestDB(['migrations-analytics/001_init.sql']);
  const mk = (id, email, roles) => core.prepare(
    "INSERT INTO users (id, email, nickname, password_hash, salt, roles) VALUES (?, ?, ?, 'h', 's', ?)"
  ).bind(id, email, '昵称-' + id, JSON.stringify(roles)).run();
  await mk('admin1', 'a@x.c', ['admin']);
  await mk('admin2', 'b@x.c', ['admin']);
  await mk('student1', 'c@x.c', ['student']);

  const today = todayKey();
  const old = shiftDay(today, -9);
  const rows = [
    ['e1', today, 'post:1', null, 'v1', 's1', 'student1', '["student"]', 0, 60000, 1],
    ['e2', today, 'blog', 'post:1', 'v1', 's1', 'student1', '["student"]', 0, null, 0],
    ['e3', today, 'post:1', null, 'v2', 's2', null, null, 0, 5000, 0],
    ['e4', today, 'ch:mybook/ch01', null, 'v2', 's2', null, null, 0, 120000, 1],
    ['e5', today, 'ch:mybook/ch02', 'ch:mybook/ch01', 'v2', 's2', null, null, 0, null, 0],
    ['e6', old, 'post:7', null, 'v3', 's3', null, null, 0, 30000, 0],
    ['e7', today, 'post:1', null, 'vAdmin', 'sA', 'admin1', '["admin"]', 1, 99999, 0],
    ['v1', today, 'post:2', null, 'v9', 's9', null, null, 0, null, 0],
  ];
  for (const [id, day, page, prev, vid, sid, user, roles, admin, ms, end] of rows) {
    await adb.prepare(
      `INSERT INTO events (id, type, ts, day, page_id, prev_page_id, visitor_id, session_id,
        user_id, roles, is_admin, ref_type, device, lang, engaged_ms, read_end)
       VALUES (?, 'pageview', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'direct', 'mobile', 'zh-Hans', ?, ?)`
    ).bind(id, noon(day), day, page, prev, vid, sid, user, roles, admin, ms, end).run();
  }
  await adb.prepare(
    `INSERT INTO events (id, type, name, ev_key, ts, day, page_id, visitor_id, session_id)
     VALUES ('ev1', 'event', 'outbound', 'youtube.com', ?, ?, 'post:1', 'v1', 's1')`
  ).bind(noon(today), today).run();
  await adb.prepare(
    `INSERT INTO visitors (visitor_id, first_ts, first_day, last_day, sessions, active_days, user_id)
     VALUES ('v1', ?, ?, ?, 1, 1, 'student1'), ('v2', ?, ?, ?, 1, 1, NULL), ('v9', ?, ?, ?, 1, 1, NULL)`
  ).bind(noon(today), today, today, noon(today), today, today, noon(today), today, today).run();

  env = {
    DB: core, ANALYTICS_DB: adb, JWT_SECRET: SECRET,
    ENVIRONMENT: 'test', ANALYTICS_PII_ADMINS: 'admin1',
  };
  const sign = (sub) => signJWT({ sub, exp: Date.now() + 86400000 }, SECRET);
  adminToken = await sign('admin1');
  admin2Token = await sign('admin2');
  studentToken = await sign('student1');
}

function req(path, token) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  return new Request('http://x' + path, { method: 'GET', headers });
}

function ctxOf(request, method = 'GET', body = null) {
  return { env, request, params: {}, waitUntil: () => {} };
}

const RANGE = () => {
  const to = todayKey();
  return `from=${shiftDay(to, -6)}&to=${to}`;
};

describe('admin analytics auth gates', () => {
  beforeEach(seed);

  it('401 without token, 403 for non-admin, 200 for admin', async () => {
    expect((await overview(ctxOf(req('/api/admin/analytics/overview?' + RANGE())))).status).toBe(401);
    const forbidden = await overview(ctxOf(req('/api/admin/analytics/overview?' + RANGE(), studentToken)));
    expect(forbidden.status).toBe(403);
    expect(await forbidden.json()).toEqual({ error: 'Forbidden' });
    const ok = await overview(ctxOf(req('/api/admin/analytics/overview?' + RANGE(), adminToken)));
    expect(ok.status).toBe(200);
    const data = await ok.json();
    expect(data.success).toBe(true);
    expect(data.meta).toMatchObject({ source: expect.any(String), pending_rollup_days: expect.any(Number) });
    expect(data.data.pv).toBeGreaterThan(0);
    expect(data.data).toHaveProperty('bounce_rate');
  });

  it('rejects bad dates and over-long ranges', async () => {
    for (const q of ['from=bad&to=2026-10-01', 'from=2026-10-10&to=2026-10-01',
      `from=${shiftDay(todayKey(), -400)}&to=${todayKey()}`]) {
      const res = await overview(ctxOf(req('/api/admin/analytics/overview?' + q, adminToken)));
      expect(res.status).toBe(400);
    }
  });

  it('rejects seg-filtered ranges over 90 days', async () => {
    const q = `from=${shiftDay(todayKey(), -100)}&to=${todayKey()}&seg.device=mobile`;
    const res = await overview(ctxOf(req('/api/admin/analytics/overview?' + q, adminToken)));
    expect(res.status).toBe(400);
  });
});

describe('admin analytics endpoints', () => {
  beforeEach(seed);

  it('overview defaults exclude admins; admins=1 includes them', async () => {
    const base = '/api/admin/analytics/overview?' + RANGE();
    const d0 = await (await overview(ctxOf(req(base, adminToken)))).json();
    const d1 = await (await overview(ctxOf(req(base + '&admins=1', adminToken)))).json();
    expect(d1.data.pv).toBe(d0.data.pv + 1);
  });

  it('overview compare returns the previous period', async () => {
    const res = await overview(ctxOf(req('/api/admin/analytics/overview?' + RANGE() + '&compare=1', adminToken)));
    const data = await res.json();
    expect(data.data.previous).toBeDefined();
    expect(data.data.previous.pv).toBeGreaterThanOrEqual(0);
  });

  it('timeseries / pages / dimension / events return rows', async () => {
    const ts = await (await timeseries(ctxOf(req('/api/admin/analytics/timeseries?' + RANGE(), adminToken)))).json();
    expect(ts.success).toBe(true);
    expect(ts.data.rows.length).toBe(7);
    expect(ts.data.rows[ts.data.rows.length - 1].pv).toBeGreaterThan(0);

    const pg = await (await pages(ctxOf(req('/api/admin/analytics/pages?' + RANGE() + '&kind=post', adminToken)))).json();
    expect(pg.data.rows.every((r) => r.page_id.startsWith('post:'))).toBe(true);
    expect(pg.data.total).toBeGreaterThan(0);

    const dm = await (await dimension(ctxOf(req('/api/admin/analytics/dimension?' + RANGE() + '&dim=device', adminToken)))).json();
    expect(dm.data.rows.find((r) => r.value === 'mobile').pv).toBeGreaterThan(0);
    const badDim = await dimension(ctxOf(req('/api/admin/analytics/dimension?' + RANGE() + '&dim=password', adminToken)));
    expect(badDim.status).toBe(400);

    const ev = await (await events(ctxOf(req('/api/admin/analytics/events?' + RANGE(), adminToken)))).json();
    expect(ev.data.rows.find((r) => r.name === 'outbound').n).toBe(1);
  });

  it('seg filters apply; injection attempts are parameterized', async () => {
    const q = RANGE() + "&seg.device=mobile&seg.lang=' OR '1'='1";
    const res = await overview(ctxOf(req('/api/admin/analytics/overview?' + q, adminToken)));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.meta.source).toBe('raw');
  });

  it('unknown seg.* keys are rejected with 400', async () => {
    const q = RANGE() + '&seg.foo=bar';
    const res = await overview(ctxOf(req('/api/admin/analytics/overview?' + q, adminToken)));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'invalid seg filter' });
  });

  it('book funnel and flow work on event-level ranges', async () => {
    const bk = await (await book(ctxOf(req('/api/admin/analytics/book?' + RANGE() + '&book=mybook', adminToken)))).json();
    expect(bk.data.chapters.map((c) => c.chapter).sort()).toEqual(['ch01', 'ch02']);
    const badBook = await book(ctxOf(req('/api/admin/analytics/book?' + RANGE() + '&book=../../x', adminToken)));
    expect(badBook.status).toBe(400);

    const fl = await (await flow(ctxOf(req('/api/admin/analytics/flow?' + RANGE() + '&page_id=blog', adminToken)))).json();
    expect(fl.data.prev).toEqual([{ page_id: 'post:1', n: 1, uv: 1 }]);
  });

  it('realtime returns live numbers without user identity', async () => {
    const nowMs = Date.now();
    await adb.prepare(
      `INSERT INTO events (id, type, ts, day, page_id, visitor_id, session_id, ref_type, device, lang)
       VALUES ('rt-now', 'pageview', ?, ?, 'post:1', 'vLive', 'sLive', 'direct', 'mobile', 'zh-Hans')`
    ).bind(nowMs, todayKey()).run();
    const rt = await (await realtime(ctxOf(req('/api/admin/analytics/realtime', adminToken)))).json();
    expect(rt.data.online_5m).toBeGreaterThanOrEqual(1);
    expect(rt.data.per_minute).toHaveLength(30);
    const recent = JSON.stringify(rt.data.recent);
    expect(recent).not.toContain('student1');
    expect(recent).not.toContain('user_id');
  });

  it('rollup recomputes archived days and writes audit', async () => {
    const old = shiftDay(todayKey(), -9);
    const post = new Request('http://x/api/admin/analytics/rollup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ from: old, to: old }),
    });
    const res = await rollup({ env, request: post, params: {}, waitUntil: () => {} });
    expect(res.status).toBe(200);
    const log = await adb.prepare('SELECT * FROM rollup_log WHERE day = ?').bind(old).first();
    expect(log).not.toBeNull();
    const site = await adb.prepare('SELECT * FROM daily_site WHERE day = ?').bind(old).first();
    expect(site.pv).toBe(1);
    const audit = await adb.prepare("SELECT COUNT(*) AS c FROM admin_audit WHERE action = 'rollup'").first();
    expect(audit.c).toBe(1);

    // 纯归档区间走汇总表
    const ov = await (await overview(ctxOf(req(`/api/admin/analytics/overview?from=${old}&to=${old}`, adminToken)))).json();
    expect(ov.meta.source).toBe('rollup');
    expect(ov.data.pv).toBe(1);
  });

  it('export returns CSV with attachment headers', async () => {
    const res = await exportCsv(ctxOf(req('/api/admin/analytics/export?' + RANGE() + '&type=pages', adminToken)));
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toContain('text/csv');
    expect(res.headers.get('Content-Disposition')).toContain('attachment');
    const text = await res.text();
    expect(text.split('\n')[0]).toBe('page_id,pv,uv,entries,exits,bounce_pv,bounce_rate,avg_engaged_ms,read_end_rate,login_pv');
    expect(text).toContain('post:1');
  });
});

describe('PII endpoints (users)', () => {
  beforeEach(seed);

  it('403 for non-whitelisted admins, 200 + audit for whitelisted', async () => {
    const denied = await users(ctxOf(req('/api/admin/analytics/users?' + RANGE(), admin2Token)));
    expect(denied.status).toBe(403);
    const ok = await users(ctxOf(req('/api/admin/analytics/users?' + RANGE(), adminToken)));
    expect(ok.status).toBe(200);
    const data = await ok.json();
    expect(data.data.rows.find((r) => r.user_id === 'student1').nickname).toBe('昵称-student1');
    const audit = await adb.prepare("SELECT * FROM admin_audit WHERE action = 'view_users'").first();
    expect(audit).not.toBeNull();
    expect(audit.user_id).toBe('admin1');
  });

  it('single-user trajectory folds by day with books and audit', async () => {
    const res = await userOne({ env, request: req('/api/admin/analytics/users/student1', adminToken), params: { id: 'student1' }, waitUntil: () => {} });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.data.user.nickname).toBe('昵称-student1');
    expect(data.data.days.length).toBeGreaterThan(0);
    const audit = await adb.prepare("SELECT * FROM admin_audit WHERE action = 'view_user'").first();
    expect(audit.detail).toContain('student1');

    const denied = await userOne({ env, request: req('/api/admin/analytics/users/student1', studentToken), params: { id: 'student1' }, waitUntil: () => {} });
    expect(denied.status).toBe(403);
  });

  it('users CSV export requires PII and is audited', async () => {
    const denied = await exportCsv(ctxOf(req('/api/admin/analytics/export?' + RANGE() + '&type=users', admin2Token)));
    expect(denied.status).toBe(403);
    const ok = await exportCsv(ctxOf(req('/api/admin/analytics/export?' + RANGE() + '&type=users', adminToken)));
    expect(ok.status).toBe(200);
    expect((await ok.text()).split('\n')[0]).toBe('user_id,nickname,registered,pv,days,engaged_ms,pages,last_day,notes,annotations');
    const audit = await adb.prepare("SELECT COUNT(*) AS c FROM admin_audit WHERE action = 'export_users'").first();
    expect(audit.c).toBe(1);
  });
});
