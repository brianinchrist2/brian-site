import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { setupTestDB } from '../../helpers/setup-db.js';
import { signJWT } from '../../../functions/_utils/jwt.js';
import {
  shiftDay, todayKey, rollupDay,
} from '../../../functions/_utils/rollup.js';
import { onRequestGet as overview } from '../../../functions/api/admin/analytics/overview.js';
import { onRequestGet as timeseries } from '../../../functions/api/admin/analytics/timeseries.js';
import { onRequestGet as pages } from '../../../functions/api/admin/analytics/pages.js';
import { onRequestGet as dimension } from '../../../functions/api/admin/analytics/dimension.js';
import { onRequestGet as events } from '../../../functions/api/admin/analytics/events.js';
import { onRequestGet as exportCsv } from '../../../functions/api/admin/analytics/export.js';
import { onRequestGet as users } from '../../../functions/api/admin/analytics/users/index.js';
import { onRequestGet as userOne } from '../../../functions/api/admin/analytics/users/[id].js';

const SECRET = 'test-secret-p2p3';
const noon = (day) => Date.parse(day + 'T12:00:00+08:00');

let core, adb, env;
let adminToken;

async function seedCore(extraMigrations = []) {
  core = await setupTestDB(['migrations/001_init.sql', ...extraMigrations]);
  adb = await setupTestDB(['migrations-analytics/001_init.sql']);
  await core.prepare(
    "INSERT INTO users (id, email, nickname, password_hash, salt, roles) VALUES (?, ?, ?, 'h', 's', ?)"
  ).bind('admin1', 'a@x.c', '昵称-admin1', '["admin"]').run();
  env = {
    DB: core, ANALYTICS_DB: adb, JWT_SECRET: SECRET,
    ENVIRONMENT: 'test', ANALYTICS_PII_ADMINS: 'admin1',
  };
  adminToken = await signJWT({ sub: 'admin1', exp: Date.now() + 86400000 }, SECRET);
}

function req(path, token) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  return new Request('http://x' + path, { method: 'GET', headers });
}

async function pv(db, { id, day, page, prev = null, vid, sid, user = null, roles = null, admin = 0, ms = null, end = 0, device = 'mobile', ts = null }) {
  await db.prepare(
    `INSERT INTO events (id, type, ts, day, page_id, prev_page_id, visitor_id, session_id,
      user_id, roles, is_admin, ref_type, device, os, browser, in_app, lang, screen,
      engaged_ms, max_scroll, read_end)
     VALUES (?, 'pageview', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'direct', ?, 'iOS', 'Safari', 'wechat', 'zh-Hans', 's', ?, 0, ?)`
  ).bind(id, ts ?? noon(day), day, page, prev, vid, sid, user, roles, admin, device, ms, end).run();
}

function stubCache() {
  const m = new Map();
  globalThis.caches = {
    default: {
      async match(k) {
        const v = m.get(k.url);
        return v ? v.clone() : undefined;
      },
      async put(k, v) {
        m.set(k.url, v.clone());
      },
    },
  };
  return m;
}

afterEach(() => {
  delete globalThis.caches;
});

describe('1) cachedGet 先鉴权再查缓存', () => {
  beforeEach(async () => {
    await seedCore();
    const today = todayKey();
    await pv(adb, { id: 'c1', day: today, page: 'post:1', vid: 'cv1', sid: 'cs1' });
  });

  it('预热缓存后无 token 请求同一 URL 必须 401，且 Cache-Control 为 private', async () => {
    stubCache();
    const url = `/api/admin/analytics/overview?from=${todayKey()}&to=${todayKey()}`;
    const warm = await overview({ env, request: req(url, adminToken), params: {}, waitUntil: () => {} });
    expect(warm.status).toBe(200);
    expect(warm.headers.get('Cache-Control')).toMatch(/^private,/);
    const anon = await overview({ env, request: req(url, null), params: {}, waitUntil: () => {} });
    expect(anon.status).toBe(401);
    expect(await anon.json()).toEqual({ error: 'Unauthorized' });
  });
});

describe('2) 未知 seg.* 严格拒绝', () => {
  beforeEach(() => seedCore());

  it('dimension 上的未知 seg 键返回 400', async () => {
    const to = todayKey();
    const res = await dimension({
      env, request: req(`/api/admin/analytics/dimension?from=${to}&to=${to}&dim=device&seg.bogus=1`, adminToken),
      params: {}, waitUntil: () => {},
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'invalid seg filter' });
  });
});

