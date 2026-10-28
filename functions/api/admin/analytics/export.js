import {
  requireAdmin, parseRange, splitRange, jsonError, clampLimit,
  ensureRollups, buildSegWhere, piiAllowed, writeAudit,
  fetchUsersActivity, rangeDays, retentionExactOk,
} from '../../../_utils/rollup.js';

// GET /api/admin/analytics/export?type=pages|dimension|users → text/csv。
// users 走 PII 白名单与审计（§9）。
export async function onRequestGet(context) {
  try {
    const { env, request } = context;
    const adb = env && env.ANALYTICS_DB;
    if (!adb) return jsonError(500, 'ANALYTICS_DB missing');
    const { auth, errorRes } = await requireAdmin(context);
    if (errorRes) return errorRes;
    const p = new URL(request.url).searchParams;
    const r = parseRange(p);
    if (r.error) return jsonError(400, r.error);
    const type = p.get('type') || '';
    if (!['pages', 'dimension', 'users'].includes(type)) {
      return jsonError(400, 'invalid type');
    }

    if (type === 'users') {
      if (!piiAllowed(env, auth.payload.sub)) {
        return jsonError(403, 'PII access not allowed');
      }
      if (rangeDays(r.from, r.to) > 90) {
        return jsonError(400, 'users requires range within 90 days');
      }
      const { rows } = await fetchUsersActivity(adb, env.DB, r.from, r.to, {
        sort: p.get('sort') || 'pv', limit: clampLimit(p.get('limit'), 2000, 2000), offset: 0,
        includeAdmins: !!r.admins,
      });
      await writeAudit(env, auth.payload.sub, 'export_users',
        JSON.stringify({ from: r.from, to: r.to, rows: rows.length }));
      return csv(`analytics-users-${r.from}-${r.to}.csv`,
        ['user_id', 'nickname', 'registered', 'pv', 'days', 'engaged_ms', 'pages', 'last_day', 'notes', 'annotations'],
        rows.map((row) => [row.user_id, row.nickname || '', row.registered || '',
          row.pv, row.days, row.engaged_ms, row.pages, row.last_day,
          row.notes || 0, row.annotations || 0]));
    }

    let pending = 0;
    if (!r.hasSeg) {
      pending = (await ensureRollups(env, r.from, r.to)).pendingDays;
    }
    void pending;

    if (type === 'pages') {
      const kind = p.get('kind') || 'all';
      if (!['all', 'post', 'ch', 'page'].includes(kind)) return jsonError(400, 'invalid kind');
      const rows = await pagesRows(adb, r, kind);
      return csv(`analytics-pages-${r.from}-${r.to}.csv`,
        ['page_id', 'pv', 'uv', 'entries', 'exits', 'bounce_pv', 'bounce_rate', 'avg_engaged_ms', 'read_end_rate', 'login_pv'],
        rows.map((row) => [row.page_id, row.pv, row.uv, row.entries, row.exits,
          row.bounce_pv || 0,
          row.pv ? (row.bounce_pv / row.pv).toFixed(4) : '0',
          row.engaged_pv ? Math.round(row.engaged_ms_sum / row.engaged_pv) : 0,
          row.pv ? (row.read_end_pv / row.pv).toFixed(4) : '0', row.login_pv]));
    }

    // type === 'dimension'
    const dim = p.get('dim') || '';
    const { rows } = await dimensionRows(adb, r, dim);
    if (!rows) return jsonError(400, 'invalid dim');
    return csv(`analytics-dimension-${dim}-${r.from}-${r.to}.csv`,
      ['value', 'pv', 'uv', 'sessions'],
      rows.map((row) => [row.value, row.pv, row.uv, row.sessions]));
  } catch (err) {
    console.error(err);
    return jsonError(500, 'Internal server error');
  }
}

function csv(filename, header, lines) {
  const esc = (v) => {
    const s = String(v == null ? '' : v);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const body = [header.map(esc).join(',')]
    .concat(lines.map((cols) => cols.map(esc).join(','))).join('\n') + '\n';
  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
    },
  });
}

