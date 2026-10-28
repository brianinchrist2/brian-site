// 站点访问分析：纯函数（无 I/O），见设计文档 §5.2 / §5.6。
// UA 解析、来源分类、page_id 校验、UTC+8 切日、语言归一。

export const HOSTS = ['jiadongli.online', 'organicchurch.dpdns.org'];

// 自定义事件名白名单（§5.4）
export const EVENT_NAMES = new Set([
  'outbound', 'download', 'search',
  'auth_open', 'signup', 'signin',
  'cw_open', 'cw_save', 'anno_create',
]);

const BOT_RE = /bot|spider|crawl|slurp|headless|lighthouse|pagespeed|python|curl|wget|httpclient|preview/i;

export function isBot(ua) {
  if (!ua || typeof ua !== 'string' || !ua.trim()) return true;
  return BOT_RE.test(ua);
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(v) {
  return typeof v === 'string' && UUID_RE.test(v);
}

// page_id 服务端正则（§5.2）
const PAGE_ID_RE = /^(home|blog|bookshelf|library|post:\d{1,8}|book:[a-z0-9_]{1,40}|ch:[a-z0-9_]{1,40}\/[A-Za-z0-9_-]{1,60}|page:\/[A-Za-z0-9_\-/]{1,120})$/;

export function isValidPageId(p) {
  return typeof p === 'string' && PAGE_ID_RE.test(p);
}

// UA → { device, os, browser, in_app }（规则见 §5.6 第 6 条）
export function parseUA(ua) {
  const s = String(ua || '');

  // 应用内浏览器：微信 vs 企业微信、QQ 内置 vs QQ 浏览器、微博、钉钉、飞书、FB、IG、Line
  let in_app = '';
  if (/MicroMessenger/i.test(s)) {
    in_app = /wxwork/i.test(s) ? 'wxwork' : 'wechat';
  } else if (/QQ\//i.test(s)) {
    in_app = 'qq';
  } else if (/Weibo/i.test(s)) {
    in_app = 'weibo';
  } else if (/DingTalk/i.test(s)) {
    in_app = 'dingtalk';
  } else if (/Lark|Feishu/i.test(s)) {
    in_app = 'feishu';
  } else if (/FBAN|FBAV/i.test(s)) {
    in_app = 'facebook';
  } else if (/Instagram/i.test(s)) {
    in_app = 'instagram';
  } else if (/Line\//i.test(s)) {
    in_app = 'line';
  }

  let device = 'desktop';
  if (/iPad|Tablet|PlayBook|Kindle|Silk/i.test(s)) {
    device = 'tablet';
  } else if (/Mobile|iPhone|iPod|Android|HarmonyOS|Phone/i.test(s)) {
    device = 'mobile';
  }

  let os = 'other';
  if (/HarmonyOS|OpenHarmony/i.test(s)) {
    os = 'HarmonyOS';
  } else if (/iPhone|iPad|iPod/i.test(s)) {
    os = 'iOS';
  } else if (/Android/i.test(s)) {
    os = 'Android';
  } else if (/Windows/i.test(s)) {
    os = 'Windows';
  } else if (/Macintosh|Mac OS/i.test(s)) {
    os = 'macOS';
  } else if (/Linux/i.test(s)) {
    os = 'Linux';
  }

  // 顺序重要：Edge / QQBrowser / UC / Quark / Samsung 的 UA 都含 Chrome，
  // 必须先判；in_app 浏览器仍按底层引擎归类。
  let browser = 'other';
  if (/Edg\//i.test(s)) {
    browser = 'Edge';
  } else if (/Firefox|FxiOS/i.test(s)) {
    browser = 'Firefox';
  } else if (/SamsungBrowser/i.test(s)) {
    browser = 'Samsung';
  } else if (/UCBrowser|UC /i.test(s)) {
    browser = 'UC';
  } else if (/Quark/i.test(s)) {
    browser = 'Quark';
  } else if (/QQBrowser/i.test(s)) {
    browser = 'QQBrowser';
  } else if (/Chrome|CriOS/i.test(s)) {
    browser = 'Chrome';
  } else if (/Safari/i.test(s)) {
    browser = 'Safari';
  }

  return { device, os, browser, in_app };
}

// 语言归一（§5.6 第 6 条）
export function normalizeLang(l) {
  if (!l || typeof l !== 'string') return '';
  const ll = l.toLowerCase().replace(/_/g, '-');
  if (ll === 'zh-cn' || ll === 'zh-sg' || ll === 'zh' || ll.startsWith('zh-hans')) return 'zh-Hans';
  if (ll === 'zh-tw' || ll === 'zh-hk' || ll === 'zh-mo' || ll.startsWith('zh-hant')) return 'zh-Hant';
  if (ll === 'en' || ll.startsWith('en-')) return 'en';
  return ll.split('-')[0] || '';
}

// 屏宽分桶（§5.6 第 6 条）
export function screenBucket(w) {
  const n = Number(w);
  if (!Number.isFinite(n) || n <= 0) return '';
  if (n < 768) return 's';
  if (n < 1200) return 'm';
  return 'l';
}

// UTC+8 切日：day 为 YYYY-MM-DD（§5.6 第 6 条）
export function dayKey(ts) {
  return new Date(Number(ts) + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

const SEARCH_HOSTS = ['baidu', 'google', 'bing', 'sogou', 'so.com', 'sm.cn', 'duckduckgo', 'yandex'];
const SOCIAL_HOSTS = ['weibo', 't.cn', 'zhihu', 'douban', 'xiaohongshu', 'facebook', 'x.com', 't.co', 'youtube'];

// 来源分类（§5.6 第 6 条）：有 pp → internal；
// 微信通常抹掉 referrer，无来源但 in_app 是微信/企业微信也算 wechat。
export function classifyRef({ prevPageId, refHost, inApp } = {}) {
  if (prevPageId) return 'internal';
  const rh = String(refHost || '').toLowerCase();
  if (rh) {
    if (SEARCH_HOSTS.some((h) => rh.includes(h))) return 'search';
    if (SOCIAL_HOSTS.some((h) => rh.includes(h))) return 'social';
    if (rh.includes('weixin.qq.com')) return 'wechat';
    return 'other';
  }
  if (inApp === 'wechat' || inApp === 'wxwork') return 'wechat';
  return 'direct';
}

// JWT payload → roles JSON 文本或 null
export function rolesJson(payload) {
  const roles = payload && payload.roles;
  if (!Array.isArray(roles)) return null;
  const arr = roles.filter((r) => typeof r === 'string');
  return arr.length ? JSON.stringify(arr) : null;
}