describe('3) overview 新访客不重复计数（归档 + 实时）', () => {
  beforeEach(async () => {
    await seedCore();
    const today = todayKey();
    const d0 = shiftDay(today, -5);
    // 归档日：vA 访问；实时日：vA 回访 + vB 首访
    await pv(adb, { id: 'nv1', day: d0, page: 'post:1', vid: 'vA', sid: 'sA' });
    await pv(adb, { id: 'nv2', day: today, page: 'post:1', vid: 'vA', sid: 'sB', ms: 60000 });
    await pv(adb, { id: 'nv3', day: today, page: 'blog', vid: 'vB', sid: 'sC', ms: 3000 });
    await adb.prepare(
      `INSERT INTO visitors (visitor_id, first_ts, first_day, last_day, sessions, active_days)
       VALUES ('vA', ?, ?, ?, 2, 2), ('vB', ?, ?, ?, 1, 1)`
    ).bind(noon(d0), d0, today, noon(today), today, today).run();
    await rollupDay({ ANALYTICS_DB: adb }, d0);
  });

  it('new_visitors 等于整段 visitors 计数，不 double 计', async () => {
    const today = todayKey();
    const d0 = shiftDay(today, -5);
    const res = await overview({
      env, request: req(`/api/admin/analytics/overview?from=${d0}&to=${today}`, adminToken),
      params: {}, waitUntil: () => {},
    });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.meta.source).toBe('rollup+live');
    expect(data.data.pv).toBe(3);
    expect(data.data.uv).toBe(2);
    expect(data.data.new_visitors).toBe(2);
  });
});

describe('4) 入口/出口与 rollup 同口径（ROW_NUMBER）', () => {
  beforeEach(async () => {
    await seedCore();
    const today = todayKey();
    const t0 = noon(today);
    // s1：A（prev 非空，旧口径不算入口）-> B
    await pv(adb, { id: 'w1', day: today, page: 'post:1', prev: 'blog', vid: 'wA', sid: 'ws1', ts: t0 });
    await pv(adb, { id: 'w2', day: today, page: 'post:2', prev: 'post:1', vid: 'wA', sid: 'ws1', ts: t0 + 1000 });
  });

  it('会话首 PV 即使 prev 非空也算入口，末 PV 算出口', async () => {
    const today = todayKey();
    const res = await pages({
      env, request: req(`/api/admin/analytics/pages?from=${today}&to=${today}`, adminToken),
      params: {}, waitUntil: () => {},
    });
    const data = await res.json();
    const byId = new Map(data.data.rows.map((r) => [r.page_id, r]));
    expect(byId.get('post:1').entries).toBe(1);
    expect(byId.get('post:1').exits).toBe(0);
    expect(byId.get('post:2').entries).toBe(0);
    expect(byId.get('post:2').exits).toBe(1);
  });

  it('export pages 的 exits 不恒为 0', async () => {
    const today = todayKey();
    const res = await exportCsv({
      env, request: req(`/api/admin/analytics/export?from=${today}&to=${today}&type=pages`, adminToken),
      params: {}, waitUntil: () => {},
    });
    expect(res.status).toBe(200);
    const text = await res.text();
    const lines = text.trim().split('\n');
    const idx = Object.fromEntries(lines[0].split(',').map((h, i) => [h, i]));
    const row = lines.find((l) => l.startsWith('post:2,')).split(',');
    expect(Number(row[idx.exits])).toBe(1);
  });
});