async function pagesRows(adb, r, kind) {
  const kindSql = kind === 'all' ? '' :
    (kind === 'page' ? "page_id LIKE 'page:%'" : `page_id LIKE '${kind}:%'`);
  const map = new Map();
  const touch = (pageId) => {
    let row = map.get(pageId);
    if (!row) {
      row = {
        page_id: pageId, pv: 0, uv: 0, entries: 0, exits: 0,
        engaged_ms_sum: 0, engaged_pv: 0, read_end_pv: 0, login_pv: 0,
        bounce_pv: 0,
      };
      map.set(pageId, row);
    }
    return row;
  };
  const add = (t, row) => {
    t.pv += row.pv; t.uv += row.uv; t.entries += row.entries; t.exits += row.exits;
    t.engaged_ms_sum += row.ems; t.engaged_pv += row.epv;
    t.read_end_pv += row.readend; t.login_pv += row.loginpv;
  };
  const { sql: segSql, params: segParams } = buildSegWhere(r.seg, r.admins, 'e');
  if (!r.hasSeg) {
    const { archived, live } = splitRange(r.from, r.to);
    if (archived) {
      const res = await adb.prepare(
        `SELECT page_id, SUM(pv) AS pv, SUM(uv) AS uv, SUM(entries) AS entries,
          SUM(exits) AS exits, SUM(engaged_ms_sum) AS ems, SUM(engaged_pv) AS epv,
          SUM(read_end_pv) AS readend, SUM(login_pv) AS loginpv
         FROM daily_page WHERE day >= ? AND day <= ?${kindSql ? ' AND ' + kindSql : ''} GROUP BY page_id`
      ).bind(archived.from, archived.to).all();
      for (const row of res.results || []) add(touch(row.page_id), row);
    }
    if (live) {
      for (const row of await liveWindowRows(adb, live.from, live.to, r.admins, kindSql, null, [])) {
        add(touch(row.page_id), row);
      }
    }
    // 无分群且整段在保留期内：精确 UV 覆盖汇总近似值
    if (retentionExactOk(r.from, r.to)) {
      const adminSql = r.admins ? '' : ' AND e.is_admin = 0';
      const kind = kindSql ? ' AND e.' + kindSql : '';
      const res = await adb.prepare(
        `SELECT e.page_id AS page_id, COUNT(DISTINCT e.visitor_id) AS uv
         FROM events e
         WHERE e.type = 'pageview' AND e.day >= ? AND e.day <= ?${adminSql}${kind}
         GROUP BY e.page_id`
      ).bind(r.from, r.to).all();
      for (const row of res.results || []) {
        const t = map.get(row.page_id);
        if (t) t.uv = row.uv;
      }
    }
  } else {
    for (const row of await liveWindowRows(adb, r.from, r.to, r.admins, kindSql, segSql, segParams)) {
      add(touch(row.page_id), row);
    }
  }
  // 跳出 PV：一次额外查询按 page_id 聚合
  {
    const adminSql = r.admins ? '' : ' AND e.is_admin = 0';
    const kind = kindSql ? ' AND e.' + kindSql : '';
    const res = await adb.prepare(
      `SELECT x.page_id AS page_id,
         SUM(CASE WHEN x.cnt = 1 AND COALESCE(x.engaged_ms, 0) < 10000 THEN 1 ELSE 0 END) AS bounce_pv
       FROM (
         SELECT e.page_id, e.engaged_ms,
           COUNT(*) OVER (PARTITION BY e.session_id) AS cnt
         FROM events e
         WHERE e.type = 'pageview' AND e.day >= ? AND e.day <= ?${adminSql}${kind}${segSql || ''}
       ) x
       GROUP BY x.page_id`
    ).bind(r.from, r.to, ...segParams).all();
    for (const row of res.results || []) {
      const t = map.get(row.page_id);
      if (t) t.bounce_pv = row.bounce_pv;
    }
  }
  return [...map.values()].sort((a, b) => b.pv - a.pv).slice(0, 2000);
}

// 入口/出口与 rollupDay 同口径：会话内按 (ts, id) 排序的首末页（窗口函数）
async function liveWindowRows(adb, from, to, admins, kindSql, segSql, segParams) {
  const adminSql = admins ? '' : ' AND e.is_admin = 0';
  const kind = kindSql ? ' AND e.' + kindSql : '';
  const res = await adb.prepare(
    `SELECT x.page_id AS page_id, COUNT(*) AS pv, COUNT(DISTINCT x.visitor_id) AS uv,
      SUM(CASE WHEN x.rn_first = 1 THEN 1 ELSE 0 END) AS entries,
      SUM(CASE WHEN x.rn_last = 1 THEN 1 ELSE 0 END) AS exits,
      COALESCE(SUM(COALESCE(x.engaged_ms, 0)), 0) AS ems,
      SUM(CASE WHEN COALESCE(x.engaged_ms, 0) > 0 THEN 1 ELSE 0 END) AS epv,
      SUM(CASE WHEN x.read_end = 1 THEN 1 ELSE 0 END) AS readend,
      SUM(CASE WHEN x.user_id IS NOT NULL THEN 1 ELSE 0 END) AS loginpv
     FROM (
       SELECT e.page_id, e.visitor_id, e.engaged_ms, e.read_end, e.user_id,
         ROW_NUMBER() OVER (PARTITION BY e.session_id ORDER BY e.ts, e.id) AS rn_first,
         ROW_NUMBER() OVER (PARTITION BY e.session_id ORDER BY e.ts DESC, e.id DESC) AS rn_last
       FROM events e
       WHERE e.type = 'pageview' AND e.day >= ? AND e.day <= ?${adminSql}${kind}${segSql || ''}
     ) x
     GROUP BY x.page_id`
  ).bind(from, to, ...segParams).all();
  return res.results || [];
}

