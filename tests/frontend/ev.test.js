import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';

// ev.js 是经典 IIFE 脚本，挂载 window.SiteEv；在 happy-dom 环境中 eval 其源码以加载
const SRC = readFileSync(
  join(process.cwd(), 'brianinchrist/organicchurch/assets/js/ev.js'),
  'utf-8'
);

let fetchMock;
let beaconMock;
let navStubs = [];
let origIO;

function stubNav(key, value) {
  try {
    const desc = Object.getOwnPropertyDescriptor(navigator, key);
    navStubs.push([key, desc]);
    Object.defineProperty(navigator, key, { value, configurable: true, writable: true });
  } catch {
    try { navigator[key] = value; } catch { /* ignore */ }
  }
}

function setVisibility(state) {
  Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
}

function setURL(url) {
  if (window.happyDOM && window.happyDOM.setURL) window.happyDOM.setURL(url);
  else window.history.pushState({}, '', url);
}

// 每次 eval 前重置：新实例取代 window.SiteEv，旧实例的定时器/监听器靠身份判断自动失效
function load({ url = 'https://example.com/', force = true } = {}) {
  delete window.SiteEv;
  document.body.innerHTML = '';
  localStorage.clear();
  fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
  globalThis.fetch = fetchMock;
  beaconMock = vi.fn(() => true);
  navigator.sendBeacon = beaconMock;
  setURL(url);
  setVisibility('visible');
  try { Object.defineProperty(window, 'innerHeight', { value: 800, configurable: true }); } catch { /* ignore */ }
  if (force) localStorage.setItem('ev_force', '1');
  (0, eval)(SRC);
  return window.SiteEv;
}

function pvBody(callIndex = 0) {
  return JSON.parse(fetchMock.mock.calls[callIndex][1].body);
}

beforeEach(() => {
  vi.useRealTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals?.();
  for (const [key, desc] of navStubs.splice(0)) {
    try {
      if (desc) Object.defineProperty(navigator, key, desc);
      else delete navigator[key];
    } catch { /* ignore */ }
  }
  if (origIO !== undefined) {
    try { window.IntersectionObserver = origIO; } catch { /* ignore */ }
    origIO = undefined;
  }
  document.body.innerHTML = '';
});

