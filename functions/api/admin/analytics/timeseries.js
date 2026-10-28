import {
  requireAdmin, parseRange, splitRange, adminOk, jsonError, cachedGet,
  ensureRollups, buildSegWhere, eachDay, rangeDays,
} from '../../../_utils/rollup.js';
import { isValidPageId } from '../../../_utils/analytics.js';

// metric=pv,uv,sessions,engaged,read_end（可多选，逗号分隔）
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
      // 单页详情：page_id 过滤强制走 events 原始查询（不受 daily_* 影响），范围 ≤90 天
      const pageId = p.get('page_id') || '';
      if (pageId && !isValidPageId(pageId)) return jsonError(400, 'invalid page_id');
      if (pageId && rangeDays(r.from, r.to) > 90) {
        return jsonError(400, 'page_id requires range within 90 days');
      }
      const forceRaw = !!pageId;

      let pending = 0;
      if (!r.hasSeg && !forceRaw) {
        pending = (await ensureRollups(env, r.from, r.to)).pendingDays;
      }

      const days = eachDay(r.from, r.to);
      const rows = new Map(days.map((d) => [d, {
        day: d, pv: 0, uv: 0, sessions: 0,
        engaged_ms_sum: 0, engaged_pv: 0, read_end_pv: 0,
      }]));
      const touch = (d) => rows.get(d);
      let source = 'raw';

      if (!r.hasSeg && !forceRaw) {
        const { archived, live } = splitRange(r.from, r.to);
        if (archived) {
          const res = await adb.prepare(
            `SELECT day, pv, uv, sessions, engaged_ms_sum, engaged_pv, read_end_pv
             FROM daily_site WHERE day >= ? AND day <= ?`
          ).bind(archived.from, archived.to).all();
          for (const row of res.results || []) {
            const t = touch(row.day);
            if (!t) continue;
            t.pv += row.pv; t.uv += row.uv; t.sessions += row.sessions;
            t.engaged_ms_sum += row.engaged_ms_sum;
            t.engaged_pv += row.engaged_pv; t.read_end_pv += row.read_end_pv;
          }
          source = live ? 'rollup+live' : 'rollup';
        }
        if (live) {
          const res = await adb.prepare(
            `SELECT e.day AS day, COUNT(*) AS pv, COUNT(DISTINCT e.visitor_id) AS uv,
              COUNT(DISTINCT e.session_id) AS sessions,
              COALESCE(SUM(COALESCE(e.engaged_ms, 0)), 0) AS ems,
              SUM(CASE WHEN COALESCE(e.engaged_ms, 0) > 0 THEN 1 ELSE 0 END) AS epv,
              SUM(CASE WHEN e.read_end = 1 THEN 1 ELSE 0 END) AS readend
             FROM events e
             WHERE e.type = 'pageview' AND e.day >= ? AND e.day <= ?${r.admins ? '' : ' AND e.is_admin = 0'}
             GROUP BY e.day`
          ).bind(live.from, live.to).all();
          for (const row of res.results || []) {
            const t = touch(row.day);
            if (!t) continue;
            t.pv += row.pv; t.uv += row.uv; t.sessions += row.sessions;
            t.engaged_ms_sum += row.ems; t.engaged_pv += row.epv; t.read_end_pv += row.readend;
          }
          if (!archived) source = 'raw';
        }
      } else {
        let { sql: segSql, params: segParams } = buildSegWhere(r.seg, r.admins, 'e');
        if (pageId) {
          segSql += ' AND e.page_id = ?';
          segParams = [...segParams, pageId];
        }
        const res = await adb.prepare(
          `SELECT e.day AS day, COUNT(*) AS pv, COUNT(DISTINCT e.visitor_id) AS uv,
            COUNT(DISTINCT e.session_id) AS sessions,
            COALESCE(SUM(COALESCE(e.engaged_ms, 0)), 0) AS ems,
            SUM(CASE WHEN COALESCE(e.engaged_ms, 0) > 0 THEN 1 ELSE 0 END) AS epv,
            SUM(CASE WHEN e.read_end = 1 THEN 1 ELSE 0 END) AS readend
           FROM events e
           WHERE e.type = 'pageview' AND e.day >= ? AND e.day <= ?${segSql}
           GROUP BY e.day`
        ).bind(r.from, r.to, ...segParams).all();
        for (const row of res.results || []) {
          const t = touch(row.day);
          if (!t) continue;
          t.pv = row.pv; t.uv = row.uv; t.sessions = row.sessions;
          t.engaged_ms_sum = row.ems; t.engaged_pv = row.epv; t.read_end_pv = row.readend;
        }
        source = 'raw';
      }

      return adminOk({ rows: [...rows.values()], metrics: ['pv', 'uv', 'sessions', 'engaged', 'read_end'] }, {
        from: r.from, to: r.to, source, pending_rollup_days: pending,
      });
    } catch (err) {
      console.error(err);
      return jsonError(500, 'Internal server error');
    }
  });
}