const DIM_COLS = {
  country: 'country', region: 'region', device: 'device', os: 'os',
  browser: 'browser', in_app: 'in_app', lang: 'lang', screen: 'screen',
  ref_type: 'ref_type', ref_host: 'ref_host',
  utm_source: 'utm_source', utm_campaign: 'utm_campaign',
};

async function dimensionRows(adb, r, dim) {
  if (!DIM_COLS[dim] && dim !== 'login' && dim !== 'role' && dim !== 'visitor_type') {
    return { rows: null };
  }
  const map = new Map();
  const add = (value, pv, uv, sessions) => {
    const v = value == null || value === '' ? '(none)' : String(value);
    const cur = map.get(v) || { value: v, pv: 0, uv: 0, sessions: 0 };
    cur.pv += pv; cur.uv += uv; cur.sessions += sessions;
    map.set(v, cur);
  };
  // 实时 SQL（role 展开 + anon；visitor_type join visitors），与 dimension 端点同口径
  const runLive = async (from, to, alias, segSql, segParams) => {
    const A = alias ? alias + '.' : ''; // 列前缀：'' 或 'e.'
    const FROM = alias ? `FROM events ${alias}` : 'FROM events';
    if (dim === 'visitor_type') {
      const res = await adb.prepare(
        `SELECT CASE WHEN v.first_day = ? THEN 'new'
            WHEN v.active_days >= 4 THEN 'regular' ELSE 'returning' END AS value,
          COUNT(*) AS pv, COUNT(DISTINCT ${A}visitor_id) AS uv, COUNT(DISTINCT ${A}session_id) AS sessions
         ${FROM} JOIN visitors v ON v.visitor_id = ${A}visitor_id
         WHERE ${A}type = 'pageview' AND ${A}day >= ? AND ${A}day <= ?${segSql} GROUP BY 1`
      ).bind(from, from, to, ...segParams).all();
      return res.results || [];
    }
    if (dim === 'role') {
      const res = await adb.prepare(
        `SELECT j.value AS value, COUNT(*) AS pv,
          COUNT(DISTINCT ${A}visitor_id) AS uv, COUNT(DISTINCT ${A}session_id) AS sessions
         FROM events ${alias || ''}, json_each(${A}roles) j
         WHERE ${A}type = 'pageview' AND ${A}day >= ? AND ${A}day <= ?${segSql} GROUP BY 1`
      ).bind(from, to, ...segParams).all();
      const rows = [...(res.results || [])];
      const anon = await adb.prepare(
        `SELECT 'anon' AS value, COUNT(*) AS pv,
          COUNT(DISTINCT ${A}visitor_id) AS uv, COUNT(DISTINCT ${A}session_id) AS sessions
         ${FROM} WHERE ${A}type = 'pageview' AND ${A}day >= ? AND ${A}day <= ?
           AND ${A}roles IS NULL${segSql}`
      ).bind(from, to, ...segParams).all();
      for (const row of anon.results || []) if (row.pv > 0) rows.push(row);
      return rows;
    }
    const expr = dim === 'login'
      ? `CASE WHEN ${A}user_id IS NOT NULL THEN 'user' ELSE 'anon' END`
      : `COALESCE(${A}${DIM_COLS[dim]}, '')`;
    const res = await adb.prepare(
      `SELECT ${expr} AS value, COUNT(*) AS pv,
        COUNT(DISTINCT ${A}visitor_id) AS uv, COUNT(DISTINCT ${A}session_id) AS sessions
       ${FROM} WHERE ${A}type = 'pageview' AND ${A}day >= ? AND ${A}day <= ?${segSql} GROUP BY 1`
    ).bind(from, to, ...segParams).all();
    return res.results || [];
  };

  if (!r.hasSeg) {
    const { archived, live } = splitRange(r.from, r.to);
    if (archived) {
      const res = await adb.prepare(
        `SELECT value, SUM(pv) AS pv, SUM(uv) AS uv, SUM(sessions) AS sessions
         FROM daily_dim WHERE dim = ? AND day >= ? AND day <= ? GROUP BY value`
      ).bind(dim, archived.from, archived.to).all();
      for (const row of res.results || []) add(row.value, row.pv, row.uv, row.sessions);
    }
    if (live) {
      const adminSql = r.admins ? '' : ' AND is_admin = 0';
      for (const row of await runLive(live.from, live.to, '', adminSql, [])) {
        add(row.value, row.pv, row.uv, row.sessions);
      }
    }
  } else {
    const { sql: segSql, params: segParams } = buildSegWhere(r.seg, r.admins, 'e');
    for (const row of await runLive(r.from, r.to, 'e', segSql, segParams)) {
      add(row.value, row.pv, row.uv, row.sessions);
    }
  }
  return { rows: [...map.values()].sort((a, b) => b.pv - a.pv).slice(0, 2000) };
}
