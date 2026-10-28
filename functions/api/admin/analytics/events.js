import {
  requireAdmin, parseRange, splitRange, adminOk, jsonError, cachedGet, clampLimit, clampOffset,
  ensureRollups, buildSegWhere, retentionExactOk,
} from '../../../_utils/rollup.js';
import { EVENT_NAMES } from '../../../_utils/analytics.js';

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
      const name = p.get('name') || '';
      if (name && !EVENT_NAMES.has(name)) return jsonError(400, 'invalid name');
      const limit = clampLimit(p.get('limit'), 20, 200);
      const offset = clampOffset(p.get('offset'));

      let pending = 0;
      if (!r.hasSeg) {
        pending = (await ensureRollups(env, r.from, r.to)).pendingDays;
      }

      const map = new Map();
      const add = (n, key, c, uv, replace = false) => {
        const k = n + '\u0001' + (key || '');
        const cur = map.get(k) || { name: n, ev_key: key || '', n: 0, uv: 0 };
        if (replace) {
          cur.n = c; cur.uv = uv;
        } else {
          cur.n += c; cur.uv += uv;
        }
        map.set(k, cur);
      };
      let source = 'raw';
      const nameFilter = (alias) => (name ? ` AND ${alias}name = ?` : '');
      const nameParams = name ? [name] : [];

      if (!r.hasSeg && retentionExactOk(r.from, r.to)) {
        // 无分群且整段在保留期内：直接对 events 做整段聚合，UV 精确去重
        const res = await adb.prepare(
          `SELECT name, COALESCE(ev_key, '') AS ev_key, COUNT(*) AS n,
            COUNT(DISTINCT visitor_id) AS uv
           FROM events
           WHERE type = 'event' AND day >= ? AND day <= ?${r.admins ? '' : ' AND is_admin = 0'}${nameFilter('')}
           GROUP BY name, COALESCE(ev_key, '')`
        ).bind(r.from, r.to, ...nameParams).all();
        for (const row of res.results || []) add(row.name, row.ev_key, row.n, row.uv, true);
        source = 'raw';
      } else if (!r.hasSeg) {
        const { archived, live } = splitRange(r.from, r.to);
        if (archived) {
          const res = await adb.prepare(
            `SELECT name, ev_key, SUM(n) AS n, SUM(uv) AS uv FROM daily_event
             WHERE day >= ? AND day <= ?${nameFilter('')} GROUP BY name, ev_key`
          ).bind(archived.from, archived.to, ...nameParams).all();
          for (const row of res.results || []) add(row.name, row.ev_key, row.n, row.uv);
          source = live ? 'rollup+live' : 'rollup';
        }
        if (live) {
          const res = await adb.prepare(
            `SELECT name, COALESCE(ev_key, '') AS ev_key, COUNT(*) AS n,
              COUNT(DISTINCT visitor_id) AS uv
             FROM events
             WHERE type = 'event' AND day >= ? AND day <= ?${r.admins ? '' : ' AND is_admin = 0'}${nameFilter('')}
             GROUP BY name, COALESCE(ev_key, '')`
          ).bind(live.from, live.to, ...nameParams).all();
          for (const row of res.results || []) add(row.name, row.ev_key, row.n, row.uv);
          if (!archived) source = 'raw';
        }
      } else {
        // 有分群筛选：事件行自带 login/role/device/in_app/country/region 维度，
        // 直接在事件行上过滤（lang/ref_type 事件不携带，筛之即为空——符合口径）
        const { sql: segSql, params: segParams } = buildSegWhere(r.seg, r.admins, 'e');
        const res = await adb.prepare(
          `SELECT e.name AS name, COALESCE(e.ev_key, '') AS ev_key, COUNT(*) AS n,
            COUNT(DISTINCT e.visitor_id) AS uv
           FROM events e
           WHERE e.type = 'event' AND e.day >= ? AND e.day <= ?${nameFilter('e.')}${segSql}
           GROUP BY e.name, COALESCE(e.ev_key, '')`
        ).bind(r.from, r.to, ...nameParams, ...segParams).all();
        for (const row of res.results || []) add(row.name, row.ev_key, row.n, row.uv, true);
        source = 'raw';
      }

      const rows = [...map.values()].sort((a, b) => b.n - a.n);
      return adminOk({ total: rows.length, rows: rows.slice(offset, offset + limit) }, {
        from: r.from, to: r.to, source, pending_rollup_days: pending,
      });
    } catch (err) {
      console.error(err);
      return jsonError(500, 'Internal server error');
    }
  });
}
