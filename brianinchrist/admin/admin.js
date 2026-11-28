/* admin.js — 访问分析后台全部逻辑，经典脚本，无构建步骤。
 *
 * 后端契约（以 functions/api/admin/analytics/*.js 与 functions/_utils/rollup.js 代码为准）：
 * - 所有请求带 Authorization: Bearer <localStorage.auth_token>。
 * - 成功响应 {success:true, data, meta:{from,to,source,pending_rollup_days,generated_at}}，
 *   失败 {error}。meta.pending_rollup_days 为尚待回补的汇总天数。
 * - 全局参数：from,to（YYYY-MM-DD，UTC+8 切日），compare=1（仅 overview 生效，
 *   data.previous 为上一期同字段），admins=1，seg.login|role|device|in_app|
 *   country|region|lang|ref_type（形如 seg.device=mobile，可逗号分隔多值；
 *   未知 seg 键后端 400；有 seg 筛选时区间不得超过 90 天）。
 * - GET /overview → data:{pv,uv,sessions,new_visitors,bounce_rate,avg_engaged_ms,
 *   read_end_rate,login_pv_share,active_users,signups,previous?}（均为 0~1 分数口径的率）。
 * - GET /timeseries → data:{rows:[{day,pv,uv,sessions,engaged_ms_sum,engaged_pv,
 *   read_end_pv}],metrics:[...]}。无 prev_*；对比上一期需另发一次请求
 *   （上一期 = 同等长度、紧邻本期的区间）。支持 page_id（区间 ≤90 天，
 *   强制走 events 原始查询）；无 metric 参数。
 * - GET /pages?kind=all|post|ch|page&sort=pv|uv|entries|exits|avg_engaged|
 *   read_end_rate&limit&offset → data:{total,rows:[{page_id,pv,uv,entries,exits,
 *   engaged_ms_sum,engaged_pv,read_end_pv,login_pv,bounce_pv,bounce_rate,
 *   avg_engaged_ms,read_end_rate}]}。
 *   bounce_rate = bounce_pv/pv；缺失时前端显示"—"。login 占比需用 login_pv/pv 自算。
 * - GET /dimension?dim=... → data:{dim,rows:[{value,pv,uv,sessions}]}；
 *   dim ∈ country,region,device,os,browser,in_app,lang,screen,ref_type,ref_host,
 *   utm_source,utm_campaign,login,role,visitor_type,engaged_bucket。
 *   支持 page_id（区间 ≤90 天，强制走 events 原始查询）。
 * - GET /book?book=<id>（区间 ≤90 天）→ data:{book,chapters:[{page_id,chapter,
 *   pv,uv,avg_engaged_ms,read_end_rate,retention}]}；后端按 UV 降序，
 *   前端按 manifest 章节顺序重排并相对上一章重算 retention（首章为 1）。
 * - GET /flow?page_id=&limit（区间 ≤90 天）→ data:{page_id,prev:[{page_id,n,uv}],
 *   next:[{page_id,n,uv}]}。
 * - GET /events?name=&limit&offset → data:{total,rows:[{name,ev_key,n,uv}]}；
 *   name 须在后端 EVENT_NAMES 白名单内（outbound,download,search,auth_open,
 *   signup,signin,cw_open,cw_save,anno_create）。
 * - GET /realtime → data:{online_5m,per_minute:[{minute_ago,pv}],pages:
 *   [{page_id,pv,uv}],recent:[{ts,day,page_id,prev_page_id,country,region,device,
 *   os,browser,in_app,lang,ref_type,screen,engaged_ms,max_scroll,read_end}]}。
 *   不含用户身份。30 秒刷新。
 * - GET /users?sort=pv|days|engaged|recent&limit&offset（区间 ≤90 天，需 PII
 *   白名单否则 403）→ data:{total,rows:[{user_id,nickname,registered,roles,
 *   pv,days,engaged_ms,last_day,first_day,pages}]}。无 notes/annotations，
 *   缺失显示"—"。
 * - GET /users/<id>（区间 ≤90 天，需 PII 白名单）→ data:{user:{id,nickname,
 *   created_at,roles},days:[{day,pv,engaged_ms,read_end,pages:[{page_id,pv,
 *   engaged_ms}]}],books:[{book,chapters,pv,engaged_ms}]}。
 * - POST /rollup body {from,to} → data:{rolled:[...],pending_rollup_days}。
 *   无 GET /rollup，本文件不调用。
 * - GET /export?type=pages|dimension|users&... → CSV 文件下载；users 需 PII 白名单。
 *
 * 顶栏管理员显示：GET /api/user/profile（Bearer）取 user.email/nickname，失败不阻塞。
 * CSV 导出一律 fetch + Bearer 取 blob 再下载（不用无鉴权 <a href> 直链）。
 * ADR-004：所有接口字符串只经 textContent 入 DOM，本文件禁用 innerHTML。
 */
