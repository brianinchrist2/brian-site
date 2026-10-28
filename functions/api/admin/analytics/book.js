import {
  requireAdmin, parseRange, adminOk, jsonError, cachedGet,
  buildSegWhere, rangeDays,
} from '../../../_utils/rollup.js';

// 书籍章节漏斗：需要按访客去重，走 events，范围 ≤90 天（§7.1）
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
      if (rangeDays(r.from, r.to) > 90) return jsonError(400, 'book funnel requires range within 90 days');
      const book = p.get('book') || '';
      if (!/^[a-z0-9_]{1,40}$/.test(book)) return jsonError(400, 'invalid book');

      const { sql: segSql, params: segParams } = buildSegWhere(r.seg, r.admins, 'e');
      const res = await adb.prepare(
        `SELECT e.page_id AS page_id, COUNT(*) AS pv, COUNT(DISTINCT e.visitor_id) AS uv,
          COALESCE(SUM(COALESCE(e.engaged_ms, 0)), 0) AS ems,
          SUM(CASE WHEN COALESCE(e.engaged_ms, 0) > 0 THEN 1 ELSE 0 END) AS epv,
          SUM(CASE WHEN e.read_end = 1 THEN 1 ELSE 0 END) AS readend
         FROM events e
         WHERE e.type = 'pageview' AND e.day >= ? AND e.day <= ?
           AND e.page_id LIKE ?${segSql}
         GROUP BY e.page_id ORDER BY uv DESC`
      ).bind(r.from, r.to, `ch:${book}/%`, ...segParams).all();

      const chapters = (res.results || []).map((row) => ({
        page_id: row.page_id,
        chapter: String(row.page_id).split('/').pop(),
        pv: row.pv, uv: row.uv,
        avg_engaged_ms: row.epv ? Math.round(row.ems / row.epv) : 0,
        read_end_rate: row.pv ? row.readend / row.pv : 0,
      }));
      // 留存：相对上一章 UV（按当前排序首章为基准 1.0）
      let prev = null;
      for (const c of chapters) {
        c.retention = prev == null ? 1 : (prev ? c.uv / prev : 0);
        prev = c.uv;
      }
      return adminOk({ book, chapters }, {
        from: r.from, to: r.to, source: 'raw', pending_rollup_days: 0,
      });
    } catch (err) {
      console.error(err);
      return jsonError(500, 'Internal server error');
    }
  });
}
