import {
  requireAdmin, adminOk, jsonError, rollupDay, ensureRollups,
  writeAudit, isValidDay, eachDay, rangeDays, todayKey, shiftDay,
} from '../../../_utils/rollup.js';

// POST /api/admin/analytics/rollup {from,to}：手动重算日汇总（口径回补用），写审计
export async function onRequestPost(context) {
  try {
    const { env, request } = context;
    const adb = env && env.ANALYTICS_DB;
    if (!adb) return jsonError(500, 'ANALYTICS_DB missing');
    const { auth, errorRes } = await requireAdmin(context);
    if (errorRes) return errorRes;

    let body = {};
    try {
      body = await request.json();
    } catch {
      return jsonError(400, 'invalid JSON');
    }
    const to = body.to || todayKey();
    const from = body.from || shiftDay(to, -6);
    if (!isValidDay(from) || !isValidDay(to)) return jsonError(400, 'invalid from/to');
    if (to < from) return jsonError(400, 'to must be >= from');
    if (rangeDays(from, to) > 366) return jsonError(400, 'range must be within 366 days');
    if (to > todayKey()) return jsonError(400, 'to must not be in the future');

    const rolled = [];
    for (const d of eachDay(from, to)) {
      await rollupDay(env, d);
      rolled.push(d);
    }
    const ensured = await ensureRollups(env, from, to);
    await writeAudit(env, auth.payload.sub, 'rollup',
      JSON.stringify({ from, to, rolled: rolled.length }));

    return adminOk({ rolled, pending_rollup_days: ensured.pendingDays }, {
      from, to, source: 'rollup', pending_rollup_days: ensured.pendingDays,
    });
  } catch (err) {
    console.error(err);
    return jsonError(500, 'Internal server error');
  }
}
