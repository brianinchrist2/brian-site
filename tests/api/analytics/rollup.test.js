import { describe, it, expect } from 'vitest';
import { setupTestDB } from '../../helpers/setup-db.js';
import {
  rollupDay, ensureRollups, purgeExpired, buildSegWhere, shiftDay, todayKey,
} from '../../../functions/_utils/rollup.js';
import { dayKey } from '../../../functions/_utils/analytics.js';

const noon = (day) => Date.parse(day + 'T12:00:00+08:00');

async function setup() {
  return setupTestDB(['migrations-analytics/001_init.sql']);
}

async function pv(db, { id, day, page, prev = null, vid, sid, user = null, roles = null, admin = 0, ms = null, sc = null, end = 0, device = 'mobile', lang = 'zh-Hans', ref = 'direct' }) {
  await db.prepare(
    `INSERT INTO events (id, type, ts, day, page_id, prev_page_id, visitor_id, session_id,
      user_id, roles, is_admin, ref_type, device, os, browser, in_app, lang, screen,
      engaged_ms, max_scroll, read_end)
     VALUES (?, 'pageview', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'iOS', 'Safari', 'wechat', ?, 's', ?, ?, ?)`
  ).bind(id, noon(day), day, page, prev, vid, sid, user, roles, admin, ref, device, lang, ms, sc, end).run();
}

describe('rollupDay', () => {
  it('aggregates with the documented semantics, excludes admins and abusive visitors', async () => {
    const db = await setup();
    const dayA = shiftDay(todayKey(), -5);
    const dayB = shiftDay(todayKey(), -4);
    const U = (n) => `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, '0')}`;

    await db.prepare(
      `INSERT INTO visitors (visitor_id, first_ts, first_day, last_day, sessions, active_days, user_id)
       VALUES ('v1', ?, ?, ?, 2, 1, 'u1'), ('v2', ?, ?, ?, 3, 2, NULL), ('v3', ?, ?, ?, 9, 5, 'u9'), ('vx', ?, ?, ?, 1, 1, NULL)`
    ).bind(noon(dayA), dayA, dayA, noon(dayB), dayB, dayB, noon(dayB), dayB, dayB, noon(dayA), dayA, dayA).run();

    // sA1: v1 看两页（第二页 engaged 60s 并读完）；sA2: v2 只看一眼（跳出）
    await pv(db, { id: U(1), day: dayA, page: 'post:1', vid: 'v1', sid: 'sA1', user: 'u1', roles: '["student"]', ms: 60000, sc: 80, end: 1 });
    await pv(db, { id: U(2), day: dayA, page: 'blog', prev: 'post:1', vid: 'v1', sid: 'sA1', user: 'u1', roles: '["student"]' });
    await pv(db, { id: U(3), day: dayA, page: 'post:1', vid: 'v2', sid: 'sA2', ms: 5000, sc: 20 });
    // 管理员与异常访客：不计入汇总
    await pv(db, { id: U(4), day: dayA, page: 'post:1', vid: 'v3', sid: 'sA3', user: 'u9', admin: 1, ms: 99999 });
    for (let i = 0; i < 501; i++) {
      await db.prepare(
        `INSERT INTO events (id, type, ts, day, page_id, visitor_id, session_id, device, lang)
         VALUES (?, 'pageview', ?, ?, 'post:9', 'vx', 'sx', 'desktop', 'en')`
      ).bind(U(1000 + i), noon(dayA), dayA).run();
    }
    await db.prepare(
      `INSERT INTO events (id, type, name, ev_key, ts, day, page_id, visitor_id, session_id)
       VALUES (?, 'event', 'outbound', 'youtube.com', ?, ?, 'post:1', 'v1', 'sA1')`
    ).bind(U(5), noon(dayA), dayA).run();
    await pv(db, { id: U(6), day: dayB, page: 'post:2', vid: 'v1', sid: 'sB1', user: 'u1', roles: '["student"]' });

    await rollupDay({ ANALYTICS_DB: db }, dayA);
    await rollupDay({ ANALYTICS_DB: db }, dayB);

    const site = await db.prepare('SELECT * FROM daily_site WHERE day = ?').bind(dayA).first();
    expect(site).toMatchObject({
      pv: 3, uv: 2, sessions: 2, new_visitors: 1, bounce_sessions: 1,
      engaged_ms_sum: 65000, engaged_pv: 2, read_end_pv: 1, login_pv: 2, active_users: 1,
    });

    const pages = await db.prepare('SELECT * FROM daily_page WHERE day = ? ORDER BY page_id').bind(dayA).all();
    expect(pages.results.map((r) => r.page_id).sort()).toEqual(['blog', 'post:1']);
    const post1 = pages.results.find((r) => r.page_id === 'post:1');
    expect(post1).toMatchObject({ pv: 2, uv: 2, entries: 2, exits: 1, engaged_pv: 2, read_end_pv: 1 });
    const blog = pages.results.find((r) => r.page_id === 'blog');
    expect(blog).toMatchObject({ pv: 1, uv: 1, entries: 0, exits: 1 });

    const dim = async (d, v) => db.prepare(
      'SELECT * FROM daily_dim WHERE day = ? AND dim = ? AND value = ?'
    ).bind(dayA, d, v).first();
    expect(await dim('device', 'mobile')).toMatchObject({ pv: 3, uv: 2, sessions: 2 });
    expect(await dim('login', 'user')).toMatchObject({ pv: 2 });
    expect(await dim('login', 'anon')).toMatchObject({ pv: 1 });
    expect(await dim('role', 'student')).toMatchObject({ pv: 2 });
    expect(await dim('role', 'anon')).toMatchObject({ pv: 1 });
    expect(await dim('visitor_type', 'new')).toMatchObject({ pv: 2 });
    expect(await dim('visitor_type', 'returning')).toMatchObject({ pv: 1 });

    const evt = await db.prepare('SELECT * FROM daily_event WHERE day = ?').bind(dayA).first();
    expect(evt).toMatchObject({ name: 'outbound', ev_key: 'youtube.com', n: 1, uv: 1 });

    const log = await db.prepare('SELECT * FROM rollup_log WHERE day = ?').bind(dayA).first();
    expect(log.source_rows).toBeGreaterThanOrEqual(3);

    // 重复执行结果不变
    await rollupDay({ ANALYTICS_DB: db }, dayA);
    const site2 = await db.prepare('SELECT * FROM daily_site WHERE day = ?').bind(dayA).first();
    expect(site2).toMatchObject({ pv: 3, uv: 2, sessions: 2 });
    const dimCount = await db.prepare('SELECT COUNT(*) AS c FROM daily_dim WHERE day = ?').bind(dayA).first();
    expect(dimCount.c).toBeGreaterThan(0);
    const siteB = await db.prepare('SELECT * FROM daily_site WHERE day = ?').bind(dayB).first();
    expect(siteB).toMatchObject({ pv: 1, uv: 1 });
  });
});

