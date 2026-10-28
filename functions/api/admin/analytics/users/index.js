import {
  requireAdmin, parseRange, adminOk, jsonError, piiAllowed, writeAudit,
  clampLimit, clampOffset, fetchUsersActivity, rangeDays,
} from '../../../../_utils/rollup.js';

// 注册用户活跃列表：需 ANALYTICS_PII_ADMINS 白名单，每次访问写审计（§8.1/§9）
export async function onRequestGet(context) {
  try {
    const { env, request } = context;
    const adb = env && env.ANALYTICS_DB;
    if (!adb) return jsonError(500, 'ANALYTICS_DB missing');
    const { auth, errorRes } = await requireAdmin(context);
    if (errorRes) return errorRes;
    if (!piiAllowed(env, auth.payload.sub)) {
      return jsonError(403, 'PII access not allowed');
    }
    const p = new URL(request.url).searchParams;
    const r = parseRange(p);
    if (r.error) return jsonError(400, r.error);
    if (rangeDays(r.from, r.to) > 90) {
      return jsonError(400, 'users requires range within 90 days');
    }
    const sort = ['pv', 'days', 'engaged', 'recent'].includes(p.get('sort')) ? p.get('sort') : 'pv';
    const limit = clampLimit(p.get('limit'), 20, 200);
    const offset = clampOffset(p.get('offset'));

    const { total, rows } = await fetchUsersActivity(adb, env.DB, r.from, r.to, {
      sort, limit, offset, includeAdmins: !!r.admins,
    });
    await writeAudit(env, auth.payload.sub, 'view_users',
      JSON.stringify({ from: r.from, to: r.to, total }));

    return adminOk({ total, rows }, {
      from: r.from, to: r.to, source: 'raw', pending_rollup_days: 0,
    });
  } catch (err) {
    console.error(err);
    return jsonError(500, 'Internal server error');
  }
}
