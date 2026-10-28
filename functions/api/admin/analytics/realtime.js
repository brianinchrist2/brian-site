import {
  requireAdmin, adminOk, jsonError,
} from '../../../_utils/rollup.js';

// 实时：最近 5 分钟在线访客、最近 30 分钟每分钟 PV、正在看的页面、
// 最近 20 条访问（页面/省份/设备/来源，不含用户身份）。不缓存。
export async function onRequestGet(context) {
  try {
    const { env } = context;
    const adb = env && env.ANALYTICS_DB;
    if (!adb) return jsonError(500, 'ANALYTICS_DB missing');
    const { errorRes } = await requireAdmin(context);
    if (errorRes) return errorRes;

    const nowMs = Date.now();
    const adminFilter = ' AND is_admin = 0';

    const onlineRow = await adb.prepare(
      `SELECT COUNT(DISTINCT visitor_id) AS c FROM events
       WHERE type = 'pageview' AND ts > ?${adminFilter}`
    ).bind(nowMs - 5 * 60 * 1000).first();

    const perMinRes = await adb.prepare(
      `SELECT CAST((? - ts) / 60000 AS INTEGER) AS ago, COUNT(*) AS pv
       FROM events WHERE type = 'pageview' AND ts > ?${adminFilter}
       GROUP BY ago ORDER BY ago`
    ).bind(nowMs, nowMs - 30 * 60 * 1000).all();
    const perMinMap = new Map((perMinRes.results || []).map((r) => [r.ago, r.pv]));
    const per_minute = [];
    for (let i = 29; i >= 0; i--) per_minute.push({ minute_ago: i, pv: perMinMap.get(i) || 0 });

    const pagesRes = await adb.prepare(
      `SELECT page_id, COUNT(*) AS pv, COUNT(DISTINCT visitor_id) AS uv
       FROM events WHERE type = 'pageview' AND ts > ?${adminFilter}
       GROUP BY page_id ORDER BY pv DESC LIMIT 10`
    ).bind(nowMs - 30 * 60 * 1000).all();

    const recentRes = await adb.prepare(
      `SELECT ts, day, page_id, prev_page_id, country, region, device, os, browser,
         in_app, lang, ref_type, screen, engaged_ms, max_scroll, read_end
       FROM events WHERE type = 'pageview' AND ts > ?${adminFilter}
       ORDER BY ts DESC LIMIT 20`
    ).bind(nowMs - 30 * 60 * 1000).all();

    return adminOk({
      online_5m: (onlineRow && onlineRow.c) || 0,
      per_minute,
      pages: pagesRes.results || [],
      recent: recentRes.results || [],
    }, {
      from: null, to: null, source: 'raw', pending_rollup_days: 0,
    });
  } catch (err) {
    console.error(err);
    return jsonError(500, 'Internal server error');
  }
}