describe('5) page_id 可选过滤', () => {
  beforeEach(async () => {
    await seedCore();
    const today = todayKey();
    await pv(adb, { id: 'p1', day: today, page: 'post:1', vid: 'pA', sid: 'ps1', device: 'mobile' });
    await pv(adb, { id: 'p2', day: today, page: 'blog', vid: 'pB', sid: 'ps2', device: 'desktop' });
  });

  it('timeseries 非法 page_id 400；超 90 天 400；合法则只统计该页', async () => {
    const today = todayKey();
    const bad = await timeseries({
      env, request: req(`/api/admin/analytics/timeseries?from=${today}&to=${today}&page_id=!!!`, adminToken),
      params: {}, waitUntil: () => {},
    });
    expect(bad.status).toBe(400);
    const tooLong = await timeseries({
      env,
      request: req(`/api/admin/analytics/timeseries?from=${shiftDay(today, -100)}&to=${today}&page_id=post:1`, adminToken),
      params: {}, waitUntil: () => {},
    });
    expect(tooLong.status).toBe(400);
    const ok = await timeseries({
      env, request: req(`/api/admin/analytics/timeseries?from=${today}&to=${today}&page_id=post:1`, adminToken),
      params: {}, waitUntil: () => {},
    });
    const data = await ok.json();
    expect(data.meta.source).toBe('raw');
    const total = data.data.rows.reduce((s, r) => s + r.pv, 0);
    expect(total).toBe(1);
  });

  it('dimension page_id 下各维度照常可用（对事件行过滤）', async () => {
    const today = todayKey();
    const dm = await dimension({
      env,
      request: req(`/api/admin/analytics/dimension?from=${today}&to=${today}&dim=device&page_id=post:1`, adminToken),
      params: {}, waitUntil: () => {},
    });
    const data = await dm.json();
    expect(data.meta.source).toBe('raw');
    expect(data.data.rows).toEqual([{ value: 'mobile', pv: 1, uv: 1, sessions: 1 }]);
    const login = await dimension({
      env,
      request: req(`/api/admin/analytics/dimension?from=${today}&to=${today}&dim=login&page_id=blog`, adminToken),
      params: {}, waitUntil: () => {},
    });
    const ldata = await login.json();
    expect(ldata.data.rows).toEqual([{ value: 'anon', pv: 1, uv: 1, sessions: 1 }]);
  });
});

describe('6) 区间 UV 精确化（≤90 天）', () => {
  beforeEach(async () => {
    await seedCore();
    const today = todayKey();
    const d0 = shiftDay(today, -5);
    // 同一访客同一页跨两天
    await pv(adb, { id: 'u1', day: d0, page: 'post:9', vid: 'vX', sid: 'sx1' });
    await pv(adb, { id: 'u2', day: today, page: 'post:9', vid: 'vX', sid: 'sx2' });
    await adb.prepare(
      `INSERT INTO visitors (visitor_id, first_ts, first_day, last_day, sessions, active_days)
       VALUES ('vX', ?, ?, ?, 2, 2)`
    ).bind(noon(d0), d0, today).run();
    await adb.prepare(
      `INSERT INTO events (id, type, name, ev_key, ts, day, page_id, visitor_id, session_id)
       VALUES ('ue1', 'event', 'outbound', 'youtube.com', ?, ?, 'post:9', 'vX', 'sx1'),
              ('ue2', 'event', 'outbound', 'youtube.com', ?, ?, 'post:9', 'vX', 'sx2')`
    ).bind(noon(d0), d0, noon(today), today).run();
    await rollupDay({ ANALYTICS_DB: adb }, d0);
  });

  it('pages 跨天同访客同页只计 1 UV（pv 仍为 2）', async () => {
    const today = todayKey();
    const d0 = shiftDay(today, -5);
    const res = await pages({
      env, request: req(`/api/admin/analytics/pages?from=${d0}&to=${today}`, adminToken),
      params: {}, waitUntil: () => {},
    });
    const data = await res.json();
    const row = data.data.rows.find((r) => r.page_id === 'post:9');
    expect(row.pv).toBe(2);
    expect(row.uv).toBe(1);
  });

  it('dimension 无分群保留期内直接跑整段（精确 UV）', async () => {
    const today = todayKey();
    const d0 = shiftDay(today, -5);
    const res = await dimension({
      env, request: req(`/api/admin/analytics/dimension?from=${d0}&to=${today}&dim=device`, adminToken),
      params: {}, waitUntil: () => {},
    });
    const data = await res.json();
    expect(data.meta.source).toBe('raw');
    expect(data.data.rows.find((r) => r.value === 'mobile').uv).toBe(1);
  });

  it('events 保留期内整段精确 UV', async () => {
    const today = todayKey();
    const d0 = shiftDay(today, -5);
    const res = await events({
      env, request: req(`/api/admin/analytics/events?from=${d0}&to=${today}`, adminToken),
      params: {}, waitUntil: () => {},
    });
    const data = await res.json();
    const row = data.data.rows.find((r) => r.name === 'outbound');
    expect(row.n).toBe(2);
    expect(row.uv).toBe(1);
  });
});

