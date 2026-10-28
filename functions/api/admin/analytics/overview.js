import {
  requireAdmin, parseRange, splitRange, adminOk, jsonError, cachedGet,
  ensureRollups, buildSegWhere, countSignups, rangeDays, shiftDay, retentionExactOk,
} from '../../../_utils/rollup.js';

async function computeKpis(adb, from, to, seg, admins) {
  const { sql: segSql, params: segParams } = buildSegWhere(seg, admins, 'e');
  const hasSeg = Object.keys(seg).length > 0;

  let pv = 0, sessions = 0, bounce = 0, ems = 0, epv = 0, readEnd = 0, loginPv = 0, users = 0;
  let uv = 0, newVisitors = 0;
  let source = 'raw';

  if (!hasSeg) {
    const { archived, live } = splitRange(from, to);
    if (archived) {
      const row = await adb.prepare(
        `SELECT COALESCE(SUM(pv),0) AS pv, COALESCE(SUM(uv),0) AS uv,
          COALESCE(SUM(sessions),0) AS sessions, COALESCE(SUM(new_visitors),0) AS nv,
          COALESCE(SUM(bounce_sessions),0) AS bounce,
          COALESCE(SUM(engaged_ms_sum),0) AS ems, COALESCE(SUM(engaged_pv),0) AS epv,
          COALESCE(SUM(read_end_pv),0) AS readend, COALESCE(SUM(login_pv),0) AS loginpv,
          COALESCE(SUM(active_users),0) AS users
         FROM daily_site WHERE day >= ? AND day <= ?`
      ).bind(archived.from, archived.to).first();
      // daily_* 本来就排除 is_admin（§7.2 口径）；admins=1 时管理员流量只来自实时部分。
      pv += row.pv; sessions += row.sessions; bounce += row.bounce;
      ems += row.ems; epv += row.epv; readEnd += row.readend; loginPv += row.loginpv;
      newVisitors += row.nv;
      if (!live) {
        uv = retentionExactOk(from, to)
          ? await exactUv(adb, from, to, seg, admins)
          : row.uv;
        users += row.users;
        source = 'rollup';
        return pack(pv, uv, sessions, newVisitors, bounce, ems, epv, readEnd, loginPv, users, source);
      }
      // 有实时部分：UV 在保留期内整段精确去重，否则汇总相加（近似）
      const exactRange = retentionExactOk(from, to);
      if (!exactRange) uv += row.uv;
      users += row.users;
      source = 'rollup+live';
    }
  }

  // 实时部分（或有分群筛选时的整段）：走 events
  const lo = hasSeg ? from : (splitRange(from, to).live || { from, to }).from;
  const liveRow = await adb.prepare(
    `SELECT COUNT(*) AS pv, COUNT(DISTINCT e.visitor_id) AS uv,
      COUNT(DISTINCT e.session_id) AS sessions,
      COALESCE(SUM(COALESCE(e.engaged_ms, 0)), 0) AS ems,
      SUM(CASE WHEN COALESCE(e.engaged_ms, 0) > 0 THEN 1 ELSE 0 END) AS epv,
      SUM(CASE WHEN e.read_end = 1 THEN 1 ELSE 0 END) AS readend,
      SUM(CASE WHEN e.user_id IS NOT NULL THEN 1 ELSE 0 END) AS loginpv,
      COUNT(DISTINCT e.user_id) AS users
     FROM events e
     WHERE e.type = 'pageview' AND e.day >= ? AND e.day <= ?${segSql}`
  ).bind(lo, to, ...segParams).first();
  pv += liveRow.pv; sessions += liveRow.sessions;
  ems += liveRow.ems; epv += liveRow.epv; readEnd += liveRow.readend;
  loginPv += liveRow.loginpv; users += liveRow.users;

  const bounceRow = await adb.prepare(
    `SELECT COUNT(*) AS c FROM (
      SELECT e.session_id FROM events e
      WHERE e.type = 'pageview' AND e.day >= ? AND e.day <= ?${segSql}
      GROUP BY e.session_id HAVING COUNT(*) = 1 AND COALESCE(MAX(e.engaged_ms), 0) < 10000)`
  ).bind(lo, to, ...segParams).first();
  bounce += bounceRow.c;

  if (hasSeg || retentionExactOk(from, to)) {
    // 整段精确去重（分群/保留期内的短区间）
    const full = await adb.prepare(
      `SELECT COUNT(DISTINCT e.visitor_id) AS uv FROM events e
       WHERE e.type = 'pageview' AND e.day >= ? AND e.day <= ?${segSql}`
    ).bind(from, to, ...segParams).first();
    uv = full.uv;
    const nvRow = hasSeg
      ? await adb.prepare(
        `SELECT COUNT(DISTINCT e.visitor_id) AS c FROM events e
         WHERE e.type = 'pageview' AND e.day >= ? AND e.day <= ?${segSql}
         AND NOT EXISTS (SELECT 1 FROM events x WHERE x.type = 'pageview'
           AND x.visitor_id = e.visitor_id AND x.day < ?)`
      ).bind(from, to, ...segParams, from).first()
      : await adb.prepare(
        'SELECT COUNT(*) AS c FROM visitors WHERE first_day >= ? AND first_day <= ?'
      ).bind(from, to).first();
    // visitors 表按整段直接计数（含归档部分），直接赋值；累加会把归档计两次
    newVisitors = nvRow.c;
    if (!hasSeg) source = splitRange(from, to).archived ? 'rollup+live' : 'raw';
    else source = 'raw';
  } else {
    uv += liveRow.uv;
    const nvRow = await adb.prepare(
      'SELECT COUNT(*) AS c FROM visitors WHERE first_day >= ? AND first_day <= ?'
    ).bind(lo, to).first();
    newVisitors += nvRow.c;
  }

  return pack(pv, uv, sessions, newVisitors, bounce, ems, epv, readEnd, loginPv, users, source);
}