(function () {
  'use strict';

  var API = '/api/admin/analytics';
  var TOKEN_KEY = 'auth_token';
  var OPTOUT_KEY = 'ev_optout';

  var PAGES = [
    ['overview', '总览'], ['content', '内容'], ['audience', '读者'],
    ['sources', '来源'], ['behavior', '行为'], ['users', '注册用户'],
    ['realtime', '实时'], ['settings', '设置']
  ];

  var SEG_KEYS = ['login', 'role', 'device', 'in_app', 'country', 'region', 'lang', 'ref_type'];
  var SEG_LABEL = { login: '登录', role: '角色', device: '设备', in_app: '应用内', country: '国家', region: '省份', lang: '语言', ref_type: '来源' };
  var REF_LABEL = { direct: '直接', wechat: '微信', search: '搜索', social: '社交', internal: '站内', other: '其他' };
  var LOGIN_LABEL = { anon: '匿名', user: '登录' };
  var BOOKS = [
    ['lordship_gospel', '主权福音'],
    ['oikos_church', '家教会'],
    ['oikos_church_en', '家教会·英文'],
    ['parish_presupposition', '解绑与重构']
  ];
  var EVENT_NAMES = ['outbound', 'download', 'search', 'auth_open', 'signup', 'signin', 'cw_open', 'cw_save', 'anno_create'];
  var EVENT_LABEL = {
    outbound: '外链点击', download: '下载', search: '站内搜索',
    auth_open: '打开登录', signup: '注册', signin: '登录',
    cw_open: '打开课件', cw_save: '保存课件', anno_create: '创建批注'
  };
  // cf.regionCode → 中文名（中国省级 GB 数字码 + 常见字母码；未命中原样显示）
  var REGION_ZH = {
    '11': '北京', '12': '天津', '13': '河北', '14': '山西', '15': '内蒙古',
    '21': '辽宁', '22': '吉林', '23': '黑龙江', '31': '上海', '32': '江苏',
    '33': '浙江', '34': '安徽', '35': '福建', '36': '江西', '37': '山东',
    '41': '河南', '42': '湖北', '43': '湖南', '44': '广东', '45': '广西',
    '46': '海南', '50': '重庆', '51': '四川', '52': '贵州', '53': '云南',
    '54': '西藏', '61': '陕西', '62': '甘肃', '63': '青海', '64': '宁夏',
    '65': '新疆', '71': '台湾', '81': '香港', '82': '澳门',
    BJ: '北京', TJ: '天津', HE: '河北', SX: '山西', NM: '内蒙古',
    LN: '辽宁', JL: '吉林', HL: '黑龙江', SH: '上海', JS: '江苏',
    ZJ: '浙江', AH: '安徽', FJ: '福建', JX: '江西', SD: '山东',
    HA: '河南', HB: '湖北', HN: '湖南', GD: '广东', GX: '广西',
    HI: '海南', CQ: '重庆', SC: '四川', GZ: '贵州', YN: '云南',
    XZ: '西藏', SN: '陕西', GS: '甘肃', QH: '青海', NX: '宁夏',
    XJ: '新疆', TW: '台湾', HK: '香港', MO: '澳门'
  };

  /* ---------------- 基础工具 ---------------- */

  // ADR-004：所有接口字符串只经 textContent 入 DOM，本文件禁用 innerHTML。
  function el(tag, attrs, text) {
    var n = document.createElement(tag);
    if (attrs) {
      for (var k in attrs) {
        if (!Object.prototype.hasOwnProperty.call(attrs, k)) continue;
        if (attrs[k] === null || attrs[k] === undefined || attrs[k] === false) continue;
        if (k === 'class') n.className = attrs[k];
        else n.setAttribute(k, attrs[k]);
      }
    }
    if (text !== undefined && text !== null) n.textContent = String(text);
    return n;
  }

  function $(id) { return document.getElementById(id); }

  function fmtInt(v) {
    if (v === null || v === undefined || v === '') return '—';
    var n = Number(v);
    if (!isFinite(n)) return '—';
    return Math.round(n).toLocaleString('zh-CN');
  }
  function fmtDur(ms) {
    if (ms === null || ms === undefined || ms === '') return '—';
    var n = Number(ms);
    if (!isFinite(n) || n < 0) return '—';
    var s = Math.round(n / 1000);
    var m = Math.floor(s / 60);
    s = s % 60;
    if (m === 0) return s + ' 秒';
    return m + ' 分 ' + s + ' 秒';
  }
  function fmtPct(v) {
    if (v === null || v === undefined || v === '') return '—';
    var n = Number(v);
    if (!isFinite(n)) return '—';
    if (n > 0 && n < 1) n = n * 100;   // 后端率为 0~1 分数，兼容 0~100 两种口径
    return n.toFixed(1) + '%';
  }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function parseDay(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || '');
    if (!m) return null;
    var d = new Date(+m[1], +m[2] - 1, +m[3]);
    return isNaN(d.getTime()) ? null : d;
  }
  function esc(s) { return encodeURIComponent(s); }

  // UTC+8 今天（后端 dayKey 口径：new Date(ts + 8h).toISOString().slice(0,10)）
  function utc8Today() {
    return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
  }
  function shiftDayStr(d, delta) {
    var ms = Date.parse(d + 'T00:00:00Z') + delta * 86400000;
    return new Date(ms).toISOString().slice(0, 10);
  }
  function diffDays(a, b) {
    return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
  }
  function fmtClock(ts) {
    var n = Number(ts);
    if (!isFinite(n)) return '—';
    return new Date(n + 8 * 3600 * 1000).toISOString().slice(11, 19);
  }

  function regionName(code) {
    if (code === null || code === undefined) return '—';
    var c = String(code);
    return REGION_ZH[c] || REGION_ZH[c.toUpperCase()] || c;
  }

  /* ---------------- 全局状态（同步到 URL query） ---------------- */

  var state = {
    page: 'overview',
    preset: '30d', from: '', to: '', compare: false, admins: false,
    seg: {}, kind: 'all', dim: 'country', book: 'lordship_gospel',
    userSort: 'pv', userOffset: 0, flowPage: ''
  };

  function resolveRange() {
    var today = utc8Today();
    if (state.preset === 'today') return { from: today, to: today };
    if (state.preset === 'yesterday') {
      var y = shiftDayStr(today, -1);
      return { from: y, to: y };
    }
    if (state.preset === '7d') return { from: shiftDayStr(today, -6), to: today };
    if (state.preset === '90d') return { from: shiftDayStr(today, -89), to: today };
    if (state.preset === 'month') return { from: today.slice(0, 7) + '-01', to: today };
    if (state.preset === 'custom') {
      if (parseDay(state.from) && parseDay(state.to)) return { from: state.from, to: state.to };
    }
    // 默认近 30 天（含今天），与后端 parseRange 默认（to-29）一致
    return { from: shiftDayStr(today, -29), to: today };
  }

  function readURL() {
    var q;
    try { q = new URLSearchParams(location.search); } catch (e) { q = { get: function () { return null; } }; }
    function g(k) { try { return q.get(k); } catch (e2) { return null; } }
    var f = g('from'), t = g('to');
    if (f && t && parseDay(f) && parseDay(t)) {
      state.preset = 'custom'; state.from = f; state.to = t;
    } else if (g('preset')) {
      state.preset = g('preset');
    }
    state.compare = g('compare') === '1';
    state.admins = g('admins') === '1';
    SEG_KEYS.forEach(function (k) { var v = g('seg.' + k) || g('seg_' + k); if (v) state.seg[k] = v; });
    if (g('kind')) state.kind = g('kind');
    if (g('dim')) state.dim = g('dim');
    if (g('book')) state.book = g('book');
    var h = (location.hash || '').replace(/^#\/?/, '').split('?')[0];
    if (h && PAGES.some(function (p) { return p[0] === h; })) state.page = h;
  }

  function writeURL() {
    var p = new URLSearchParams();
    var r = resolveRange();
    p.set('from', r.from);
    p.set('to', r.to);
    if (state.compare) p.set('compare', '1');
    if (state.admins) p.set('admins', '1');
    SEG_KEYS.forEach(function (k) { if (state.seg[k]) p.set('seg.' + k, state.seg[k]); });
    if (state.page === 'content') p.set('kind', state.kind);
    if (state.page === 'audience') p.set('dim', state.dim);
    if (state.page === 'behavior') p.set('book', state.book);
    var url = location.pathname + '?' + p.toString() + '#/' + state.page;
    try { history.replaceState(null, '', url); } catch (e) { /* ignore */ }
  }

  function rangeParams(extra) {
    var r = resolveRange();
    var p = { from: r.from, to: r.to };
    if (state.compare) p.compare = '1';
    if (state.admins) p.admins = '1';
    SEG_KEYS.forEach(function (k) { if (state.seg[k]) p['seg.' + k] = state.seg[k]; });
    if (extra) for (var k2 in extra) { if (Object.prototype.hasOwnProperty.call(extra, k2)) p[k2] = extra[k2]; }
    return p;
  }

  function qs(params) {
    return Object.keys(params).map(function (k) { return esc(k) + '=' + esc(params[k]); }).join('&');
  }

  function hasSeg() { return Object.keys(state.seg).length > 0; }
  function segRangeTooLong() {
    var r = resolveRange();
    return hasSeg() && diffDays(r.from, r.to) > 90;
  }

  /* ---------------- 网络层 ---------------- */

  // 各响应 meta.pending_rollup_days 的最近一次成功值（设置页与缺失提示用）
  var Pending = { latest: null };

  function token() {
    try { return localStorage.getItem(TOKEN_KEY) || ''; } catch (e) { return ''; }
  }

  function showLogin(msg) {
    $('adm-login-wrap').hidden = false;
    if (msg) {
      var e = $('adm-login-error');
      e.textContent = msg;
      e.hidden = false;
    }
  }
  function hideLogin() {
    $('adm-login-wrap').hidden = true;
    $('adm-login-error').hidden = true;
  }

  function api(path, opts) {
    opts = opts || {};
    var headers = {};
    var t = token();
    if (t) headers.Authorization = 'Bearer ' + t;
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
    return fetch(API + path, {
      method: opts.method || 'GET',
      headers: headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined
    }).then(function (resp) {
      if (resp.status === 401) {
        try { localStorage.removeItem(TOKEN_KEY); } catch (e) { /* ignore */ }
        showLogin('登录已过期，请重新登录。');
        var err = new Error('unauthorized');
        err.code = 401;
        throw err;
      }
      if (resp.status === 403) {
        var err2 = new Error('forbidden');
        err2.code = 403;
        throw err2;
      }
      return resp.json().catch(function () { return { error: '请求失败' }; }).then(function (j) {
        if (!resp.ok) {
          var e3 = new Error((j && j.error) || ('请求失败（' + resp.status + '）'));
          e3.code = resp.status;
          throw e3;
        }
        if (j && j.meta && typeof j.meta.pending_rollup_days === 'number') {
          Pending.latest = j.meta;
        }
        return j;
      });
    });
  }

  function unwrap(json) {
    // 成功形 {success, data, meta}；防御性兼容 data 缺席
    if (json && typeof json === 'object' && 'data' in json) return json.data;
    return json;
  }
  function rowsOf(data) {
    if (Array.isArray(data)) return data;
    if (data && Array.isArray(data.rows)) return data.rows;
    return [];
  }

  // CSV 导出：必须带 Bearer 取 blob，不能用无鉴权 <a href> 直链
  function downloadExport(path, filename, errParent) {
    var t = token();
    var headers = {};
    if (t) headers.Authorization = 'Bearer ' + t;
    return fetch(API + path, { headers: headers }).then(function (resp) {
      if (resp.status === 401) {
        try { localStorage.removeItem(TOKEN_KEY); } catch (e) { /* ignore */ }
        showLogin('登录已过期，请重新登录。');
        return;
      }
      if (resp.status === 403) {
        var msg = /type=users/.test(path)
          ? '导出被拒绝：需要更高权限（未配置 ANALYTICS_PII_ADMINS）。'
          : '导出被拒绝：需要管理员权限。';
        if (errParent) errParent.appendChild(errBox(msg));
        return;
      }
      if (!resp.ok) {
        if (errParent) errParent.appendChild(errBox('导出失败（' + resp.status + '）'));
        return;
      }
      return resp.blob().then(function (blob) {
        var url;
        try { url = URL.createObjectURL(blob); } catch (e) { return; }
        var a = el('a', { href: url, download: filename });
        document.body.appendChild(a);
        a.click();
        setTimeout(function () { try { URL.revokeObjectURL(url); a.remove(); } catch (e2) { /* ignore */ } }, 500);
      });
    }).catch(function (e) {
      if (errParent) errParent.appendChild(errBox(e.message || '导出失败'));
    });
  }

  /* ---------------- 标题映射 ---------------- */

  var TitleMap = { map: {}, order: {}, ready: false };

  function buildTitleMap(posts, categories, manifests) {
    var map = {};
    // posts.json：数组 [{id,title,categories[]}]。categories[] 直接是叶子名，
    // 分类汇总按叶子名聚合，一篇文章可属多个叶子（leaves 数组，去重保序）；
    // categories.json 只用来取上级分组名做展示。
    if (Array.isArray(posts)) {
      posts.forEach(function (p) {
        if (!p || p.id === undefined) return;
        var leaves = Array.isArray(p.categories) ? p.categories.filter(Boolean) : [];
        leaves = leaves.filter(function (c, i) { return leaves.indexOf(c) === i; });
        map['post:' + p.id] = {
          title: p.title || ('文章 ' + p.id),
          leaves: leaves,
          book: '', order: 0
        };
      });
    }
    var childToTop = {};
    if (Array.isArray(categories)) {
      categories.forEach(function (g) {
        if (!g || !Array.isArray(g.children)) return;
        g.children.forEach(function (c) { childToTop[c] = g.name; });
      });
    }
    Object.keys(map).forEach(function (k) {
      var ls = map[k].leaves || [];
      if (!ls.length) return;
      var tops = {};
      ls.forEach(function (c) { if (childToTop[c]) tops[c] = childToTop[c]; });
      if (Object.keys(tops).length) map[k].leafTops = tops;
    });
    map._childToTop = childToTop;
    // manifest：{id,title,parts:[{part,chapters:[{id,title}]}]} → 本书章节顺序
    var order = {};
    (manifests || []).forEach(function (m) {
      if (!m || !m.id || !Array.isArray(m.parts)) return;
      var seq = [];
      m.parts.forEach(function (part) {
        (part.chapters || []).forEach(function (ch) {
          var pid = 'ch:' + m.id + '/' + ch.id;
          seq.push(pid);
          map[pid] = {
            title: ch.title || (m.title + ' ' + ch.id),
            leaves: [], book: m.id, bookTitle: m.title || m.id, order: seq.length
          };
        });
      });
      order[m.id] = seq;
      map['book:' + m.id] = { title: m.title || m.id, leaves: [], book: m.id, bookTitle: m.title || m.id, order: 0 };
    });
    TitleMap.map = map;
    TitleMap.order = order;
    TitleMap.ready = true;
  }

  function loadTitleMap() {
    var urls = [
      '/organicchurch/posts/posts.json',
      '/organicchurch/posts/categories.json',
      '/organicchurch/library/lordship_gospel/manifest.json',
      '/organicchurch/library/oikos_church/manifest.json',
      '/organicchurch/library/oikos_church_en/manifest.json'
    ];
    return Promise.all(urls.map(function (u) {
      return fetch(u).then(function (r) {
        if (!r.ok) throw new Error('http ' + r.status);
        return r.json();
      }).catch(function () { return null; });   // 任一失败不阻塞后台
    })).then(function (rs) {
      buildTitleMap(rs[0], rs[1], [rs[2], rs[3], rs[4]].filter(Boolean));
    });
  }

  function pageTitle(pageId) {
    var m = TitleMap.map[pageId];
    if (m) return m.title;
    return pageId;   // 映射不到原样显示 page_id
  }

  // 书籍漏斗：按 manifest 章节顺序重排，未收录章节缀于末尾（保持后端 UV 序），
  // retention 相对上一章 UV 重算（首章为 1）
  function orderChapters(bookId, chapters) {
    var idx = {};
    (TitleMap.order[bookId] || []).forEach(function (pid, i) { idx[pid] = i; });
    var sorted = (chapters || []).slice().sort(function (a, b) {
      var ia = idx[a.page_id], ib = idx[b.page_id];
      var ha = ia === undefined, hb = ib === undefined;
      if (ha && hb) return (Number(b.uv) || 0) - (Number(a.uv) || 0);
      if (ha) return 1;
      if (hb) return -1;
      return ia - ib;
    });
    var prev = null;
    sorted.forEach(function (c) {
      var uv = Number(c.uv) || 0;
      c.retention = prev === null ? 1 : (prev > 0 ? uv / prev : 0);
      prev = uv;
    });
    return sorted;
  }

  /* ---------------- 通用渲染件 ---------------- */

  var content, statusBox;

  function setStatus(msg, isError) {
    statusBox.textContent = '';
    if (!msg) return;
    var s = el('div', { class: isError ? 'adm-error-box' : 'adm-loading' }, msg);
    statusBox.appendChild(s);
  }

  function pendingNote() {
    var p = Pending.latest && Pending.latest.pending_rollup_days;
    if (typeof p === 'number' && p > 0) return '另有 ' + p + ' 天汇总待回补（见设置页）。';
    return '';
  }

  function section(title, tip) {
    var s = el('section', { class: 'adm-section' });
    var h = el('h3', null, title);
    if (tip) h.appendChild(el('span', { class: 'adm-tip' }, ' ⓘ ' + tip));
    s.appendChild(h);
    return s;
  }

  function table(cols, rows, opts) {
    // cols: [{key,label,fmt,num,bar,barMax,barAlt,sort,render}] rows: 对象数组
    opts = opts || {};
    var wrap = el('div', { class: 'adm-table-wrap' });
    if (!rows.length) {
      wrap.appendChild(el('div', { class: 'adm-empty' }, '暂无数据'));
      return wrap;
    }
    var t = el('table', { class: 'adm-table' });
    var thead = el('thead'), trh = el('tr');
    cols.forEach(function (c) {
      var th = el('th', { class: (c.num ? 'adm-num ' : '') + (c.sort ? 'sortable' : '') }, c.label);
      if (c.sort) {
        th.setAttribute('role', 'button');
        th.setAttribute('tabindex', '0');
        th.addEventListener('click', function () { c.sort(); });
      }
      trh.appendChild(th);
    });
    thead.appendChild(trh);
    t.appendChild(thead);
    var tb = el('tbody');
    rows.forEach(function (r) {
      var tr = el('tr');
      if (opts.onRowClick) {
        tr.className = 'clickable';
        tr.addEventListener('click', function () { opts.onRowClick(r); });
      }
      cols.forEach(function (c) {
        var v = r[c.key];
        var td = el('td', { class: (c.num ? 'adm-num' : '') + (c.key === '_title' ? ' adm-title-cell' : '') });
        if (c.render) {
          var node = c.render(v, r);
          if (node) td.appendChild(node);
          else td.textContent = '—';
        } else if (c.bar) {
          var cell = el('span', { class: 'adm-bar-cell' });
          var track = el('span', { class: 'adm-bar-track' });
          var fill = el('span', { class: 'adm-bar-fill' + (c.barAlt ? ' alt' : '') });
          var max = c.barMax || 1;
          var pct = max > 0 ? Math.max(0, Math.min(100, (Number(v) || 0) / max * 100)) : 0;
          fill.style.width = pct.toFixed(1) + '%';
          track.appendChild(fill);
          cell.appendChild(track);
          cell.appendChild(el('span', null, c.fmt ? c.fmt(v) : String(v)));
          td.appendChild(cell);
        } else {
          td.textContent = c.fmt ? c.fmt(v, r) : (v === undefined || v === null || v === '' ? '—' : String(v));
        }
        tr.appendChild(td);
      });
      tb.appendChild(tr);
    });
    t.appendChild(tb);
    wrap.appendChild(t);
    return wrap;
  }

  function kpiCards(parent, kpis) {
    // kpis: [{label,value,delta,up,spark:[]}]
    var g = el('div', { class: 'adm-kpis' });
    kpis.forEach(function (k) {
      var c = el('div', { class: 'adm-kpi' });
      c.appendChild(el('div', { class: 'adm-kpi-label' }, k.label));
      c.appendChild(el('div', { class: 'adm-kpi-value' }, k.value));
      if (k.delta !== undefined && k.delta !== null && k.delta !== '') {
        var d = el('div', { class: 'adm-kpi-delta' + (k.up === true ? ' up' : k.up === false ? ' down' : '') }, k.delta);
        c.appendChild(d);
      }
      if (window.AdminCharts && Array.isArray(k.spark) && k.spark.length >= 2) {
        try { c.appendChild(window.AdminCharts.sparkline(k.spark)); } catch (e) { /* ignore */ }
      }
      g.appendChild(c);
    });
    parent.appendChild(g);
  }

  function deltaText(cur, prev, isPctPoint) {
    if (cur === undefined || prev === undefined || cur === null || prev === null) return { t: '', up: null };
    cur = Number(cur); prev = Number(prev);
    if (!isFinite(cur) || !isFinite(prev)) return { t: '', up: null };
    if (isPctPoint) {
      var d = (cur - prev) * 100;   // 后端率为 0~1 分数
      return { t: (d >= 0 ? '▲ ' : '▼ ') + Math.abs(d).toFixed(1) + ' pt', up: d >= 0 };
    }
    if (prev === 0) return { t: cur > 0 ? '▲ 新增长' : '', up: cur > 0 };
    var r = (cur - prev) / Math.abs(prev) * 100;
    return { t: (r >= 0 ? '▲ ' : '▼ ') + Math.abs(r).toFixed(1) + '%', up: r >= 0 };
  }

  function errBox(msg, retry) {
    var b = el('div', { class: 'adm-error-box' }, msg + ' ');
    if (retry) {
      var btn = el('button', { class: 'adm-retry', type: 'button' }, '重试');
      btn.addEventListener('click', retry);
      b.appendChild(btn);
    }
    return b;
  }

  function dimValueLabel(dim, v) {
    if (v === undefined || v === null || v === '') return '—';
    var s = String(v);
    if (s === '(none)') return '（空）';
    if (dim === 'ref_type') return REF_LABEL[s] || s;
    if (dim === 'login') return LOGIN_LABEL[s] || s;
    if (dim === 'region') return regionName(s);
    if (/^ch:/.test(s) || /^post:/.test(s) || /^book:/.test(s) || /^page:/.test(s)) return pageTitle(s);
    return s;
  }

  function segGuard() {
    // 有分群筛选时后端要求区间 ≤90 天，提前拦截比等 400 更清楚
    if (segRangeTooLong()) {
      setStatus('');
      content.appendChild(errBox('分群筛选下区间不能超过 90 天，请缩短日期范围。'));
      return true;
    }
    return false;
  }

  function descLine(r) {
    var t = r.from + ' 至 ' + r.to + '（UTC+8 切日）';
    var p = pendingNote();
    if (p) t += '；' + p;
    return t;
  }

  /* ---------------- 顶栏控件 ---------------- */

  function syncTopbar() {
    $('adm-range').value = state.preset;
    var custom = state.preset === 'custom';
    Array.prototype.forEach.call(document.querySelectorAll('.adm-custom-dates'), function (n) { n.hidden = !custom; });
    if (custom) {
      var r = resolveRange();
      $('adm-from').value = state.from || r.from;
      $('adm-to').value = state.to || r.to;
    }
    $('adm-compare').checked = state.compare;
    $('adm-admins').checked = state.admins;
    $('adm-seg-login').value = state.seg.login || '';
    $('adm-seg-role').value = state.seg.role || '';
    $('adm-seg-device').value = state.seg.device || '';
    $('adm-seg-inapp').value = state.seg.in_app || '';
    $('adm-seg-country').value = state.seg.country || '';
    $('adm-seg-region').value = state.seg.region || '';
    $('adm-seg-lang').value = state.seg.lang || '';
    $('adm-seg-reftype').value = state.seg.ref_type || '';
    renderSegTags();
  }

  function renderSegTags() {
    var box = $('adm-seg-tags');
    box.textContent = '';
    var keys = SEG_KEYS.filter(function (k) { return state.seg[k]; });
    if (!keys.length) {
      box.appendChild(el('span', { class: 'adm-tag' }, '无筛选'));
      return;
    }
    keys.forEach(function (k) {
      var tag = el('span', { class: 'adm-tag' }, (SEG_LABEL[k] || k) + '：' + state.seg[k] + ' ');
      var x = el('button', { type: 'button', 'aria-label': '清除该筛选' }, '×');
      x.addEventListener('click', function () { delete state.seg[k]; writeURL(); syncTopbar(); rerender(); });
      tag.appendChild(x);
      box.appendChild(tag);
    });
  }

  function applySegFromInputs() {
    var v = function (id) { var n = $(id); return n ? n.value.trim() : ''; };
    var next = {};
    if (v('adm-seg-login')) next.login = v('adm-seg-login');
    if (v('adm-seg-role')) next.role = v('adm-seg-role');
    if (v('adm-seg-device')) next.device = v('adm-seg-device');
    if (v('adm-seg-inapp')) next.in_app = v('adm-seg-inapp');
    if (v('adm-seg-country')) next.country = v('adm-seg-country').toUpperCase();
    if (v('adm-seg-region')) next.region = v('adm-seg-region');
    if (v('adm-seg-lang')) next.lang = v('adm-seg-lang');
    if (v('adm-seg-reftype')) next.ref_type = v('adm-seg-reftype');
    state.seg = next;
  }

  // 任一维度值 → 成为全局筛选
  function setSeg(key, value) {
    if (!value) return;
    state.seg[key] = String(value);
    writeURL(); syncTopbar(); rerender();
  }

  // 顶栏显示当前管理员（失败不阻塞）
  function fetchProfile() {
    var t = token();
    if (!t) return;
    fetch('/api/user/profile', { headers: { Authorization: 'Bearer ' + t } })
      .then(function (resp) {
        if (!resp.ok) throw new Error('http ' + resp.status);
        return resp.json();
      })
      .then(function (j) {
        var u = (j && (j.user || (j.data && j.data.user))) || {};
        var name = u.nickname || u.email || '';
        if (name) {
          try { $('adm-user').textContent = name; } catch (e) { /* ignore */ }
        }
      })
      .catch(function () { /* 不阻塞后台 */ });
  }

  /* ---------------- 各页 ---------------- */

  var realtimeTimer = null;
  function stopRealtime() {
    if (realtimeTimer) { clearInterval(realtimeTimer); realtimeTimer = null; }
  }

  function rerender() {
    stopRealtime();
    var renderers = {
      overview: renderOverview, content: renderContent, audience: renderAudience,
      sources: renderSources, behavior: renderBehavior, users: renderUsers,
      realtime: renderRealtime, settings: renderSettings
    };
    Array.prototype.forEach.call(document.querySelectorAll('#adm-nav a'), function (a) {
      if (a.getAttribute('data-page') === state.page) a.classList.add('active');
      else a.classList.remove('active');
    });
    document.body.classList.remove('adm-nav-open');
    $('adm-nav-toggle').setAttribute('aria-expanded', 'false');
    $('adm-scrim').hidden = true;
    (renderers[state.page] || renderOverview)();
  }

  /* ---- 总览 ---- */
  function renderOverview() {
    content.textContent = '';
    if (segGuard()) return;
    setStatus('载入中…');
    var r = resolveRange();
    var wrap = el('div', { class: 'adm-page' });
    wrap.appendChild(el('h2', null, '总览'));
    wrap.appendChild(el('p', { class: 'adm-page-desc' }, descLine(r)));
    content.appendChild(wrap);

    // 单次 timeseries 派生全部迷你趋势；compare=1 时再取上一期 timeseries 画虚线
    var p1 = api('/overview?' + qs(rangeParams())).then(unwrap).catch(function (e) { if (e.code === 401 || e.code === 403) throw e; return null; });
    var p2 = api('/timeseries?' + qs(rangeParams())).then(unwrap).catch(function () { return null; });
    var p3 = api('/pages?' + qs(rangeParams({ kind: 'all', sort: 'pv', limit: '10' }))).then(unwrap).catch(function () { return null; });
    var dims = ['device', 'in_app', 'country', 'lang'].map(function (d) {
      return api('/dimension?' + qs(rangeParams({ dim: d }))).then(unwrap).then(function (data) {
        return { dim: d, rows: rowsOf(data) };
      }).catch(function () { return { dim: d, rows: [] }; });
    });

    var pPrev = null;
    if (state.compare) {
      var len = diffDays(r.from, r.to) + 1;
      var pTo = shiftDayStr(r.from, -1);
      var pFrom = shiftDayStr(pTo, -(len - 1));
      var pp = rangeParams();
      pp.from = pFrom; pp.to = pTo;
      delete pp.compare;
      pPrev = api('/timeseries?' + qs(pp)).then(unwrap).catch(function () { return null; });
    }

    Promise.all([p1, p2, p3, pPrev].concat(dims)).then(function (rs) {
      setStatus('');
      var ov = rs[0] || {};
      var ts = rs[1] || {};
      var trows = Array.isArray(ts.rows) ? ts.rows : [];
      var prevTs = rs[3];
      var prows = rowsOf(rs[2]);
      function col(fn) { return trows.map(fn); }
      var pvS = col(function (x) { return Number(x.pv) || 0; });
      var uvS = col(function (x) { return Number(x.uv) || 0; });
      var sessS = col(function (x) { return Number(x.sessions) || 0; });
      var engS = col(function (x) { return x.engaged_pv ? Math.round((Number(x.engaged_ms_sum) || 0) / x.engaged_pv) : 0; });
      var reS = col(function (x) { return x.pv ? (Number(x.read_end_pv) || 0) / x.pv : 0; });
      var prev = ov.previous || {};
      function kpi(label, cur, p, fmt, isPt, spark) {
        var d = deltaText(cur, p, isPt);
        return { label: label, value: fmt(cur), delta: d.t, up: d.up, spark: spark };
      }
      kpiCards(wrap, [
        kpi('浏览量 PV', ov.pv, prev.pv, fmtInt, false, pvS),
        kpi('访客 UV', ov.uv, prev.uv, fmtInt, false, uvS),
        kpi('会话', ov.sessions, prev.sessions, fmtInt, false, sessS),
        kpi('平均有效阅读时长', ov.avg_engaged_ms, prev.avg_engaged_ms, fmtDur, false, engS),
        kpi('读完率', ov.read_end_rate, prev.read_end_rate, fmtPct, true, reS),
        kpi('跳出率', ov.bounce_rate, prev.bounce_rate, fmtPct, true, null),
        kpi('登录 PV 占比', ov.login_pv_share, prev.login_pv_share, fmtPct, true, null),
        kpi('新访客', ov.new_visitors, prev.new_visitors, fmtInt, false, null),
        kpi('活跃用户', ov.active_users, prev.active_users, fmtInt, false, null),
        kpi('区间新增注册', ov.signups, prev.signups, fmtInt, false, null)
      ]);

      // PV / UV 日趋势（本期实线；compare=1 时上一期虚线，另发一次 timeseries）
      var tsSec = section('PV / UV 日趋势', state.compare ? '实线 = 本期，虚线 = 上一期（同等长度紧邻区间）' : '勾选「对比上一期」可叠加上一期虚线');
      if (trows.length && window.AdminCharts) {
        try {
          var days = trows.map(function (x) { return x.day; });
          var series = { PV: pvS, UV: uvS };
          var previous = null;
          if (state.compare && prevTs && Array.isArray(prevTs.rows) && prevTs.rows.length) {
            previous = {
              PV: prevTs.rows.map(function (x) { return Number(x.pv) || 0; }),
              UV: prevTs.rows.map(function (x) { return Number(x.uv) || 0; })
            };
          }
          var chartBox = el('div', { class: 'adm-chart' });
          chartBox.appendChild(window.AdminCharts.line({ days: days, series: series, previous: previous }));
          tsSec.appendChild(chartBox);
          var lg = el('div', { class: 'adm-legend' });
          ['PV', 'UV'].forEach(function (k) {
            var s = el('span', null, ' ');
            s.appendChild(el('i', {}));
            s.appendChild(document.createTextNode(k));
            lg.appendChild(s);
          });
          if (previous) {
            var p = el('span', null, ' ');
            p.appendChild(el('i', { class: 'prev' }));
            p.appendChild(document.createTextNode('上一期'));
            lg.appendChild(p);
          }
          tsSec.appendChild(lg);
        } catch (e) { tsSec.appendChild(el('div', { class: 'adm-empty' }, '图表渲染失败')); }
      } else {
        tsSec.appendChild(el('div', { class: 'adm-empty' }, '暂无趋势数据'));
      }
      wrap.appendChild(tsSec);

      var grid = el('div', { class: 'adm-grid-2' });
      var hot = section('热门内容 Top 10');
      hot.appendChild(table([
        { key: '_title', label: '标题' },
        { key: 'pv', label: 'PV', num: true, fmt: fmtInt },
        { key: 'uv', label: 'UV', num: true, fmt: fmtInt },
        { key: 'avg', label: '平均时长', num: true, fmt: fmtDur },
        { key: 'rate', label: '读完率', num: true, fmt: fmtPct },
        { key: 'bounce', label: '跳出率', num: true, fmt: fmtPct }
      ], prows.map(function (x) {
        return { _title: pageTitle(x.page_id), _pid: x.page_id, pv: x.pv, uv: x.uv, avg: x.avg_engaged_ms, rate: x.read_end_rate, bounce: x.bounce_rate };
      }), { onRowClick: function (x) { if (x._pid) openPageDetail(x._pid); } }));
      grid.appendChild(hot);
      // 读者构成：device、in_app、country、lang 四个 dimension 并行请求
      var comp = section('读者构成', '完整分布见「读者」页；点击行即成为全局筛选');
      rs.slice(4).forEach(function (job) {
        if (!job || !job.rows.length) return;
        var maxPv = job.rows.reduce(function (m, x) { return Math.max(m, Number(x.pv) || 0); }, 0);
        comp.appendChild(el('h3', null, dimTitle(job.dim)));
        comp.appendChild(table([
          { key: 'value', label: '值', fmt: function (v) { return dimValueLabel(job.dim, v); } },
          { key: 'pv', label: 'PV', num: true, fmt: fmtInt, bar: true, barMax: maxPv || 1 }
        ], job.rows.slice(0, 5).map(function (x) { return { value: x.value, pv: x.pv, _dim: job.dim, _raw: x.value }; }), {
          onRowClick: function (x) {
            var map = { device: 'device', in_app: 'in_app', country: 'country', lang: 'lang' };
            if (map[x._dim]) setSeg(map[x._dim], x._raw);
          }
        }));
      });
      grid.appendChild(comp);
      wrap.appendChild(grid);
    }).catch(function (e) {
      setStatus('');
      if (e.code === 403) content.appendChild(errBox('需要管理员权限。'));
      else if (e.code !== 401) content.appendChild(errBox(e.message || '加载失败', renderOverview));
    });
  }

  /* ---- 内容页 ---- */
  var contentSort = { key: 'pv', dir: -1 };

  function renderContent() {
    content.textContent = '';
    if (segGuard()) return;
    setStatus('载入中…');
    var wrap = el('div', { class: 'adm-page' });
    var r0 = resolveRange();
    wrap.appendChild(el('h2', null, '内容'));
    var desc = el('p', { class: 'adm-page-desc' }, descLine(r0) + '点击行打开单页详情（含读者构成与上下游）。');
    wrap.appendChild(desc);
    var tabs = el('div', { class: 'adm-tabs', role: 'tablist' });
    [['all', '全部'], ['post', '文章'], ['ch', '书籍章节'], ['page', '其他页面']].forEach(function (t) {
      var b = el('button', { type: 'button', role: 'tab', 'aria-selected': state.kind === t[0] ? 'true' : 'false', class: state.kind === t[0] ? 'active' : '' }, t[1]);
      b.addEventListener('click', function () { state.kind = t[0]; writeURL(); rerender(); });
      tabs.appendChild(b);
    });
    wrap.appendChild(tabs);
    content.appendChild(wrap);

    var sortParam = contentSort.key === 'avg' ? 'avg_engaged' : contentSort.key;
    var params = rangeParams({ kind: state.kind, sort: sortParam, limit: '200' });
    api('/pages?' + qs(params)).then(unwrap).then(function (data) {
      setStatus('');
      var rows = rowsOf(data).map(function (x) {
        return {
          _title: pageTitle(x.page_id), _pid: x.page_id,
          pv: x.pv, uv: x.uv, avg: x.avg_engaged_ms, rate: x.read_end_rate,
          entries: x.entries, exits: x.exits, login: x.login_pv, bounce: x.bounce_rate
        };
      });
      function sortBy(key) {
        if (contentSort.key === key) contentSort.dir = -contentSort.dir;
        else { contentSort.key = key; contentSort.dir = -1; }
        rows.sort(function (a, b) {
          var x = Number(a[key]), y = Number(b[key]);
          if (!isFinite(x) || !isFinite(y)) return String(a[key] || '').localeCompare(String(b[key] || '')) * contentSort.dir;
          return (x - y) * contentSort.dir;
        });
        bodySec.textContent = '';
        bodySec.appendChild(mkTable());
      }
      function mkTable() {
        return table([
          { key: '_title', label: '标题', sort: function () { sortBy('_title'); } },
          { key: 'pv', label: 'PV', num: true, fmt: fmtInt, sort: function () { sortBy('pv'); } },
          { key: 'uv', label: 'UV', num: true, fmt: fmtInt, sort: function () { sortBy('uv'); } },
          { key: 'avg', label: '平均时长', num: true, fmt: fmtDur, sort: function () { sortBy('avg'); } },
          { key: 'rate', label: '读完率', num: true, fmt: fmtPct },
          { key: 'entries', label: '入口', num: true, fmt: fmtInt },
          { key: 'exits', label: '出口', num: true, fmt: fmtInt },
          { key: 'login', label: '登录PV', num: true, fmt: fmtInt },
          { key: 'bounce', label: '跳出率', num: true, fmt: fmtPct }
        ], rows, { onRowClick: function (x) { if (x._pid) openPageDetail(x._pid); } });
      }
      var bodySec = section('排行（' + rows.length + '）', 'bounce 缺失时显示 —');
      bodySec.appendChild(mkTable());
      var exp = el('button', { class: 'adm-btn', type: 'button' }, '导出 CSV（后端）');
      exp.addEventListener('click', function () {
        downloadExport('/export?type=pages&' + qs(rangeParams({ kind: state.kind })), 'analytics-pages-' + r0.from + '-' + r0.to + '.csv', bodySec);
      });
      bodySec.appendChild(exp);
      wrap.appendChild(bodySec);
      // 按博客二级分类叶子名汇总（posts.json categories[] 直接是叶子名，
      // 一篇文章可属多个叶子，在每个叶子下各计一次；同一行的 pv/uv 会跨分类重复计数；
      // categories.json 只用于取上级分组名展示，不把一行归到顶级分类）
      var catSec = section('按博客分类汇总', '按叶子名聚合；上级分组仅作展示列');
      var agg = {};
      var c2t = TitleMap.map._childToTop || {};
      rows.forEach(function (x) {
        var m = TitleMap.map[x._pid];
        if (m && m.bookTitle) {
          var bname = m.bookTitle;
          if (!agg[bname]) agg[bname] = { name: bname, top: bname, pv: 0, uv: 0, n: 0 };
          agg[bname].pv += Number(x.pv) || 0;
          agg[bname].uv += Number(x.uv) || 0;
          agg[bname].n += 1;
          return;
        }
        var leaves = (m && m.leaves && m.leaves.length) ? m.leaves : ['(未分类)'];
        var tops = (m && m.leafTops) || {};
        leaves.forEach(function (leaf) {
          var top = tops[leaf] || c2t[leaf] || '其他';
          if (!agg[leaf]) agg[leaf] = { name: leaf, top: top, pv: 0, uv: 0, n: 0 };
          agg[leaf].pv += Number(x.pv) || 0;
          agg[leaf].uv += Number(x.uv) || 0;
          agg[leaf].n += 1;
        });
      });
      var aggRows = Object.keys(agg).map(function (k) { return agg[k]; }).sort(function (a, b) { return b.pv - a.pv; });
      var maxPv = aggRows.reduce(function (m, x) { return Math.max(m, x.pv); }, 0);
      catSec.appendChild(table([
        { key: 'name', label: '分类（叶子）' },
        { key: 'top', label: '上级分组' },
        { key: 'pv', label: 'PV', num: true, fmt: fmtInt, bar: true, barMax: maxPv || 1 },
        { key: 'uv', label: 'UV', num: true, fmt: fmtInt },
        { key: 'n', label: '篇数', num: true, fmt: fmtInt }
      ], aggRows));
      wrap.appendChild(catSec);
    }).catch(function (e) {
      setStatus('');
      if (e.code === 403) content.appendChild(errBox('需要管理员权限。'));
      else if (e.code !== 401) content.appendChild(errBox(e.message || '加载失败', renderContent));
    });
  }

  // 单页详情弹窗：日趋势 / 来源构成 / 读者构成 / 上一页·下一页
  function openPageDetail(pageId) {
    var wrap = el('div', { class: 'adm-modal-wrap' });
    var modal = el('div', { class: 'adm-modal', role: 'dialog', 'aria-label': '单页详情' });
    var head = el('div', { class: 'adm-modal-head' });
    head.appendChild(el('h3', null, pageTitle(pageId)));
    var close = el('button', { class: 'adm-modal-close', type: 'button', 'aria-label': '关闭' }, '×');
    close.addEventListener('click', function () { wrap.remove(); });
    wrap.addEventListener('click', function (e) { if (e.target === wrap) wrap.remove(); });
    head.appendChild(close);
    modal.appendChild(head);
    modal.appendChild(el('div', { class: 'adm-loading' }, '载入中…'));
    wrap.appendChild(modal);
    document.body.appendChild(wrap);

    // 注：timeseries/dimension 支持 page_id（区间≤90天走 events 原始查询），
    // flow 同样按 page_id 过滤；均为当前页面数据。
    var rp = function (extra) { return rangeParams(extra); };
    var pt = api('/timeseries?' + qs(rp({ page_id: pageId }))).then(unwrap).catch(function () { return null; });
    var pf = api('/flow?' + qs(rp({ page_id: pageId, limit: '10' }))).then(unwrap).catch(function (e) {
      return { _error: e.message || '加载失败', _code: e.code };
    });
    var pd = api('/dimension?' + qs(rp({ dim: 'ref_type', page_id: pageId }))).then(unwrap).catch(function () { return null; });
    var audDims = ['device', 'country', 'lang'].map(function (d) {
      return api('/dimension?' + qs(rp({ dim: d, page_id: pageId }))).then(unwrap).then(function (data) {
        return { dim: d, rows: rowsOf(data) };
      }).catch(function () { return { dim: d, rows: [] }; });
    });

    Promise.all([pt, pf, pd].concat(audDims)).then(function (rs) {
      modal.textContent = '';
      modal.appendChild(head);
      var ts = rs[0] || {};
      if (Array.isArray(ts.rows) && ts.rows.length && window.AdminCharts) {
        var s1 = section('日趋势', '按当前页面过滤');
        try {
          var cb = el('div', { class: 'adm-chart' });
          cb.appendChild(window.AdminCharts.line({
            days: ts.rows.map(function (x) { return x.day; }),
            series: {
              PV: ts.rows.map(function (x) { return Number(x.pv) || 0; }),
              UV: ts.rows.map(function (x) { return Number(x.uv) || 0; })
            }
          }));
          s1.appendChild(cb);
        } catch (e) { s1.appendChild(el('div', { class: 'adm-empty' }, '暂无数据')); }
        modal.appendChild(s1);
      }
      var s2 = section('来源构成', '按当前页面过滤');
      s2.appendChild(table([
        { key: 'value', label: '来源', fmt: function (v) { return dimValueLabel('ref_type', v); } },
        { key: 'pv', label: 'PV', num: true, fmt: fmtInt },
        { key: 'uv', label: 'UV', num: true, fmt: fmtInt }
      ], rowsOf(rs[2]).slice(0, 10).map(function (x) { return { value: x.value, pv: x.pv, uv: x.uv }; })));
      modal.appendChild(s2);
      var sAud = section('读者构成', 'device / country / lang；按当前页面过滤');
      rs.slice(3).forEach(function (job) {
        if (!job) return;
        sAud.appendChild(el('h3', null, dimTitle(job.dim)));
        sAud.appendChild(table([
          { key: 'value', label: '值', fmt: function (v) { return dimValueLabel(job.dim, v); } },
          { key: 'pv', label: 'PV', num: true, fmt: fmtInt },
          { key: 'uv', label: 'UV', num: true, fmt: fmtInt }
        ], (job.rows || []).slice(0, 6).map(function (x) { return { value: x.value, pv: x.pv, uv: x.uv }; })));
      });
      modal.appendChild(sAud);
      var fl = rs[1] || {};
      var s3 = section('上一页', '从哪里来到这一页');
      if (fl._error) s3.appendChild(errBox('加载失败：' + fl._error));
      else s3.appendChild(table([
        { key: 'page_id', label: '上一页', fmt: function (v) { return v ? pageTitle(v) : '（直接进入）'; } },
        { key: 'n', label: '次数', num: true, fmt: fmtInt },
        { key: 'uv', label: 'UV', num: true, fmt: fmtInt }
      ], (fl.prev || []).slice(0, 10).map(function (x) { return { page_id: x.page_id, n: x.n, uv: x.uv }; })));
      modal.appendChild(s3);
      var s4 = section('下一页', '读完这篇之后去了哪里');
      if (fl._error) s4.appendChild(errBox('加载失败：' + fl._error));
      else s4.appendChild(table([
        { key: 'page_id', label: '下一页', fmt: function (v) { return pageTitle(v); } },
        { key: 'n', label: '次数', num: true, fmt: fmtInt },
        { key: 'uv', label: 'UV', num: true, fmt: fmtInt }
      ], (fl.next || []).slice(0, 10).map(function (x) { return { page_id: x.page_id, n: x.n, uv: x.uv }; })));
      modal.appendChild(s4);
    });
  }

  /* ---- 读者页 ---- */
  var AUD_DIMS = [
    ['login', '身份'], ['role', '角色'], ['country', '国家'], ['region', '省份'],
    ['device', '设备'], ['os', '系统'], ['browser', '浏览器'], ['in_app', '应用内'],
    ['lang', '语言'], ['screen', '屏幕'], ['ref_type', '来源类型'], ['ref_host', '来源站点'],
    ['utm_source', 'UTM 来源'], ['utm_campaign', 'UTM 活动'], ['visitor_type', '新老访客']
  ];

  function renderAudience() {
    content.textContent = '';
    if (segGuard()) return;
    setStatus('载入中…');
    var r0 = resolveRange();
    var wrap = el('div', { class: 'adm-page' });
    wrap.appendChild(el('h2', null, '读者'));
    wrap.appendChild(el('p', { class: 'adm-page-desc' }, descLine(r0) + '点击任一维度值即成为全局筛选，其余页面跟着变。'));
    content.appendChild(wrap);

    var tabs = el('div', { class: 'adm-tabs' });
    AUD_DIMS.forEach(function (t) {
      var b = el('button', { type: 'button', class: state.dim === t[0] ? 'active' : '' }, t[1]);
      b.addEventListener('click', function () { state.dim = t[0]; writeURL(); rerender(); });
      tabs.appendChild(b);
    });
    wrap.appendChild(tabs);

    var jobs = [state.dim].map(function (d) {
      return api('/dimension?' + qs(rangeParams({ dim: d }))).then(unwrap).then(function (data) {
        return { dim: d, rows: rowsOf(data) };
      }).catch(function (e) { if (e.code === 401 || e.code === 403) throw e; return { dim: d, rows: null, _err: e.message }; });
    });
    // 国家选中中国时自动加取省份
    var extra = null;
    if (state.seg.country === 'CN' && state.dim !== 'region') {
      extra = api('/dimension?' + qs(rangeParams({ dim: 'region' }))).then(unwrap).then(function (data) {
        return { dim: 'region', rows: rowsOf(data) };
      }).catch(function () { return null; });
    }

    Promise.all(jobs.concat(extra ? [extra] : [])).then(function (rs) {
      setStatus('');
      rs.forEach(function (job) {
        if (!job) return;
        var sec = section(dimTitle(job.dim));
        if (job.rows === null) {
          sec.appendChild(errBox('加载失败：' + (job._err || '未知错误')));
        } else {
          var maxPv = job.rows.reduce(function (m, x) { return Math.max(m, Number(x.pv) || 0); }, 0);
          sec.appendChild(table([
            { key: 'value', label: '值', fmt: function (v) { return dimValueLabel(job.dim, v); } },
            { key: 'pv', label: 'PV', num: true, fmt: fmtInt, bar: true, barMax: maxPv || 1 },
            { key: 'uv', label: 'UV', num: true, fmt: fmtInt },
            { key: 'sessions', label: '会话', num: true, fmt: fmtInt }
          ], job.rows.map(function (x) { return { value: x.value, pv: x.pv, uv: x.uv, sessions: x.sessions, _dim: job.dim, _raw: x.value }; }),
          {
            onRowClick: function (x) {
              if (SEG_KEYS.indexOf(x._dim) >= 0) setSeg(x._dim, x._raw);
            }
          }));
          var exp = el('button', { class: 'adm-btn', type: 'button' }, '导出 CSV（后端）');
          exp.addEventListener('click', function () {
            downloadExport('/export?type=dimension&' + qs(rangeParams({ dim: job.dim })), 'analytics-dimension-' + job.dim + '-' + r0.from + '-' + r0.to + '.csv', sec);
          });
          sec.appendChild(exp);
        }
        wrap.appendChild(sec);
      });
    }).catch(function (e) {
      setStatus('');
      if (e.code === 403) content.appendChild(errBox('需要管理员权限。'));
      else if (e.code !== 401) content.appendChild(errBox(e.message || '加载失败', renderAudience));
    });
  }

  function dimTitle(d) {
    var m = {
      login: '身份（匿名/登录）', role: '角色', country: '国家/地区', region: '省份（中国）',
      device: '设备', os: '操作系统', browser: '浏览器', in_app: '应用内浏览器',
      lang: '语言', screen: '屏幕', ref_type: '来源类型', ref_host: '来源站点',
      utm_source: 'UTM 来源', utm_campaign: 'UTM 活动',
      visitor_type: '新老访客', engaged_bucket: '有效阅读时长分布'
    };
    return m[d] || d;
  }

  /* ---- 来源页 ---- */
  function renderSources() {
    content.textContent = '';
    if (segGuard()) return;
    setStatus('载入中…');
    var r0 = resolveRange();
    var wrap = el('div', { class: 'adm-page' });
    wrap.appendChild(el('h2', null, '来源'));
    wrap.appendChild(el('p', { class: 'adm-page-desc' }, descLine(r0)));
    content.appendChild(wrap);

    var j1 = api('/dimension?' + qs(rangeParams({ dim: 'ref_type' }))).then(unwrap).catch(function () { return null; });
    var j2 = api('/dimension?' + qs(rangeParams({ dim: 'ref_host' }))).then(unwrap).catch(function () { return null; });
    // 搜索引擎拆分：ref_host + seg.ref_type=search
    var sp = rangeParams({ dim: 'ref_host' });
    sp['seg.ref_type'] = state.seg.ref_type ? state.seg.ref_type + ',search' : 'search';
    var jSearch = api('/dimension?' + qs(sp)).then(unwrap).then(function (d) { return rowsOf(d); }).catch(function (e) { return { _err: e.message }; });
    var jSrc = api('/dimension?' + qs(rangeParams({ dim: 'utm_source' }))).then(unwrap).catch(function () { return null; });
    var jCamp = api('/dimension?' + qs(rangeParams({ dim: 'utm_campaign' }))).then(unwrap).catch(function () { return null; });

    Promise.all([j1, j2, jSearch, jSrc, jCamp]).then(function (rs) {
      setStatus('');
      var s1 = section('来源类型构成', '直接 / 微信 / 搜索 / 社交 / 站内 / 其他；点击行即筛选');
      var trows = rowsOf(rs[0]);
      var maxPv = trows.reduce(function (m, x) { return Math.max(m, Number(x.pv) || 0); }, 0);
      s1.appendChild(table([
        { key: 'value', label: '类型', fmt: function (v) { return dimValueLabel('ref_type', v); } },
        { key: 'pv', label: 'PV', num: true, fmt: fmtInt, bar: true, barMax: maxPv || 1 },
        { key: 'uv', label: 'UV', num: true, fmt: fmtInt },
        { key: 'sessions', label: '会话', num: true, fmt: fmtInt }
      ], trows.map(function (x) { return { value: x.value, pv: x.pv, uv: x.uv, sessions: x.sessions, _raw: x.value }; }),
      { onRowClick: function (x) { setSeg('ref_type', x._raw); } }));
      wrap.appendChild(s1);

      var sS = section('搜索引擎拆分', 'dimension dim=ref_host + seg.ref_type=search');
      if (rs[2] && rs[2]._err) sS.appendChild(errBox('加载失败：' + rs[2]._err));
      else sS.appendChild(table([
        { key: 'value', label: '搜索引擎站点' },
        { key: 'pv', label: 'PV', num: true, fmt: fmtInt },
        { key: 'uv', label: 'UV', num: true, fmt: fmtInt },
        { key: 'sessions', label: '会话', num: true, fmt: fmtInt }
      ], (rs[2] || []).slice(0, 20).map(function (x) { return { value: x.value, pv: x.pv, uv: x.uv, sessions: x.sessions }; })));
      wrap.appendChild(sS);

      var s2 = section('来源站点 Top');
      s2.appendChild(table([
        { key: 'value', label: '站点' },
        { key: 'pv', label: 'PV', num: true, fmt: fmtInt },
        { key: 'uv', label: 'UV', num: true, fmt: fmtInt },
        { key: 'sessions', label: '会话', num: true, fmt: fmtInt }
      ], rowsOf(rs[1]).slice(0, 20).map(function (x) { return { value: x.value, pv: x.pv, uv: x.uv, sessions: x.sessions }; })));
      wrap.appendChild(s2);

      // UTM：utm_source 与 utm_campaign 两张表同时展示
      var s3 = section('UTM 来源（utm_source）', '哪个渠道带来的多');
      s3.appendChild(table([
        { key: 'value', label: '来源' },
        { key: 'pv', label: 'PV', num: true, fmt: fmtInt },
        { key: 'uv', label: 'UV', num: true, fmt: fmtInt },
        { key: 'sessions', label: '会话', num: true, fmt: fmtInt }
      ], rowsOf(rs[3]).slice(0, 50).map(function (x) { return { value: x.value, pv: x.pv, uv: x.uv, sessions: x.sessions }; })));
      wrap.appendChild(s3);

      var s4 = section('UTM 活动（utm_campaign）', '哪个活动带来的多');
      s4.appendChild(table([
        { key: 'value', label: '活动' },
        { key: 'pv', label: 'PV', num: true, fmt: fmtInt },
        { key: 'uv', label: 'UV', num: true, fmt: fmtInt },
        { key: 'sessions', label: '会话', num: true, fmt: fmtInt }
      ], rowsOf(rs[4]).slice(0, 50).map(function (x) { return { value: x.value, pv: x.pv, uv: x.uv, sessions: x.sessions }; })));
      wrap.appendChild(s4);
    }).catch(function (e) {
      setStatus('');
      if (e.code === 403) content.appendChild(errBox('需要管理员权限。'));
      else if (e.code !== 401) content.appendChild(errBox(e.message || '加载失败', renderSources));
    });
  }

  /* ---- 行为页 ---- */
  function renderBehavior() {
    content.textContent = '';
    if (segGuard()) return;
    setStatus('载入中…');
    var r0 = resolveRange();
    var wrap = el('div', { class: 'adm-page' });
    wrap.appendChild(el('h2', null, '行为'));
    wrap.appendChild(el('p', { class: 'adm-page-desc' }, descLine(r0) + '书籍漏斗要求区间 ≤90 天。'));
    content.appendChild(wrap);

    var tabs = el('div', { class: 'adm-tabs' });
    BOOKS.forEach(function (b) {
      var btn = el('button', { type: 'button', class: state.book === b[0] ? 'active' : '' }, b[1]);
      btn.addEventListener('click', function () { state.book = b[0]; writeURL(); rerender(); });
      tabs.appendChild(btn);
    });
    wrap.appendChild(tabs);

    var jBook = api('/book?' + qs(rangeParams({ book: state.book }))).then(unwrap).catch(function (e) {
      return { _error: e.message || '加载失败', _code: e.code };
    });
    var jEntries = api('/pages?' + qs(rangeParams({ kind: 'all', sort: 'entries', limit: '10' }))).then(unwrap).catch(function () { return null; });
    var jExits = api('/pages?' + qs(rangeParams({ kind: 'all', sort: 'exits', limit: '10' }))).then(unwrap).catch(function () { return null; });
    var jBounce = api('/pages?' + qs(rangeParams({ kind: 'all', sort: 'pv', limit: '200' }))).then(unwrap).catch(function () { return null; });
    var jBucket = api('/dimension?' + qs(rangeParams({ dim: 'engaged_bucket' }))).then(unwrap).then(function (d) {
      return { dim: 'engaged_bucket', rows: rowsOf(d) };
    }).catch(function (e) { return { dim: 'engaged_bucket', rows: null, _err: e.message }; });
    var jEvents = EVENT_NAMES.map(function (n) {
      return api('/events?' + qs(rangeParams({ name: n, limit: '20' }))).then(unwrap).then(function (d) {
        return { name: n, rows: rowsOf(d) };
      }).catch(function (e) { return { name: n, rows: [], _err: e.message }; });
    });

    Promise.all([jBook, jEntries, jExits, jBounce, jBucket].concat(jEvents)).then(function (rs) {
      setStatus('');
      var bk = rs[0] || {};
      var fs = section('章节漏斗', '按 manifest 章节顺序排列；每章 UV 与相对上一章留存（首章为 100%）');
      if (bk._error) {
        fs.appendChild(errBox('加载失败：' + bk._error + (bk._code === 400 ? '（书籍漏斗要求区间 ≤90 天）' : '')));
      } else {
        var chs = orderChapters(state.book, bk.chapters || []);
        if (chs.length) {
          var maxUv = chs.reduce(function (m, c) { return Math.max(m, Number(c.uv) || 0); }, 0);
          var prevUv = 0, maxDrop = -1, maxDropPid = '';
          chs.forEach(function (c, i) {
            if (i > 0) {
              var drop = prevUv > 0 ? (prevUv - (Number(c.uv) || 0)) / prevUv : 0;
              if (drop > maxDrop) { maxDrop = drop; maxDropPid = c.page_id || ''; }
            }
            prevUv = Number(c.uv) || 0;
          });
          fs.appendChild(table([
            { key: 'ch', label: '章节', fmt: function (v, x) { return pageTitle(x.page_id); } },
            { key: 'uv', label: 'UV', num: true, fmt: fmtInt, bar: true, barMax: maxUv || 1 },
            { key: 'retention', label: '留存', num: true, fmt: fmtPct },
            { key: 'pv', label: 'PV', num: true, fmt: fmtInt },
            { key: 'avg', label: '平均时长', num: true, fmt: fmtDur },
            { key: 'rate', label: '读完率', num: true, fmt: fmtPct }
          ], chs.map(function (c) {
            return { ch: c.chapter, page_id: c.page_id, uv: c.uv, retention: c.retention, pv: c.pv, avg: c.avg_engaged_ms, rate: c.read_end_rate };
          }), { onRowClick: function (x) { if (x.page_id) openPageDetail(x.page_id); } }));
          if (maxDropPid) {
            fs.appendChild(el('p', { class: 'adm-page-desc' }, '流失最大的一章：' + pageTitle(maxDropPid) + '（流失 ' + (maxDrop * 100).toFixed(1) + '%）'));
          }
          if (window.AdminCharts) {
            try {
              var cb = el('div', { class: 'adm-chart' });
              cb.appendChild(window.AdminCharts.bars({
                labels: chs.map(function (c) { return String(c.chapter || ''); }),
                values: chs.map(function (c) { return c.uv; })
              }));
              fs.appendChild(cb);
            } catch (e) { /* ignore */ }
          }
        } else {
          fs.appendChild(el('div', { class: 'adm-empty' }, '暂无漏斗数据'));
        }
      }
      wrap.appendChild(fs);

      // 入口 / 出口 Top（后端 sort=entries|exits）
      function ioSec(title, data) {
        var s = section(title);
        s.appendChild(table([
          { key: '_title', label: '页面' },
          { key: 'entries', label: '入口', num: true, fmt: fmtInt },
          { key: 'exits', label: '出口', num: true, fmt: fmtInt },
          { key: 'pv', label: 'PV', num: true, fmt: fmtInt }
        ], rowsOf(data).map(function (x) {
          return { _title: pageTitle(x.page_id), _pid: x.page_id, entries: x.entries, exits: x.exits, pv: x.pv };
        }), { onRowClick: function (x) { if (x._pid) openPageDetail(x._pid); } }));
        wrap.appendChild(s);
      }
      ioSec('入口 Top 10', rs[1]);
      ioSec('出口 Top 10', rs[2]);

      // 跳出率最高页：取 200 行客户端按 bounce_rate 排序
      var bSec = section('跳出率最高页', '/pages?limit=200 客户端按 bounce_rate 排序');
      var bRows = rowsOf(rs[3]).map(function (x) {
        return { _title: pageTitle(x.page_id), _pid: x.page_id, pv: x.pv, bounce: x.bounce_rate };
      });
      var hasBounce = bRows.some(function (x) { return x.bounce !== undefined && x.bounce !== null && x.bounce !== ''; });
      if (hasBounce) bRows.sort(function (a, b) { return (Number(b.bounce) || 0) - (Number(a.bounce) || 0); });
      bSec.appendChild(table([
        { key: '_title', label: '页面' },
        { key: 'pv', label: 'PV', num: true, fmt: fmtInt },
        { key: 'bounce', label: '跳出率', num: true, fmt: fmtPct }
      ], bRows.slice(0, 10), { onRowClick: function (x) { if (x._pid) openPageDetail(x._pid); } }));
      if (!hasBounce) bSec.appendChild(el('p', { class: 'adm-page-desc' }, '当前区间无可用跳出率数据。'));
      wrap.appendChild(bSec);

      // 有效阅读时长分布（dim=engaged_bucket）
      var dur = section('有效阅读时长分布', 'dim=engaged_bucket');
      var bj = rs[4] || {};
      if (bj.rows === null) {
        dur.appendChild(el('div', { class: 'adm-empty' }, '分布数据加载失败：' + (bj._err || 'unknown error') + '。'));
      } else if (!bj.rows.length) {
        dur.appendChild(el('div', { class: 'adm-empty' }, '暂无分布数据'));
      } else {
        var bmax = bj.rows.reduce(function (m, x) { return Math.max(m, Number(x.pv) || 0); }, 0);
        dur.appendChild(table([
          { key: 'value', label: '时长区间', fmt: function (v) { return dimValueLabel('engaged_bucket', v); } },
          { key: 'pv', label: 'PV', num: true, fmt: fmtInt, bar: true, barMax: bmax || 1 },
          { key: 'uv', label: 'UV', num: true, fmt: fmtInt },
          { key: 'sessions', label: '会话', num: true, fmt: fmtInt }
        ], bj.rows));
      }
      wrap.appendChild(dur);

      // 自定义事件与转化漏斗（/events）
      var evJobs = rs.slice(5);
      function evTotal(name) {
        for (var i = 0; i < evJobs.length; i++) {
          if (evJobs[i] && evJobs[i].name === name) {
            return (evJobs[i].rows || []).reduce(function (m, x) { return m + (Number(x.n) || 0); }, 0);
          }
        }
        return 0;
      }
      var fun = section('转化漏斗', '各事件区间总次数（/events 按 name 聚合）');
      var steps = ['auth_open', 'signup', 'cw_save', 'anno_create'].map(function (n) {
        return { step: EVENT_LABEL[n] || n, n: evTotal(n) };
      });
      var base = steps[0].n;
      fun.appendChild(table([
        { key: 'step', label: '步骤' },
        { key: 'n', label: '次数', num: true, fmt: fmtInt, bar: true, barMax: base || 1 },
        {
          key: '_rate', label: '相对上一步', num: true,
          fmt: function (v, x) { return x._rel === null ? '—' : fmtPct(x._rel); }
        }
      ], steps.map(function (s, i) {
        return { step: s.step, n: s.n, _rel: i === 0 ? null : (steps[i - 1].n > 0 ? s.n / steps[i - 1].n : 0) };
      })));
      wrap.appendChild(fun);

      evJobs.forEach(function (job) {
        if (!job) return;
        var s = section((EVENT_LABEL[job.name] || job.name) + ' Top');
        if (job._err) s.appendChild(errBox('加载失败：' + job._err));
        else s.appendChild(table([
          { key: 'ev_key', label: '目标' },
          { key: 'n', label: '次数', num: true, fmt: fmtInt },
          { key: 'uv', label: 'UV', num: true, fmt: fmtInt }
        ], (job.rows || []).map(function (x) { return { ev_key: x.ev_key || '（空）', n: x.n, uv: x.uv }; })));
        wrap.appendChild(s);
      });
    }).catch(function (e) {
      setStatus('');
      if (e.code === 403) content.appendChild(errBox('需要管理员权限。'));
      else if (e.code !== 401) content.appendChild(errBox(e.message || '加载失败', renderBehavior));
    });
  }

  /* ---- 注册用户页（PII） ---- */
  var USER_LIMIT = 50;

  function renderUsers() {
    content.textContent = '';
    var wrap = el('div', { class: 'adm-page' });
    wrap.appendChild(el('h2', null, '注册用户'));
    wrap.appendChild(el('div', { class: 'adm-pii' }, '个人阅读记录涉及宗教信仰相关敏感信息，仅用于牧养跟进，不得外传；你的每次查看都会被记录。'));
    content.appendChild(wrap);
    if (segGuard()) return;
    setStatus('载入中…');
    var r0 = resolveRange();

    var tabs = el('div', { class: 'adm-tabs' });
    [['pv', '按 PV'], ['days', '按天数'], ['engaged', '按时长'], ['recent', '最近活跃']].forEach(function (t) {
      var b = el('button', { type: 'button', class: state.userSort === t[0] ? 'active' : '' }, t[1]);
      b.addEventListener('click', function () { state.userSort = t[0]; state.userOffset = 0; rerender(); });
      tabs.appendChild(b);
    });
    wrap.appendChild(tabs);

    api('/users?' + qs(rangeParams({ sort: state.userSort, limit: String(USER_LIMIT), offset: String(state.userOffset) })))
      .then(unwrap).then(function (data) {
        setStatus('');
        var total = (data && data.total) || 0;
        var rows = rowsOf(data).map(function (x) {
          return {
            _id: x.user_id, nick: x.nickname || '（未设昵称）', uid: x.user_id,
            reg: x.registered || '—',
            roles: Array.isArray(x.roles) ? x.roles.join(',') : (x.roles || '—'),
            pv: x.pv, days: x.days, dur: x.engaged_ms, pages: x.pages,
            active: x.last_day || '—', notes: x.notes, ann: x.annotations
          };
        });
        var sec = section('用户列表（共 ' + total + '，当前 ' + (state.userOffset + 1) + '–' + (state.userOffset + rows.length) + '）');
        sec.appendChild(table([
          { key: 'nick', label: '昵称' },
          { key: 'uid', label: '用户 ID' },
          { key: 'reg', label: '注册时间' },
          { key: 'roles', label: '角色' },
          { key: 'pv', label: '区间 PV', num: true, fmt: fmtInt },
          { key: 'days', label: '活跃天数', num: true, fmt: fmtInt },
          { key: 'dur', label: '阅读时长', num: true, fmt: fmtDur },
          { key: 'pages', label: '页面数', num: true, fmt: fmtInt },
          { key: 'active', label: '最近访问' },
          { key: 'notes', label: '备注', fmt: function (v) { return (v === undefined || v === null || v === '') ? '—' : String(v); } },
          { key: 'ann', label: '批注', fmt: function (v) { return (v === undefined || v === null || v === '') ? '—' : String(v); } }
        ], rows, { onRowClick: function (x) { if (x._id) openUserDetail(x._id, x.nick); } }));
        var pager = el('div', { class: 'adm-filter-actions' });
        var prevB = el('button', { type: 'button', disabled: state.userOffset <= 0 ? 'disabled' : null }, '上一页');
        prevB.addEventListener('click', function () {
          state.userOffset = Math.max(0, state.userOffset - USER_LIMIT);
          rerender();
        });
        var nextB = el('button', { type: 'button', disabled: (state.userOffset + rows.length >= total) ? 'disabled' : null }, '下一页');
        nextB.addEventListener('click', function () {
          state.userOffset += USER_LIMIT;
          rerender();
        });
        pager.appendChild(prevB);
        pager.appendChild(nextB);
        var exp = el('button', { class: 'adm-btn', type: 'button' }, '导出 CSV（后端，最多 2000 行）');
        exp.addEventListener('click', function () {
          downloadExport('/export?type=users&' + qs(rangeParams({ sort: state.userSort })), 'analytics-users-' + r0.from + '-' + r0.to + '.csv', sec);
        });
        pager.appendChild(exp);
        sec.appendChild(pager);
        wrap.appendChild(sec);
      }).catch(function (e) {
        setStatus('');
        if (e.code === 403) content.appendChild(errBox('需要更高权限（未配置 ANALYTICS_PII_ADMINS）。'));
        else if (e.code !== 401) content.appendChild(errBox(e.message || '加载失败', renderUsers));
      });
  }

  function openUserDetail(id, nick) {
    var wrap = el('div', { class: 'adm-modal-wrap' });
    var modal = el('div', { class: 'adm-modal', role: 'dialog', 'aria-label': '单用户轨迹' });
    var head = el('div', { class: 'adm-modal-head' });
    head.appendChild(el('h3', null, '用户轨迹：' + nick));
    var close = el('button', { class: 'adm-modal-close', type: 'button', 'aria-label': '关闭' }, '×');
    close.addEventListener('click', function () { wrap.remove(); });
    wrap.addEventListener('click', function (e) { if (e.target === wrap) wrap.remove(); });
    head.appendChild(close);
    modal.appendChild(head);
    modal.appendChild(el('div', { class: 'adm-pii' }, '个人阅读记录涉及宗教信仰相关敏感信息，仅用于牧养跟进，不得外传；你的每次查看都会被记录。'));
    var body = el('div', { class: 'adm-loading' }, '载入中…');
    modal.appendChild(body);
    wrap.appendChild(modal);
    document.body.appendChild(wrap);

    api('/users/' + esc(id) + '?' + qs(rangeParams())).then(unwrap).then(function (data) {
      body.textContent = '';
      var d = data || {};
      var u = d.user || {};
      var kv = el('dl', { class: 'adm-kv' });
      kv.appendChild(el('dt', null, '用户 ID'));
      kv.appendChild(el('dd', null, u.id || id));
      kv.appendChild(el('dt', null, '昵称'));
      kv.appendChild(el('dd', null, u.nickname || '（未设昵称）'));
      kv.appendChild(el('dt', null, '注册时间'));
      kv.appendChild(el('dd', null, u.created_at || '—'));
      kv.appendChild(el('dt', null, '角色'));
      var roles = Array.isArray(u.roles) ? u.roles.join(',') : (u.roles || '—');
      kv.appendChild(el('dd', null, roles));
      body.appendChild(kv);

      var s1 = section('阅读轨迹（按天）');
      s1.appendChild(table([
        { key: 'day', label: '日期' },
        { key: 'pv', label: 'PV', num: true, fmt: fmtInt },
        { key: 'engaged_ms', label: '阅读时长', num: true, fmt: fmtDur },
        { key: 'read_end', label: '读完', num: true, fmt: fmtInt },
        {
          key: 'pages', label: '当日页面',
          render: function (v) {
            if (!Array.isArray(v) || !v.length) return null;
            var box = el('span', null);
            v.slice(0, 10).forEach(function (p) {
              box.appendChild(el('div', null, pageTitle(p.page_id) + ' ×' + p.pv));
            });
            return box;
          }
        }
      ], (d.days || []).map(function (t) {
        return { day: t.day, pv: t.pv, engaged_ms: t.engaged_ms, read_end: t.read_end, pages: t.pages };
      })));
      body.appendChild(s1);
      var s2 = section('各书进度');
      s2.appendChild(table([
        { key: 'book', label: '书' },
        { key: 'chapters', label: '读过章节', num: true, fmt: fmtInt },
        { key: 'pv', label: 'PV', num: true, fmt: fmtInt },
        { key: 'engaged_ms', label: '阅读时长', num: true, fmt: fmtDur }
      ], (d.books || []).map(function (b) { return { book: b.book || '', chapters: b.chapters, pv: b.pv, engaged_ms: b.engaged_ms }; })));
      body.appendChild(s2);
    }).catch(function (e) {
      body.textContent = '';
      if (e.code === 403) body.appendChild(errBox('需要更高权限（未配置 ANALYTICS_PII_ADMINS）。'));
      else if (e.code !== 401) body.appendChild(errBox(e.message || '加载失败'));
    });
  }

  /* ---- 实时页 ---- */
  function renderRealtime() {
    content.textContent = '';
    var wrap = el('div', { class: 'adm-page' });
    wrap.appendChild(el('h2', null, '实时'));
    wrap.appendChild(el('p', { class: 'adm-page-desc' }, '每 30 秒刷新。不含用户身份。'));
    content.appendChild(wrap);

    function load() {
      api('/realtime').then(unwrap).then(function (d) {
        d = d || {};
        wrap.textContent = '';
        wrap.appendChild(el('h2', null, '实时'));
        wrap.appendChild(el('p', { class: 'adm-page-desc' }, '每 30 秒刷新。不含用户身份。'));
        kpiCards(wrap, [{ label: '5 分钟在线访客', value: fmtInt(d.online_5m) }]);
        var s1 = section('最近 30 分钟每分钟 PV');
        var pm = Array.isArray(d.per_minute) ? d.per_minute : [];
        if (pm.length && window.AdminCharts) {
          try {
            var cb = el('div', { class: 'adm-chart' });
            cb.appendChild(window.AdminCharts.bars({
              labels: pm.map(function (x) { return x.minute_ago === 0 ? '现在' : '-' + x.minute_ago + '分'; }),
              values: pm.map(function (x) { return x.pv; })
            }));
            s1.appendChild(cb);
          } catch (e) { s1.appendChild(el('div', { class: 'adm-empty' }, '暂无数据')); }
        } else {
          s1.appendChild(el('div', { class: 'adm-empty' }, '暂无数据'));
        }
        wrap.appendChild(s1);
        var s2 = section('正在阅读的页面（近 30 分钟）');
        s2.appendChild(table([
          { key: 'page_id', label: '页面', fmt: function (v) { return pageTitle(v); } },
          { key: 'pv', label: 'PV', num: true, fmt: fmtInt },
          { key: 'uv', label: 'UV', num: true, fmt: fmtInt }
        ], (d.pages || []).map(function (x) { return { page_id: x.page_id, pv: x.pv, uv: x.uv }; })));
        wrap.appendChild(s2);
        var s3 = section('最近 20 条访问');
        s3.appendChild(table([
          { key: 'ts', label: '时间(UTC+8)', fmt: fmtClock },
          { key: 'page_id', label: '页面', fmt: function (v) { return pageTitle(v); } },
          { key: 'prev_page_id', label: '上一页', fmt: function (v) { return v ? pageTitle(v) : '（直接）'; } },
          { key: 'country', label: '国家' },
          { key: 'region', label: '省份', fmt: function (v) { return regionName(v); } },
          { key: 'device', label: '设备' },
          { key: 'os', label: '系统' },
          { key: 'browser', label: '浏览器' },
          { key: 'in_app', label: '应用内' },
          { key: 'lang', label: '语言' },
          { key: 'ref_type', label: '来源', fmt: function (v) { return dimValueLabel('ref_type', v); } },
          { key: 'screen', label: '屏幕' },
          { key: 'engaged_ms', label: '有效时长', num: true, fmt: fmtDur },
          { key: 'max_scroll', label: '最大滚动', fmt: function (v) { return (v === undefined || v === null || v === '') ? '—' : String(v); } },
          { key: 'read_end', label: '读完', fmt: function (v) { return v ? '是' : '否'; } }
        ], (d.recent || []).slice(0, 20).map(function (x) {
          return {
            ts: x.ts, page_id: x.page_id, prev_page_id: x.prev_page_id,
            country: x.country || '—', region: x.region, device: x.device || '—',
            os: x.os || '—', browser: x.browser || '—', in_app: x.in_app || '—',
            lang: x.lang || '—', ref_type: x.ref_type, screen: x.screen || '—',
            engaged_ms: x.engaged_ms, max_scroll: x.max_scroll, read_end: x.read_end
          };
        })));
        wrap.appendChild(s3);
      }).catch(function (e) {
        if (e.code === 403) wrap.appendChild(errBox('需要管理员权限。'));
        else if (e.code !== 401) wrap.appendChild(errBox(e.message || '加载失败', load));
      });
    }
    load();
    stopRealtime();
    realtimeTimer = setInterval(function () {
      if (state.page === 'realtime' && token()) load();
    }, 30000);
  }

  /* ---- 设置页 ---- */
  function renderSettings() {
    content.textContent = '';
    setStatus('');
    var r = resolveRange();
    var wrap = el('div', { class: 'adm-page' });
    wrap.appendChild(el('h2', null, '设置'));
    content.appendChild(wrap);

    // 数据保留说明：口径来自 functions/_utils/rollup.js 常量，无臆造端点
    var s1 = section('数据保留说明');
    var dl = el('dl', { class: 'adm-kv' });
    [
      ['原始事件', '保留 90 天，到期自动清理'],
      ['访客档案', '最后出现后 400 天'],
      ['日汇总', '永久保留，不含个人标识'],
      ['管理审计', '保留 1 年（服务端记录具名用户查看与导出）'],
      ['时间口径', '一律按 UTC+8 切日']
    ].forEach(function (kv) {
      dl.appendChild(el('dt', null, kv[0]));
      dl.appendChild(el('dd', null, kv[1]));
    });
    s1.appendChild(dl);
    wrap.appendChild(s1);

    var s2 = section('汇总状态', '缺失日可手动重算（POST /rollup）');
    var dl2 = el('dl', { class: 'adm-kv' });
    dl2.appendChild(el('dt', null, '当前区间'));
    dl2.appendChild(el('dd', null, r.from + ' 至 ' + r.to));
    dl2.appendChild(el('dt', null, '待回补天数'));
    var p = Pending.latest && Pending.latest.pending_rollup_days;
    dl2.appendChild(el('dd', null, (typeof p === 'number') ? String(p) : '未知（浏览任意数据页后显示各响应 meta 值）'));
    s2.appendChild(dl2);
    var rb = el('button', { class: 'adm-btn', type: 'button' }, '立即重算当前区间');
    rb.addEventListener('click', function () {
      var rr = resolveRange();
      rb.disabled = true;
      api('/rollup', { method: 'POST', body: { from: rr.from, to: rr.to } }).then(function (j) {
        rb.disabled = false;
        var d = unwrap(j) || {};
        s2.appendChild(el('p', { class: 'adm-page-desc' }, '已重算 ' + ((d.rolled || []).length) + ' 天；待回补 ' + (d.pending_rollup_days !== undefined ? d.pending_rollup_days : '—') + ' 天。'));
      }).catch(function (e) {
        rb.disabled = false;
        s2.appendChild(errBox(e.code === 403 ? '需要管理员权限。' : (e.message || '重算失败')));
      });
    });
    s2.appendChild(rb);
    wrap.appendChild(s2);

    var s3 = section('本设备');
    var row = el('div', { class: 'adm-switch-row' });
    row.appendChild(el('span', null, '本设备不计入统计'));
    var sw = el('input', { type: 'checkbox' });
    try { sw.checked = localStorage.getItem(OPTOUT_KEY) === '1'; } catch (e) { /* ignore */ }
    sw.addEventListener('change', function () {
      try { localStorage.setItem(OPTOUT_KEY, sw.checked ? '1' : '0'); } catch (e2) { /* ignore */ }
    });
    row.appendChild(sw);
    s3.appendChild(row);
    wrap.appendChild(s3);
  }

  /* ---------------- 启动 ---------------- */

  function bindTopbar() {
    $('adm-range').addEventListener('change', function () {
      state.preset = $('adm-range').value;
      if (state.preset === 'custom') {
        var r = resolveRange();
        state.from = r.from; state.to = r.to;
      }
      writeURL(); syncTopbar(); rerender();
    });
    function customChanged() {
      if (state.preset !== 'custom') return;
      if (parseDay($('adm-from').value) && parseDay($('adm-to').value)) {
        state.from = $('adm-from').value;
        state.to = $('adm-to').value;
        writeURL(); rerender();
      }
    }
    $('adm-from').addEventListener('change', customChanged);
    $('adm-to').addEventListener('change', customChanged);
    $('adm-compare').addEventListener('change', function () { state.compare = $('adm-compare').checked; writeURL(); rerender(); });
    $('adm-admins').addEventListener('change', function () { state.admins = $('adm-admins').checked; writeURL(); rerender(); });
    $('adm-filter-btn').addEventListener('click', function () {
      var p = $('adm-filter-panel');
      p.hidden = !p.hidden;
      $('adm-filter-btn').setAttribute('aria-expanded', String(!p.hidden));
    });
    $('adm-seg-apply').addEventListener('click', function () { applySegFromInputs(); writeURL(); syncTopbar(); rerender(); });
    $('adm-seg-clear').addEventListener('click', function () {
      state.seg = {};
      writeURL(); syncTopbar(); rerender();
    });
    $('adm-logout').addEventListener('click', function () {
      try { localStorage.removeItem(TOKEN_KEY); } catch (e) { /* ignore */ }
      $('adm-user').textContent = '';
      $('adm-logout').hidden = true;
      showLogin();
    });
    $('adm-nav-toggle').addEventListener('click', function () {
      var open = document.body.classList.toggle('adm-nav-open');
      $('adm-nav-toggle').setAttribute('aria-expanded', String(open));
      $('adm-scrim').hidden = !open;
    });
    $('adm-scrim').addEventListener('click', function () {
      document.body.classList.remove('adm-nav-open');
      $('adm-scrim').hidden = true;
    });
    Array.prototype.forEach.call(document.querySelectorAll('#adm-nav a'), function (a) {
      a.addEventListener('click', function () {
        state.page = a.getAttribute('data-page');
        state.userOffset = 0;
        writeURL(); rerender();
        $('adm-main').focus();
      });
    });
    window.addEventListener('hashchange', function () {
      var h = (location.hash || '').replace(/^#\/?/, '').split('?')[0];
      if (h && h !== state.page && PAGES.some(function (p) { return p[0] === h; })) {
        state.page = h;
        state.userOffset = 0;
        writeURL(); rerender();
      }
    });

    // 登录表单：POST /api/auth/signin {email,password}，成功响应含 token
    $('adm-login').addEventListener('submit', function (e) {
      e.preventDefault();
      var email = $('adm-email').value.trim();
      var password = $('adm-password').value;
      $('adm-login-error').hidden = true;
      fetch('/api/auth/signin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email, password: password })
      }).then(function (resp) {
        return resp.json().catch(function () { return {}; }).then(function (j) {
          if (!resp.ok) throw new Error((j && j.error) || '登录失败');
          return j;
        });
      }).then(function (j) {
        var t = (j && (j.token || (j.data && j.data.token))) || '';
        if (!t) throw new Error('登录响应缺少 token');
        try { localStorage.setItem(TOKEN_KEY, t); } catch (e2) { /* ignore */ }
        try { $('adm-user').textContent = email; } catch (e3) { /* ignore */ }
        $('adm-logout').hidden = false;
        hideLogin();
        fetchProfile();
        rerender();
      }).catch(function (err) {
        var m = $('adm-login-error');
        m.textContent = err.message || '登录失败';
        m.hidden = false;
      });
    });
  }

  function boot() {
    content = $('adm-content');
    statusBox = $('adm-status');
    readURL();
    bindTopbar();
    syncTopbar();
    // 标题映射并行拉取，失败不阻塞
    loadTitleMap().then(function () { /* ready */ });
    if (!token()) {
      showLogin();
      return;
    }
    try { $('adm-logout').hidden = false; } catch (e) { /* ignore */ }
    hideLogin();
    fetchProfile();
    writeURL();
    rerender();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
