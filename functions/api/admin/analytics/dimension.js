import {
  requireAdmin, parseRange, splitRange, adminOk, jsonError, cachedGet,
  ensureRollups, buildSegWhere, rangeDays, retentionExactOk,
} from '../../../_utils/rollup.js';
import { isValidPageId } from '../../../_utils/analytics.js';

const DIMS = new Set([
  'country', 'region', 'device', 'os', 'browser', 'in_app', 'lang', 'screen',
  'ref_type', 'ref_host', 'utm_source', 'utm_campaign', 'login', 'role', 'visitor_type',
  'engaged_bucket',
]);

const PLAIN_COLS = {
  country: 'country', region: 'region', device: 'device', os: 'os',
  browser: 'browser', in_app: 'in_app', lang: 'lang', screen: 'screen',
  ref_type: 'ref_type', ref_host: 'ref_host',
  utm_source: 'utm_source', utm_campaign: 'utm_campaign',
};

export async function onRequestGet(context) {
  const { env, request } = context;
  return cachedGet(context, async () => {
    try {
      const adb = env && env.ANALYTICS_DB;
      if (!adb) return jsonError(500, 'ANALYTICS_DB missing');
      const { errorRes } = await requireAdmin(context);
      if (errorRes) return errorRes;
      const p = new URL(request.url).searchParams;
      const r = parseRange(p);
      if (r.error) return jsonError(400, r.error);
      const dim = p.get('dim') || '';
      if (!DIMS.has(dim)) return jsonError(400, 'invalid dim');
      // 单页详情：page_id 过滤强制走 events 原始查询（不受 daily_* 影响），范围 ≤90 天
      const pageId = p.get('page_id') || '';
      if (pageId && !isValidPageId(pageId)) return jsonError(400, 'invalid page_id');
      if (pageId && rangeDays(r.from, r.to) > 90) {
        return jsonError(400, 'page_id requires range within 90 days');
      }
      // 有效阅读时长分桶只允许原始查询（daily_dim 无此口径），范围 ≤90 天
      if (dim === 'engaged_bucket' && rangeDays(r.from, r.to) > 90) {
        return jsonError(400, 'engaged_bucket requires range within 90 days');
      }
      const forceRaw = !!pageId || dim === 'engaged_bucket';

      let pending = 0;
      if (!r.hasSeg && !forceRaw) {
        pending = (await ensureRollups(env, r.from, r.to)).pendingDays;
      }

      const map = new Map();
      const add = (value, pv, uv, sessions, replace = false) => {
        const v = value == null || value === '' ? '(none)' : String(value);
        const cur = map.get(v) || { value: v, pv: 0, uv: 0, sessions: 0 };
        if (replace) {
          cur.pv = pv; cur.uv = uv; cur.sessions = sessions;
        } else {
          cur.pv += pv; cur.uv += uv; cur.sessions += sessions;
        }
        map.set(v, cur);
      };
      let source = 'raw';

      if (!r.hasSeg && !forceRaw && retentionExactOk(r.from, r.to)) {
        // 无分群且整段在保留期内：直接对 events 做整段聚合，UV 精确去重
        for (const row of await liveDimRows(adb, dim, r.from, r.to, r.admins, null, [])) {
          add(row.value, row.pv, row.uv, row.sessions, true);
        }
        source = 'raw';
      } else if (!r.hasSeg && !forceRaw) {
        const { archived, live } = splitRange(r.from, r.to);
        if (archived) {
          const res = await adb.prepare(
            `SELECT value, SUM(pv) AS pv, SUM(uv) AS uv, SUM(sessions) AS sessions
             FROM daily_dim WHERE dim = ? AND day >= ? AND day <= ? GROUP BY value`
          ).bind(dim, archived.from, archived.to).all();
          for (const row of res.results || []) add(row.value, row.pv, row.uv, row.sessions);
          source = live ? 'rollup+live' : 'rollup';
        }
        if (live) {
          for (const row of await liveDimRows(adb, dim, live.from, live.to, r.admins, null, [])) {
            add(row.value, row.pv, row.uv, row.sessions);
          }
          if (!archived) source = 'raw';
        }
      } else {
        let { sql: segSql, params: segParams } = buildSegWhere(r.seg, r.admins, 'e');
        if (pageId) {
          segSql += ' AND e.page_id = ?';
          segParams = [...segParams, pageId];
        }
        for (const row of await liveDimRows(adb, dim, r.from, r.to, r.admins, segSql, segParams)) {
          add(row.value, row.pv, row.uv, row.sessions, true);
        }
        source = 'raw';
      }

      const rows = [...map.values()].sort((a, b) => b.pv - a.pv);
      return adminOk({ dim, rows }, {
        from: r.from, to: r.to, source, pending_rollup_days: pending,
      });
    } catch (err) {
      console.error(err);
      return jsonError(500, 'Internal server error');
    }
  });
}