describe('7) engaged_bucket 与 bounce_pv', () => {
  beforeEach(async () => {
    await seedCore();
    const today = todayKey();
    const t0 = noon(today);
    // s1: A(5s) -> B(20s)；s2: C 单页 60s；s3: C 单页 3s；s4: D 单页 NULL
    await pv(adb, { id: 'b1', day: today, page: 'post:10', prev: 'blog', vid: 'bA', sid: 'bs1', ms: 5000, ts: t0 });
    await pv(adb, { id: 'b2', day: today, page: 'post:11', prev: 'post:10', vid: 'bA', sid: 'bs1', ms: 20000, ts: t0 + 1000 });
    await pv(adb, { id: 'b3', day: today, page: 'post:12', vid: 'bB', sid: 'bs2', ms: 60000, ts: t0 + 2000 });
    await pv(adb, { id: 'b4', day: today, page: 'post:12', vid: 'bC', sid: 'bs3', ms: 3000, ts: t0 + 3000 });
    await pv(adb, { id: 'b5', day: today, page: 'post:13', vid: 'bD', sid: 'bs4', ms: null, ts: t0 + 4000 });
    // 其余桶各 1 个单页会话
    await pv(adb, { id: 'b6', day: today, page: 'post:14', vid: 'bE', sid: 'bs5', ms: 15000, ts: t0 + 5000 });
    await pv(adb, { id: 'b7', day: today, page: 'post:15', vid: 'bF', sid: 'bs6', ms: 45000, ts: t0 + 6000 });
    await pv(adb, { id: 'b8', day: today, page: 'post:16', vid: 'bG', sid: 'bs7', ms: 100000, ts: t0 + 7000 });
    await pv(adb, { id: 'b9', day: today, page: 'post:17', vid: 'bH', sid: 'bs8', ms: 300000, ts: t0 + 8000 });
    await pv(adb, { id: 'b10', day: today, page: 'post:18', vid: 'bI', sid: 'bs9', ms: 700000, ts: t0 + 9000 });
  });

  it('engaged_bucket 分桶正确（NULL 归入 <10s）；超 90 天 400', async () => {
    const today = todayKey();
    const res = await dimension({
      env, request: req(`/api/admin/analytics/dimension?from=${today}&to=${today}&dim=engaged_bucket`, adminToken),
      params: {}, waitUntil: () => {},
    });
    expect(res.status).toBe(200);
    const data = await res.json();
    const byV = new Map(data.data.rows.map((r) => [r.value, r]));
    expect([...byV.keys()].sort()).toEqual(['1-3m', '10-30s', '3-10m', '30-60s', '<10s', '>=10m']);
    expect(byV.get('<10s').pv).toBe(3);
    expect(byV.get('10-30s').pv).toBe(2);
    expect(byV.get('30-60s').pv).toBe(1);
    expect(byV.get('1-3m').pv).toBe(2);
    expect(byV.get('3-10m').pv).toBe(1);
    expect(byV.get('>=10m').pv).toBe(1);
    for (const row of data.data.rows) {
      expect(row).toHaveProperty('uv');
      expect(row).toHaveProperty('sessions');
    }
    const tooLong = await dimension({
      env,
      request: req(`/api/admin/analytics/dimension?from=${shiftDay(today, -100)}&to=${today}&dim=engaged_bucket`, adminToken),
      params: {}, waitUntil: () => {},
    });
    expect(tooLong.status).toBe(400);
  });

  it('pages 每行带 bounce_pv / bounce_rate', async () => {
    const today = todayKey();
    const res = await pages({
      env, request: req(`/api/admin/analytics/pages?from=${today}&to=${today}`, adminToken),
      params: {}, waitUntil: () => {},
    });
    const data = await res.json();
    const byId = new Map(data.data.rows.map((r) => [r.page_id, r]));
    // 多页会话不算跳出；60s 单页不算；3s 单页算；NULL 单页算
    expect(byId.get('post:10').bounce_pv).toBe(0);
    expect(byId.get('post:11').bounce_pv).toBe(0);
    expect(byId.get('post:12').bounce_pv).toBe(1);
    expect(byId.get('post:12').bounce_rate).toBe(0.5);
    expect(byId.get('post:13').bounce_pv).toBe(1);
    expect(byId.get('post:13').bounce_rate).toBe(1);
  });
});