// ≤90 天整段精确 UV（无分群、纯归档区间用；汇总表 UV 相加会重复）
async function exactUv(adb, from, to, seg, admins) {
  const { sql: segSql, params: segParams } = buildSegWhere(seg, admins, 'e');
  const row = await adb.prepare(
    `SELECT COUNT(DISTINCT e.visitor_id) AS uv FROM events e
     WHERE e.type = 'pageview' AND e.day >= ? AND e.day <= ?${segSql}`
  ).bind(from, to, ...segParams).first();
  return row.uv;
}

function pack(pv, uv, sessions, newVisitors, bounce, ems, epv, readEnd, loginPv, users, source) {
  return {
    pv, uv, sessions, new_visitors: newVisitors,
    bounce_rate: sessions ? bounce / sessions : 0,
    avg_engaged_ms: epv ? Math.round(ems / epv) : 0,
    read_end_rate: pv ? readEnd / pv : 0,
    login_pv_share: pv ? loginPv / pv : 0,
    active_users: users, source,
  };
}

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

      let pending = 0;
      if (!r.hasSeg) {
        const ensured = await ensureRollups(env, r.from, r.to);
        pending = ensured.pendingDays;
      }

      const kpis = await computeKpis(adb, r.from, r.to, r.seg, r.admins);
      const data = { ...kpis };
      delete data.source;
      if (r.compare) {
        const len = rangeDays(r.from, r.to) + 1;
        const pTo = shiftDay(r.from, -1);
        const pFrom = shiftDay(pTo, -(len - 1));
        const prev = await computeKpis(adb, pFrom, pTo, r.seg, r.admins);
        delete prev.source;
        data.previous = prev;
      }
      data.signups = await countSignups(env, r.from, r.to);
      return adminOk(data, {
        from: r.from, to: r.to, source: kpis.source, pending_rollup_days: pending,
      });
    } catch (err) {
      console.error(err);
      return jsonError(500, 'Internal server error');
    }
  });
}