describe('ev.js 不发送的情形', () => {
  it('GPC 开启时不发任何请求', () => {
    stubNav('globalPrivacyControl', true);
    load({ force: true });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(beaconMock).not.toHaveBeenCalled();
  });

  it('DNT=1 时不发任何请求', () => {
    stubNav('doNotTrack', '1');
    load({ force: true });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('localStorage.ev_optout=1 时不发任何请求', () => {
    load({ force: true });
    fetchMock.mockClear();
    localStorage.setItem('ev_optout', '1');
    delete window.SiteEv;
    (0, eval)(SRC);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('webdriver 默认不发，ev_force=1 后恢复发送', () => {
    stubNav('webdriver', true);
    load({ force: false });
    expect(fetchMock).not.toHaveBeenCalled();
    // track 也不应发送
    window.SiteEv.track('outbound', 'x.com');
    expect(fetchMock).not.toHaveBeenCalled();

    load({ force: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(pvBody().t).toBe('pv');
  });
});

describe('ev.js pageview 载荷', () => {
  it('立即发送 pageview，带访客/会话/pv 三级 ID', () => {
    load({ url: 'https://example.com/organicchurch/posts/post.html?id=7323' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, opts] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/ev');
    expect(opts.method).toBe('POST');
    expect(opts.keepalive).toBe(true);
    const b = JSON.parse(opts.body);
    expect(b.t).toBe('pv');
    expect(b.p).toBe('post:7323');
    expect(typeof b.id).toBe('string');
    expect(typeof b.vid).toBe('string');
    expect(typeof b.sid).toBe('string');
    expect(b.ns).toBe(1);
    expect(localStorage.getItem('ev_vid')).toBe(b.vid);
  });

  it('登录用户自动带 Authorization（与阅读器共用 auth_token 键）', () => {
    delete window.SiteEv;
    document.body.innerHTML = '';
    localStorage.clear();
    fetchMock = vi.fn(async () => new Response('{}'));
    globalThis.fetch = fetchMock;
    setURL('https://example.com/');
    setVisibility('visible');
    localStorage.setItem('ev_force', '1');
    localStorage.setItem('auth_token', 'jwt-abc');
    (0, eval)(SRC);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][1].headers['Authorization']).toBe('Bearer jwt-abc');
  });

  it('UTM 参数截断到 40 字符', () => {
    const long = 'x'.repeat(100);
    load({ url: `https://example.com/?utm_source=${long}&utm_medium=g&utm_campaign=${long}` });
    const b = pvBody();
    expect(b.us).toBe('x'.repeat(40));
    expect(b.um).toBe('g');
    expect(b.uc).toBe('x'.repeat(40));
  });
});

describe('ev.js page_id 规范化（§5.2）', () => {
  it('覆盖设计文档的各行', () => {
    load();
    const id = window.SiteEv._id;
    expect(id('/', '')).toBe('home');
    expect(id('/index.html', '')).toBe('home');
    expect(id('/organicchurch/', '')).toBe('blog');
    expect(id('/organicchurch/posts/post.html', '?id=7323')).toBe('post:7323');
    expect(id('/organicchurch/posts/post', '?id=7323')).toBe('post:7323');
    expect(id('/organicchurch/library/reader.html', '?book=lordship_gospel&ch=ch03')).toBe('ch:lordship_gospel/ch03');
    expect(id('/organicchurch/library/reader', '?book=lordship_gospel')).toBe('book:lordship_gospel');
    expect(id('/organicchurch/bookshelf/', '')).toBe('bookshelf');
    expect(id('/organicchurch/bookshelf/index.html', '')).toBe('bookshelf');
    expect(id('/organicchurch/library/', '')).toBe('library');
    expect(id('/reset.html', '?token=secret')).toBe('page:/reset');
    expect(id('/organicchurch/library/oikos_church/lectures/slides/lecture-1.html', '')).toBe(
      'page:/organicchurch/library/oikos_church/lectures/slides/lecture-1'
    );
  });

  it('非法 book/ch 退化为 page:，不抛错', () => {
    load();
    const id = window.SiteEv._id;
    expect(id('/organicchurch/library/reader', '?book=bad!name')).toBe('page:/organicchurch/library/reader');
    expect(id('/organicchurch/posts/post.html', '?id=abc')).toBe('page:/organicchurch/posts/post');
  });
});

describe('ev.js 有效阅读时长与滚动', () => {
  it('可见时计时、隐藏时暂停、恢复后继续', () => {
    vi.useFakeTimers();
    load({ url: 'https://example.com/' });
    const S = window.SiteEv._s;
    vi.advanceTimersByTime(5000);
    expect(S.ms).toBe(5000);
    setVisibility('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    vi.advanceTimersByTime(5000);
    expect(S.ms).toBe(5000);
    setVisibility('visible');
    document.dispatchEvent(new Event('scroll'));
    vi.advanceTimersByTime(3000);
    expect(S.ms).toBe(8000);
  });

  it('30 秒无交互后暂停，有交互后恢复', () => {
    vi.useFakeTimers();
    load();
    const S = window.SiteEv._s;
    vi.advanceTimersByTime(31000);
    // 30s 内有 tick：第 1..30 秒计入（now-act 从 1s 到 30s，<30000 在第 30 秒时恰为 30000 不计入）
    expect(S.ms).toBe(29000);
    document.dispatchEvent(new Event('keydown'));
    vi.advanceTimersByTime(2000);
    expect(S.ms).toBe(31000);
  });

  it('pagehide 时用 sendBeacon 发送 engage', () => {
    vi.useFakeTimers();
    load();
    vi.advanceTimersByTime(4000);
    window.dispatchEvent(new Event('pagehide'));
    expect(beaconMock).toHaveBeenCalledTimes(1);
    return beaconMock.mock.calls[0][1].text().then((text) => {
      const b = JSON.parse(text);
      expect(b.t).toBe('en');
      expect(b.ms).toBe(4000);
      expect(typeof b.sc).toBe('number');
    });
  });
});

describe('ev.js 读完判定（end 需哨兵可见且累计 ≥15 秒）', () => {
  function mockIO() {
    origIO = window.IntersectionObserver;
    let cb = null;
    window.IntersectionObserver = class {
      constructor(f) { cb = f; }
      observe() {}
      disconnect() {}
    };
    return () => cb;
  }

  it('哨兵可见 + 累计 ≥15 秒 → end=1', () => {
    vi.useFakeTimers();
    const getCb = mockIO();
    document.body.innerHTML = '<div data-ev-content style="height:2000px"></div>';
    // 有容器时不自动 contentReady，需显式调用（渲染方在 P3 调用）
    localStorage.clear();
    fetchMock = vi.fn(async () => new Response('{}'));
    globalThis.fetch = fetchMock;
    beaconMock = vi.fn(() => true);
    navigator.sendBeacon = beaconMock;
    setURL('https://example.com/organicchurch/posts/post.html?id=1');
    setVisibility('visible');
    localStorage.setItem('ev_force', '1');
    (0, eval)(SRC);
    window.SiteEv.contentReady();
    getCb()([{ isIntersecting: true }]);
    vi.advanceTimersByTime(15000);
    window.dispatchEvent(new Event('pagehide'));
    expect(beaconMock).toHaveBeenCalledTimes(1);
    return beaconMock.mock.calls[0][1].text().then((text) => {
      expect(JSON.parse(text).end).toBe(1);
    });
  });

  it('哨兵不可见 → end=0（即使时长足够）', () => {
    vi.useFakeTimers();
    mockIO();
    document.body.innerHTML = '<div data-ev-content style="height:2000px"></div>';
    localStorage.clear();
    fetchMock = vi.fn(async () => new Response('{}'));
    globalThis.fetch = fetchMock;
    beaconMock = vi.fn(() => true);
    navigator.sendBeacon = beaconMock;
    setURL('https://example.com/');
    setVisibility('visible');
    localStorage.setItem('ev_force', '1');
    (0, eval)(SRC);
    window.SiteEv.contentReady();
    // 不触发 IO 回调：哨兵不可见
    vi.advanceTimersByTime(20000);
    window.dispatchEvent(new Event('pagehide'));
    return beaconMock.mock.calls[0][1].text().then((text) => {
      expect(JSON.parse(text).end).toBe(0);
    });
  });

  it('哨兵可见但累计 <15 秒 → end=0', () => {
    vi.useFakeTimers();
    const getCb = mockIO();
    document.body.innerHTML = '<div data-ev-content style="height:2000px"></div>';
    localStorage.clear();
    fetchMock = vi.fn(async () => new Response('{}'));
    globalThis.fetch = fetchMock;
    beaconMock = vi.fn(() => true);
    navigator.sendBeacon = beaconMock;
    setURL('https://example.com/');
    setVisibility('visible');
    localStorage.setItem('ev_force', '1');
    (0, eval)(SRC);
    window.SiteEv.contentReady();
    getCb()([{ isIntersecting: true }]);
    vi.advanceTimersByTime(5000);
    window.dispatchEvent(new Event('pagehide'));
    return beaconMock.mock.calls[0][1].text().then((text) => {
      expect(JSON.parse(text).end).toBe(0);
    });
  });
});

describe('ev.js 会话续期（P3：活动续写 ev_ses，翻页不误判）', () => {
  function sidOf(callIndex = 0) {
    return JSON.parse(fetchMock.mock.calls[callIndex][1].body).sid;
  }
  // 模拟翻页：保留 localStorage（会话），只重置实例与 fetch 记录；
  // 旧实例的定时器/监听器靠 window.SiteEv 身份判断自动失效
  function reload() {
    delete window.SiteEv;
    document.body.innerHTML = '';
    fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
    globalThis.fetch = fetchMock;
    setVisibility('visible');
    (0, eval)(SRC);
    return window.SiteEv;
  }

  it('持续活动 40 分钟后翻页仍复用同一 session', () => {
    vi.useFakeTimers();
    load({ url: 'https://example.com/' });
    const sid1 = sidOf();
    for (let m = 0; m < 40; m++) {
      document.dispatchEvent(new Event('scroll'));
      vi.advanceTimersByTime(60000);
    }
    reload();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(sidOf()).toBe(sid1);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).ns).toBe(0);
    const ses = localStorage.getItem('ev_ses').split(',');
    expect(ses[0]).toBe(sid1);
  });

  it('无活动 40 分钟后翻页换新 session', () => {
    vi.useFakeTimers();
    load({ url: 'https://example.com/' });
    const sid1 = sidOf();
    vi.advanceTimersByTime(40 * 60000);
    reload();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const sid2 = sidOf();
    expect(sid2).not.toBe(sid1);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).ns).toBe(1);
  });

  it('pagehide 时固化会话时间（翻页瞬间不丢续期）', () => {
    vi.useFakeTimers();
    load({ url: 'https://example.com/' });
    const sid1 = sidOf();
    vi.advanceTimersByTime(10000);
    window.dispatchEvent(new Event('pagehide'));
    const ses = localStorage.getItem('ev_ses').split(',');
    expect(ses[0]).toBe(sid1);
    expect(Number(ses[1])).toBe(Date.now());
  });
});

describe('ev.js 自定义事件与点击委托', () => {
  it('track 只接受白名单事件名，key 截断 80 字符', () => {
    load();
    fetchMock.mockClear();
    window.SiteEv.track('not-a-real-event', 'x');
    expect(fetchMock).not.toHaveBeenCalled();
    window.SiteEv.track('outbound', 'y'.repeat(200));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const b = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(b.t).toBe('ev');
    expect(b.n).toBe('outbound');
    expect(b.k).toBe('y'.repeat(80));
  });

  it('站外链接点击上报 outbound（同源不报），本站文档上报 download', () => {
    load({ url: 'https://example.com/organicchurch/library/reader.html?book=bk' });
    fetchMock.mockClear();
    document.body.innerHTML =
      '<a id="ext" href="https://youtube.com/watch?v=1">外链</a>' +
      '<a id="same" href="/organicchurch/library/">站内</a>' +
      '<a id="pdf" href="/files/handout.PDF">讲义</a>';
    document.getElementById('ext').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    document.getElementById('same').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    document.getElementById('pdf').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const names = fetchMock.mock.calls.map((c) => JSON.parse(c[1].body).n);
    expect(names).toEqual(['outbound', 'download']);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).k).toBe('youtube.com');
  });

  it('DOM 异常时 track 不抛错', () => {
    load();
    const origQ = document.querySelector;
    document.querySelector = () => { throw new Error('dom broken'); };
    try {
      expect(() => window.SiteEv.track('search', '关键词')).not.toThrow();
      expect(() => window.SiteEv.contentReady()).not.toThrow();
      expect(() => document.dispatchEvent(new Event('visibilitychange'))).not.toThrow();
    } finally {
      document.querySelector = origQ;
    }
  });

  it('fetch 抛同步异常时不外抛', () => {
    load();
    globalThis.fetch = () => { throw new Error('net down'); };
    expect(() => window.SiteEv.track('search', 'abc')).not.toThrow();
  });
});