describe('8) 注册用户 notes / annotations', () => {
  beforeEach(async () => {
    await seedCore(['migrations/015-courseware-notes.sql', 'migrations/016-reader-annotations.sql']);
    const today = todayKey();
    await core.prepare(
      "INSERT INTO users (id, email, nickname, password_hash, salt, roles) VALUES ('u1', 'u1@x.c', 'U1', 'h', 's', '[\"student\"]'), ('u2', 'u2@x.c', 'U2', 'h', 's', '[\"student\"]')"
    ).run();
    await core.prepare(
      "INSERT INTO courseware_notes (id, user_id, book_id, chapter_id, question_type, question_index, content) VALUES ('n1', 'u1', 'b', 'c1', 'guided', 0, 'a'), ('n2', 'u1', 'b', 'c1', 'guided', 1, 'b')"
    ).run();
    await core.prepare(
      "INSERT INTO reader_annotations (id, user_id, book_id, chapter_id, color, quote, note, anchor) VALUES ('a1', 'u1', 'b', 'c1', 'yellow', 'q1', '', '{}'), ('a2', 'u1', 'b', 'c1', 'green', 'q2', '', '{}'), ('a3', 'u1', 'b', 'c1', 'yellow', 'q3', '', '{}')"
    ).run();
    await core.prepare("UPDATE reader_annotations SET deleted_at = '2026-01-01' WHERE id = 'a3'").run();
    await pv(adb, { id: 'g1', day: today, page: 'post:1', vid: 'gA', sid: 'gs1', user: 'u1', roles: '["student"]' });
    await pv(adb, { id: 'g2', day: today, page: 'post:1', vid: 'gB', sid: 'gs2', user: 'u2', roles: '["student"]' });
  });

  it('users 列表带 notes / annotations（删除的不计）', async () => {
    const today = todayKey();
    const d0 = shiftDay(today, -6);
    const res = await users({
      env, request: req(`/api/admin/analytics/users?from=${d0}&to=${today}`, adminToken),
      params: {}, waitUntil: () => {},
    });
    expect(res.status).toBe(200);
    const data = await res.json();
    const byId = new Map(data.data.rows.map((r) => [r.user_id, r]));
    expect(byId.get('u1')).toMatchObject({ notes: 2, annotations: 2 });
    expect(byId.get('u2')).toMatchObject({ notes: 0, annotations: 0 });
  });

  it('userOne 的 user 对象同样补充计数', async () => {
    const res = await userOne({
      env, request: req('/api/admin/analytics/users/u1', adminToken),
      params: { id: 'u1' }, waitUntil: () => {},
    });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.data.user).toMatchObject({ notes: 2, annotations: 2 });
  });

  it('核心库无表时置 0 且接口仍 200', async () => {
    await seedCore(); // 仅 001：无 notes/annotations 表
    const today = todayKey();
    const d0 = shiftDay(today, -6);
    await core.prepare(
      "INSERT INTO users (id, email, nickname, password_hash, salt, roles) VALUES ('u9', 'u9@x.c', 'U9', 'h', 's', '[\"student\"]')"
    ).run();
    await pv(adb, { id: 'g9', day: today, page: 'post:1', vid: 'gZ', sid: 'gs9', user: 'u9', roles: '["student"]' });
    const res = await users({
      env, request: req(`/api/admin/analytics/users?from=${d0}&to=${today}`, adminToken),
      params: {}, waitUntil: () => {},
    });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.data.rows.find((r) => r.user_id === 'u9')).toMatchObject({ notes: 0, annotations: 0 });
  });
});

describe('9) export pages 与新口径一致', () => {
  beforeEach(async () => {
    await seedCore();
    const today = todayKey();
    const t0 = noon(today);
    await pv(adb, { id: 'x1', day: today, page: 'post:20', prev: 'blog', vid: 'xA', sid: 'xs1', ms: 5000, ts: t0 });
    await pv(adb, { id: 'x2', day: today, page: 'post:21', prev: 'post:20', vid: 'xA', sid: 'xs1', ms: 20000, ts: t0 + 1000 });
    await pv(adb, { id: 'x3', day: today, page: 'post:22', vid: 'xB', sid: 'xs2', ms: 3000, ts: t0 + 2000 });
  });

  it('CSV 含 bounce 列，exits/bounce 不恒为 0', async () => {
    const today = todayKey();
    const res = await exportCsv({
      env, request: req(`/api/admin/analytics/export?from=${today}&to=${today}&type=pages`, adminToken),
      params: {}, waitUntil: () => {},
    });
    expect(res.status).toBe(200);
    const lines = (await res.text()).trim().split('\n');
    expect(lines[0]).toBe('page_id,pv,uv,entries,exits,bounce_pv,bounce_rate,avg_engaged_ms,read_end_rate,login_pv');
    const idx = Object.fromEntries(lines[0].split(',').map((h, i) => [h, i]));
    const byId = new Map(lines.slice(1).map((l) => {
      const c = l.split(',');
      return [c[idx.page_id], c];
    }));
    expect(Number(byId.get('post:20')[idx.entries])).toBe(1);
    expect(Number(byId.get('post:21')[idx.exits])).toBe(1);
    expect(Number(byId.get('post:22')[idx.bounce_pv])).toBe(1);
    expect(byId.get('post:22')[idx.bounce_rate]).toBe('1.0000');
  });
});