describe('ensureRollups', () => {
  it('rolls at most 7 days per call and reports the remainder', async () => {
    const db = await setup();
    const env = { ANALYTICS_DB: db };
    const from = shiftDay(todayKey(), -10);
    const to = shiftDay(todayKey(), -3); // 8 天，全部早于前天
    const first = await ensureRollups(env, from, to);
    expect(first.rolled).toHaveLength(7);
    expect(first.pendingDays).toBe(1);
    const second = await ensureRollups(env, from, to);
    expect(second.rolled).toHaveLength(1);
    expect(second.pendingDays).toBe(0);
  });

  it('never touches today or yesterday', async () => {
    const db = await setup();
    const env = { ANALYTICS_DB: db };
    const res = await ensureRollups(env, shiftDay(todayKey(), -3), todayKey());
    expect(res.rolled).toContain(shiftDay(todayKey(), -3));
    expect(res.rolled).not.toContain(shiftDay(todayKey(), -1));
    expect(res.rolled).not.toContain(todayKey());
  });
});

describe('purgeExpired', () => {
  it('drops old events/visitors/audit rows and keeps fresh ones', async () => {
    const db = await setup();
    const env = { ANALYTICS_DB: db };
    const oldDay = shiftDay(todayKey(), -100);
    const oldTs = noon(oldDay);
    await db.prepare(
      `INSERT INTO events (id, type, ts, day, page_id, visitor_id, session_id) VALUES
       ('old-ev-1', 'pageview', ?, ?, 'post:1', 'oldv', 'olds'),
       ('new-ev-1', 'pageview', ?, ?, 'post:1', 'newv', 'news')`
    ).bind(oldTs, oldDay, Date.now(), dayKey(Date.now())).run();
    const staleDay = shiftDay(todayKey(), -500);
    await db.prepare(
      `INSERT INTO visitors (visitor_id, first_ts, first_day, last_day) VALUES
       ('oldv', ?, ?, ?), ('newv', ?, ?, ?)`
    ).bind(oldTs, staleDay, staleDay, Date.now(), dayKey(Date.now()), dayKey(Date.now())).run();
    await db.prepare(
      `INSERT INTO admin_audit (ts, user_id, action) VALUES (?, 'u1', 'old'), (?, 'u1', 'new')`
    ).bind(Date.now() - 400 * 86400000, Date.now()).run();

    const out = await purgeExpired(env);
    expect(out.events).toBe(1);
    expect(out.visitors).toBe(1);
    expect(out.audit).toBe(1);
    expect(await db.prepare("SELECT COUNT(*) AS c FROM events WHERE id = 'old-ev-1'").first().then((r) => r.c)).toBe(0);
    expect(await db.prepare("SELECT COUNT(*) AS c FROM events WHERE id = 'new-ev-1'").first().then((r) => r.c)).toBe(1);
    expect(await db.prepare("SELECT COUNT(*) AS c FROM visitors WHERE visitor_id = 'oldv'").first().then((r) => r.c)).toBe(0);
    expect(await db.prepare("SELECT COUNT(*) AS c FROM admin_audit WHERE action = 'new'").first().then((r) => r.c)).toBe(1);
  });
});

describe('buildSegWhere', () => {
  it('parameterizes values and never splices input', () => {
    const evil = "x' OR '1'='1";
    const { sql, params } = buildSegWhere({ device: evil, login: 'user' }, 0, 'e');
    expect(sql).toContain('e.device = ?');
    expect(sql).toContain('e.user_id IS NOT NULL');
    expect(params).toEqual([evil]);
    expect(sql).not.toContain(evil);
  });
  it('ignores non-whitelisted keys and empty values', () => {
    expect(buildSegWhere({ foo: 'bar', device: '' }, 0, 'e')).toEqual({ sql: ' AND e.is_admin = 0', params: [] });
  });
  it('builds role EXISTS with json_each and IN lists', () => {
    const { sql, params } = buildSegWhere({ role: ['student', 'teacher'] }, 0, 'e');
    expect(sql).toContain('json_each(e.roles)');
    expect(sql).toContain('IN (?,?)');
    expect(params).toEqual(['student', 'teacher']);
  });
  it('supports multi-select and admin inclusion', () => {
    const withAdmin = buildSegWhere({ device: 'mobile,desktop' }, 1, 'e');
    expect(withAdmin.sql).toContain('IN (?,?)');
    expect(withAdmin.sql).not.toContain('is_admin');
    const anon = buildSegWhere({ login: 'anon' }, 0, 'e');
    expect(anon.sql).toContain('e.user_id IS NULL');
  });
});
