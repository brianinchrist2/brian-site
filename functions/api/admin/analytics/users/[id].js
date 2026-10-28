import {
  requireAdmin, adminOk, jsonError, piiAllowed, writeAudit,
  isValidDay, shiftDay, todayKey, rangeDays,
} from '../../../../_utils/rollup.js';

// 单用户近 90 天阅读轨迹（按天折叠）：需 PII 白名单 + 审计（§8.1/§9）
export async function onRequestGet(context) {
  try {
    const { env, request, params } = context;
    const adb = env && env.ANALYTICS_DB;
    if (!adb) return jsonError(500, 'ANALYTICS_DB missing');
    const { auth, errorRes } = await requireAdmin(context);
    if (errorRes) return errorRes;
    if (!piiAllowed(env, auth.payload.sub)) {
      return jsonError(403, 'PII access not allowed');
    }
    const userId = (params && params.id) || '';
    if (!userId || userId.length > 128) return jsonError(400, 'invalid id');

    const p = new URL(request.url).searchParams;
    let to = p.get('to') || todayKey();
    let from = p.get('from') || shiftDay(to, -89);
    if (!isValidDay(from) || !isValidDay(to) || to < from) {
      return jsonError(400, 'invalid from/to');
    }
    if (rangeDays(from, to) > 90) {
      return jsonError(400, 'user trajectory requires range within 90 days');
    }

    const dayRes = await adb.prepare(
      `SELECT day, COUNT(*) AS pv,
        COALESCE(SUM(COALESCE(engaged_ms, 0)), 0) AS engaged_ms,
        SUM(CASE WHEN read_end = 1 THEN 1 ELSE 0 END) AS read_end,
        COUNT(DISTINCT page_id) AS pages
       FROM events
       WHERE type = 'pageview' AND user_id = ? AND day >= ? AND day <= ?
       GROUP BY day ORDER BY day`
    ).bind(userId, from, to).all();

    const pageRes = await adb.prepare(
      `SELECT day, page_id, COUNT(*) AS pv,
        COALESCE(SUM(COALESCE(engaged_ms, 0)), 0) AS engaged_ms
       FROM events
       WHERE type = 'pageview' AND user_id = ? AND day >= ? AND day <= ?
       GROUP BY day, page_id ORDER BY day, pv DESC`
    ).bind(userId, from, to).all();
    const pagesByDay = new Map();
    for (const row of pageRes.results || []) {
      if (!pagesByDay.has(row.day)) pagesByDay.set(row.day, []);
      if (pagesByDay.get(row.day).length < 20) {
        pagesByDay.get(row.day).push({
          page_id: row.page_id, pv: row.pv, engaged_ms: row.engaged_ms,
        });
      }
    }

    const days = (dayRes.results || []).map((row) => ({
      day: row.day, pv: row.pv, engaged_ms: row.engaged_ms,
      read_end: row.read_end, pages: pagesByDay.get(row.day) || [],
    }));

    // 各书进度：ch:book/ch 按书聚合
    const bookRes = await adb.prepare(
      `SELECT substr(page_id, 4, instr(substr(page_id, 4), '/') - 1) AS book,
        COUNT(DISTINCT page_id) AS chapters, COUNT(*) AS pv,
        COALESCE(SUM(COALESCE(engaged_ms, 0)), 0) AS engaged_ms
       FROM events
       WHERE type = 'pageview' AND user_id = ? AND day >= ? AND day <= ?
         AND page_id LIKE 'ch:%/%'
       GROUP BY 1 ORDER BY pv DESC`
    ).bind(userId, from, to).all();

    let profile = null;
    try {
      if (env.DB) {
        profile = await env.DB.prepare(
          'SELECT id, nickname, created_at, roles FROM users WHERE id = ?'
        ).bind(userId).first();
      }
    } catch (err) {
      console.error(err);
    }

    // 笔记/批注计数：核心库表不存在或查询失败时置 0，不让整个接口失败
    let notes = 0;
    let annotations = 0;
    try {
      if (env.DB) {
        const nrow = await env.DB.prepare(
          'SELECT COUNT(*) AS c FROM courseware_notes WHERE user_id = ?'
        ).bind(userId).first();
        notes = (nrow && nrow.c) || 0;
      }
    } catch (err) {
      console.error(err);
      notes = 0;
    }
    try {
      if (env.DB) {
        const arow = await env.DB.prepare(
          'SELECT COUNT(*) AS c FROM reader_annotations WHERE user_id = ? AND deleted_at IS NULL'
        ).bind(userId).first();
        annotations = (arow && arow.c) || 0;
      }
    } catch (err) {
      console.error(err);
      annotations = 0;
    }

    await writeAudit(env, auth.payload.sub, 'view_user',
      JSON.stringify({ user_id: userId, from, to }));

    return adminOk({
      user: { ...(profile || { id: userId, nickname: null, created_at: null, roles: null }), notes, annotations },
      days,
      books: bookRes.results || [],
    }, {
      from, to, source: 'raw', pending_rollup_days: 0,
    });
  } catch (err) {
    console.error(err);
    return jsonError(500, 'Internal server error');
  }
}
