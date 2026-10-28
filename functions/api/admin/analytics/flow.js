import {
  requireAdmin, parseRange, adminOk, jsonError, cachedGet, clampLimit,
  buildSegWhere, rangeDays,
} from '../../../_utils/rollup.js';
import { isValidPageId } from '../../../_utils/analytics.js';

// 某页的上一页 / 下一页：走 events，范围 ≤90 天（§7.1）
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
      if (rangeDays(r.from, r.to) > 90) return jsonError(400, 'flow requires range within 90 days');
      const pageId = p.get('page_id') || '';
      if (!isValidPageId(pageId)) return jsonError(400, 'invalid page_id');
      const limit = clampLimit(p.get('limit'), 10, 50);

      const { sql: segSql, params: segParams } = buildSegWhere(r.seg, r.admins, 'e');
      const prev = await adb.prepare(
        `SELECT e.prev_page_id AS page_id, COUNT(*) AS n,
          COUNT(DISTINCT e.visitor_id) AS uv
         FROM events e
         WHERE e.type = 'pageview' AND e.day >= ? AND e.day <= ?
           AND e.page_id = ? AND e.prev_page_id IS NOT NULL${segSql}
         GROUP BY e.prev_page_id ORDER BY n DESC LIMIT ?`
      ).bind(r.from, r.to, pageId, ...segParams, limit).all();
      const next = await adb.prepare(
        `SELECT e.page_id AS page_id, COUNT(*) AS n,
          COUNT(DISTINCT e.visitor_id) AS uv
         FROM events e
         WHERE e.type = 'pageview' AND e.day >= ? AND e.day <= ?
           AND e.prev_page_id = ?${segSql}
         GROUP BY e.page_id ORDER BY n DESC LIMIT ?`
      ).bind(r.from, r.to, pageId, ...segParams, limit).all();

      return adminOk({
        page_id: pageId,
        prev: (prev.results || []).map((row) => ({ page_id: row.page_id, n: row.n, uv: row.uv })),
        next: (next.results || []).map((row) => ({ page_id: row.page_id, n: row.n, uv: row.uv })),
      }, {
        from: r.from, to: r.to, source: 'raw', pending_rollup_days: 0,
      });
    } catch (err) {
      console.error(err);
      return jsonError(500, 'Internal server error');
    }
  });
}
