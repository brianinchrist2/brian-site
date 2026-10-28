import {
  HOSTS, EVENT_NAMES, isBot, isUuid, parseUA, isValidPageId,
  normalizeLang, screenBucket, dayKey, classifyRef, rolesJson,
} from '../_utils/analytics.js';
import { verifyJWT } from '../_utils/jwt.js';
import { purgeExpired } from '../_utils/rollup.js';

const MAX_BODY = 4096;
const MAX_MS = 7_200_000; // 有效阅读时长上限 2 小时
const EN_WINDOW_MS = 6 * 3600 * 1000; // engage 只回写 6 小时内的 pageview

function noContent() {
  return new Response(null, { status: 204 });
}

function str(v, max) {
  if (typeof v !== 'string') return '';
  return v.length > max ? v.slice(0, max) : v;
}

// visitors upsert（§6 原文）：ns=1（新会话）或带 user_id 时调用
const VISITOR_UPSERT = `INSERT INTO visitors (visitor_id, first_ts, first_day, last_day, user_id,
  first_page_id, first_ref_type, first_ref_host, first_utm_source, first_utm_campaign)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(visitor_id) DO UPDATE SET
  sessions    = sessions + ?,
  active_days = active_days + (excluded.last_day > last_day),
  last_day    = MAX(last_day, excluded.last_day),
  user_id     = COALESCE(excluded.user_id, user_id)`;

export async function onRequestPost(context) {
  try {
    const { env, request } = context;
    const adb = env && env.ANALYTICS_DB;
    if (!adb) return noContent();

    // 1. Host 白名单：预览部署和本地开发直接丢弃
    let hostname = '';
    try {
      hostname = new URL(request.url).hostname.toLowerCase();
    } catch {
      return noContent();
    }
    if (!HOSTS.includes(hostname)) return noContent();

    // 2. 爬虫 / 空 UA 丢弃
    const ua = request.headers.get('user-agent') || '';
    if (isBot(ua)) return noContent();

    // 3. Content-Length 与实际体积上限
    const declared = parseInt(request.headers.get('content-length') || '', 10);
    if (Number.isFinite(declared) && declared > MAX_BODY) return noContent();
    let raw = '';
    try {
      raw = await request.text();
    } catch {
      return noContent();
    }
    if (!raw || raw.length > MAX_BODY) return noContent();
    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      return noContent();
    }
    if (!body || typeof body !== 'object') return noContent();

    // 4. 类型与字段校验
    const t = body.t;
    if (t !== 'pv' && t !== 'en' && t !== 'ev') return noContent();
    if (!isUuid(body.id) || !isUuid(body.vid)) return noContent();

    // 5. 只有 pv / ev 读 Authorization；坏 token 按匿名处理
    let userId = null;
    let rolesText = null;
    let isAdmin = 0;
    if (t === 'pv' || t === 'ev') {
      const ah = request.headers.get('authorization') || '';
      if (ah.startsWith('Bearer ')) {
        try {
          const payload = await verifyJWT(ah.slice(7).trim(), env.JWT_SECRET);
          if (payload && typeof payload.sub === 'string' && payload.sub) {
            userId = payload.sub;
            rolesText = rolesJson(payload);
            if (Array.isArray(payload.roles) && payload.roles.includes('admin')) isAdmin = 1;
          }
        } catch {
          // 按匿名处理
        }
      }
    }

    // 6. 富化
    const nowMs = Date.now();
    const day = dayKey(nowMs);
    const cf = request.cf || {};
    const country = typeof cf.country === 'string' && cf.country ? cf.country.slice(0, 8) : null;
    const region = typeof cf.regionCode === 'string' && cf.regionCode ? cf.regionCode.slice(0, 16) : null;
    const d = parseUA(ua);

    try {
      if (t === 'pv') {
        if (!isUuid(body.sid)) return noContent();
        const pageId = body.p;
        if (!isValidPageId(pageId)) return noContent();
        const pp = isValidPageId(body.pp) ? body.pp : null;
        const refHost = str(body.rh, 120).toLowerCase() || null;
        const refType = classifyRef({ prevPageId: pp, refHost, inApp: d.in_app });
        const ns = body.ns === 1 || body.ns === true ? 1 : 0;
        const lang = normalizeLang(str(body.lg, 32)) || null;
        const screen = screenBucket(body.sw) || null;

        await adb.prepare(
          `INSERT OR IGNORE INTO events (id, type, ts, day, page_id, prev_page_id, visitor_id, session_id,
            is_new_session, user_id, roles, is_admin, ref_type, ref_host, utm_source, utm_medium, utm_campaign,
            country, region, device, os, browser, in_app, lang, screen)
           VALUES (?, 'pageview', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          body.id, nowMs, day, pageId, pp, body.vid, body.sid, ns, userId, rolesText, isAdmin,
          refType, refHost, str(body.us, 40) || null, str(body.um, 40) || null, str(body.uc, 40) || null,
          country, region, d.device, d.os, d.browser, d.in_app || null, lang, screen
        ).run();

        if (ns === 1 || userId) {
          await adb.prepare(VISITOR_UPSERT).bind(
            body.vid, nowMs, day, day, userId, pageId, refType, refHost,
            str(body.us, 40) || null, str(body.uc, 40) || null, ns
          ).run();
        }
      } else if (t === 'en') {
        const ms = Number(body.ms);
        const sc = Number(body.sc);
        if (!Number.isFinite(ms) || ms < 0 || ms > MAX_MS) return noContent();
        if (!Number.isFinite(sc) || sc < 0 || sc > 100) return noContent();
        const end = body.end === 1 ? 1 : 0;
        // visitor_id 必须吻合，别人拿到 pv_id 也改不了；只回写 6 小时内的行，取最大值
        await adb.prepare(
          `UPDATE events SET engaged_ms = MAX(COALESCE(engaged_ms, 0), ?),
            max_scroll = MAX(COALESCE(max_scroll, 0), ?), read_end = MAX(read_end, ?)
           WHERE id = ? AND visitor_id = ? AND type = 'pageview' AND ts > ?`
        ).bind(ms, sc, end, body.id, body.vid, nowMs - EN_WINDOW_MS).run();
      } else {
        // t === 'ev'
        if (!isUuid(body.sid)) return noContent();
        if (typeof body.n !== 'string' || !EVENT_NAMES.has(body.n)) return noContent();
        if (!isValidPageId(body.p)) return noContent();
        const pvId = body.pv == null ? null : body.pv;
        if (pvId !== null && !isUuid(pvId)) return noContent();
        // search 词截断 40 字，其余事件键 ≤ 80
        const keyMax = body.n === 'search' ? 40 : 80;
        const evKey = str(body.k, keyMax) || null;

        await adb.prepare(
          `INSERT OR IGNORE INTO events (id, type, name, ev_key, pv_id, ts, day, page_id, visitor_id, session_id,
            user_id, roles, is_admin, country, region, device, os, browser, in_app)
           VALUES (?, 'event', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          body.id, body.n, evKey, pvId, nowMs, day, body.p, body.vid, body.sid,
          userId, rolesText, isAdmin, country, region, d.device, d.os, d.browser, d.in_app || null
        ).run();
      }
    } catch (err) {
      console.error(err);
      return noContent();
    }

    // 8. 1/200 概率清理过期数据（测试环境不触发，保证单测确定性）
    try {
      if (env.ENVIRONMENT !== 'test' && Math.random() < 1 / 200 && context.waitUntil) {
        context.waitUntil(purgeExpired(env));
      }
    } catch {
      // 忽略
    }
    return noContent();
  } catch (err) {
    console.error(err);
    return noContent();
  }
}