// 实时维度聚合，与 rollupDay 同口径（role 展开 + anon；visitor_type join visitors）
async function liveDimRows(adb, dim, from, to, admins, segSql, segParams) {
  const adminSql = admins ? '' : ' AND e.is_admin = 0';
  const base = `FROM events e WHERE e.type = 'pageview' AND e.day >= ? AND e.day <= ?${adminSql}${segSql || ''}`;
  const out = [];
  if (PLAIN_COLS[dim]) {
    const col = PLAIN_COLS[dim];
    const res = await adb.prepare(
      `SELECT COALESCE(e.${col}, '') AS value, COUNT(*) AS pv,
        COUNT(DISTINCT e.visitor_id) AS uv, COUNT(DISTINCT e.session_id) AS sessions
       ${base} GROUP BY 1`
    ).bind(from, to, ...segParams).all();
    out.push(...(res.results || []));
  } else if (dim === 'login') {
    const res = await adb.prepare(
      `SELECT CASE WHEN e.user_id IS NOT NULL THEN 'user' ELSE 'anon' END AS value,
        COUNT(*) AS pv, COUNT(DISTINCT e.visitor_id) AS uv, COUNT(DISTINCT e.session_id) AS sessions
       ${base} GROUP BY 1`
    ).bind(from, to, ...segParams).all();
    out.push(...(res.results || []));
  } else if (dim === 'role') {
    const withRoles = await adb.prepare(
      `SELECT j.value AS value, COUNT(*) AS pv,
        COUNT(DISTINCT e.visitor_id) AS uv, COUNT(DISTINCT e.session_id) AS sessions
       FROM events e, json_each(e.roles) j
       WHERE e.type = 'pageview' AND e.day >= ? AND e.day <= ?${adminSql}${segSql || ''}
       GROUP BY 1`
    ).bind(from, to, ...segParams).all();
    out.push(...(withRoles.results || []));
    const anon = await adb.prepare(
      `SELECT 'anon' AS value, COUNT(*) AS pv,
        COUNT(DISTINCT e.visitor_id) AS uv, COUNT(DISTINCT e.session_id) AS sessions
       ${base} AND e.roles IS NULL`
    ).bind(from, to, ...segParams).all();
    out.push(...(anon.results || []).filter((row) => row.pv > 0));
  } else if (dim === 'visitor_type') {
    const res = await adb.prepare(
      `SELECT CASE WHEN v.first_day = ? THEN 'new'
          WHEN v.active_days >= 4 THEN 'regular' ELSE 'returning' END AS value,
        COUNT(*) AS pv, COUNT(DISTINCT e.visitor_id) AS uv, COUNT(DISTINCT e.session_id) AS sessions
       FROM events e JOIN visitors v ON v.visitor_id = e.visitor_id
       WHERE e.type = 'pageview' AND e.day >= ? AND e.day <= ?${adminSql}${segSql || ''}
       GROUP BY 1`
    ).bind(from, from, to, ...segParams).all();
    out.push(...(res.results || []));
  } else if (dim === 'engaged_bucket') {
    // 有效阅读时长分桶：NULL（未回写）归入 <10s；只允许原始查询
    const res = await adb.prepare(
      `SELECT CASE
          WHEN COALESCE(e.engaged_ms, 0) < 10000 THEN '<10s'
          WHEN COALESCE(e.engaged_ms, 0) < 30000 THEN '10-30s'
          WHEN COALESCE(e.engaged_ms, 0) < 60000 THEN '30-60s'
          WHEN COALESCE(e.engaged_ms, 0) < 180000 THEN '1-3m'
          WHEN COALESCE(e.engaged_ms, 0) < 600000 THEN '3-10m'
          ELSE '>=10m' END AS value,
        COUNT(*) AS pv,
        COUNT(DISTINCT e.visitor_id) AS uv, COUNT(DISTINCT e.session_id) AS sessions
       ${base} GROUP BY 1`
    ).bind(from, to, ...segParams).all();
    out.push(...(res.results || []));
  }
  return out;
}
