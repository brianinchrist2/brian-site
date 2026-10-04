import { describe, it, expect, afterEach } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { Window } from 'happy-dom';

// 阅读器课件面板回归测试（P1-1 草稿丢失 / P1-2 失效态静默不存 / P1-3 ?book= 白名单 / P3-1 / P3-2）。
// 每个场景开一个独立的 happy-dom Window，加载真实的 reader-auth.js + reader.js，fetch 换成内存假服务器；
// "重新打开页面" = 新开一个 Window 并带上旧 Window 的 localStorage。
// 不用 vitest 的全局 window：Node ≥25 自带的 localStorage 访问器会遮住 happy-dom 的（全局下 localStorage 为 undefined）。
// DOMPurify 在 happy-dom 里不能正常净化，Markdown 净化另用真浏览器验证；这里只测"库缺失时退回纯文本"。

const LIB = join(process.cwd(), 'brianinchrist/organicchurch/library');
const SRC_AUTH = readFileSync(join(LIB, 'assets/js/reader-auth.js'), 'utf-8');
const SRC_READER = readFileSync(join(LIB, 'assets/js/reader.js'), 'utf-8');
const SRC_MARKED = readFileSync(join(LIB, 'assets/js/marked.min.js'), 'utf-8');
const BODY = readFileSync(join(LIB, 'reader.html'), 'utf-8')
  .match(/<body>([\s\S]*)<\/body>/)[1].replace(/<script[\s\S]*?<\/script>/g, '');

const DRAFT0 = 'cw_draft_u1_oikos_church_chapter01_guided_0';
const NOTE0 = 'oikos_church|chapter01|guided|0';

function jwt(sub) {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  return b64({ alg: 'HS256', typ: 'JWT' }) + '.' + b64({ sub, exp: Math.floor(Date.now() / 1000) + 3600 }) + '.sig';
}
function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}
function textHash(s) {   // 与 reader.js 相同的 FNV-1a
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36);
}

// 假服务器：静态请求读仓库里的真文件；/api/* 按 mode 回应
function makeServer() {
  const server = {
    notes: {},          // 'book|chapter|type|index' -> { content, updated_at }
    mode: 'up',         // 'up' | 'down'（网络错误）| 'auth'（全部 401）
    profile: 'ok',      // 'ok' | 'hang'（资料接口一直不返回）
    puts: [],           // 送达的 PUT：{ body, keepalive }
    requests: [],
    failStatic: null,   // 命中的静态路径返回 500
    staticOverride: {}, // 路径 -> 替换内容
  };
  server.fetch = async (url, opts = {}) => {
    url = String(url);
    server.requests.push(url);
    const method = (opts.method || 'GET').toUpperCase();
    if (url.startsWith('/api/')) {
      if (server.mode === 'down') throw new TypeError('Failed to fetch');
      if (url.startsWith('/api/user/profile')) {
        if (server.profile === 'hang') return new Promise(() => {});
        return server.mode === 'auth' ? json({ error: 'Invalid token' }, 401) : json({ success: true, user: { id: 'u1', nickname: 'N' } });
      }
      if (url.startsWith('/api/auth/signin')) return json({ success: true, token: jwt('u1'), user: { id: 'u1' } });
      if (url.startsWith('/api/courseware/notes')) {
        if (server.mode === 'auth') return json({ error: 'Invalid token' }, 401);
        if (method === 'PUT') {
          const b = JSON.parse(opts.body);
          server.puts.push({ body: b, keepalive: !!opts.keepalive });
          server.notes[[b.book, b.chapter, b.question_type, b.question_index].join('|')] =
            { content: b.content, updated_at: new Date().toISOString() };
          return json({ success: true });
        }
        const q = new URL(url, 'http://localhost').searchParams;
        const prefix = q.get('book') + '|' + q.get('chapter') + '|';
        const notes = Object.entries(server.notes).filter(([k]) => k.startsWith(prefix)).map(([k, v]) => {
          const p = k.split('|');
          return { question_type: p[2], question_index: Number(p[3]), content: v.content, updated_at: v.updated_at };
        });
        return json({ success: true, notes });
      }
      return json({ error: 'not found' }, 404);
    }
    const path = url.split('?')[0];
    if (server.failStatic && server.failStatic.test(path)) return new Response('err', { status: 500 });
    if (server.staticOverride[path] != null) return new Response(server.staticOverride[path], { status: 200 });
    try { return new Response(readFileSync(join(LIB, path), 'utf-8'), { status: 200 }); }
    catch { return new Response('not found', { status: 404 }); }
  };
  return server;
}

const windows = [];
afterEach(async () => { for (const w of windows.splice(0)) await w.happyDOM.close(); });

async function tick(n = 5) { for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0)); }
async function waitFor(fn, ms = 2000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('waitFor timeout');
    await new Promise((r) => setTimeout(r, 5));
  }
}

async function openReader(server, query, storage = {}, { marked = false } = {}) {
  const win = new Window({
    url: 'http://localhost/organicchurch/library/reader.html?' + query,
    settings: { navigation: { disableMainFrameNavigation: true } },
  });
  windows.push(win);
  for (const [k, v] of Object.entries(storage)) win.localStorage.setItem(k, v);
  win.document.body.innerHTML = BODY;
  win.fetch = server.fetch;
  win.eval(SRC_AUTH);
  if (marked) win.eval(SRC_MARKED);
  win.eval(SRC_READER);
  return win;
}
function snapshot(win) {
  const o = {};
  for (let i = 0; i < win.localStorage.length; i++) { const k = win.localStorage.key(i); o[k] = win.localStorage.getItem(k); }
  return o;
}
const inputs = (win) => Array.from(win.document.querySelectorAll('.rdr-cw-answer-input'));
const statusText = (win) => (win.document.querySelector('.rdr-cw-sync') || {}).textContent || '';
async function openChapter01(server, storage, book = 'oikos_church') {
  const win = await openReader(server, 'book=' + book + '&ch=01', storage);
  await waitFor(() => inputs(win).length > 0);
  await tick(10);   // 等 GET 合并完成
  return win;
}
function type(win, input, text) {
  input.value = text;
  input.dispatchEvent(new win.Event('input', { bubbles: true }));
}

describe('P1-3 ?book= 白名单', () => {
  for (const bad of ['../../x', '<img src=x onerror=alert(1)>', 'https://evil.example/x', '//evil.example/x', 'OIKOS_CHURCH', 'unknown_book']) {
    it(`rejects ${JSON.stringify(bad)} without any request`, async () => {
      const server = makeServer();
      const win = await openReader(server, 'book=' + encodeURIComponent(bad));
      await tick(10);
      expect(server.requests).toEqual([]);
      expect(win.document.querySelector('.rdr-error').textContent).toContain('未找到该书目');
      expect(win.document.querySelector('.rdr-error a').getAttribute('href')).toBe('reader.html');
    });
  }

  it('renders markdown as plain text (no live HTML) when DOMPurify is unavailable', async () => {
    const server = makeServer();
    const file = 'lordship_gospel/' + JSON.parse(readFileSync(join(LIB, 'lordship_gospel/manifest.json'), 'utf-8'))
      .parts[0].chapters[0].file;
    server.staticOverride[file] = '# T\n\nhello <img src=x onerror="window.__pwned=1"> <script>window.__pwned=2</script>\n';
    const chId = JSON.parse(readFileSync(join(LIB, 'lordship_gospel/manifest.json'), 'utf-8')).parts[0].chapters[0].id;
    const win = await openReader(server, 'book=lordship_gospel&ch=' + encodeURIComponent(chId), {}, { marked: true });
    const body = await waitFor(() => win.document.querySelector('.rdr-chapter-body'));
    expect(body.querySelector('img, script')).toBeNull();
    expect(body.textContent).toContain('<img src=x onerror=');
    expect(win.__pwned).toBeUndefined();
  });
});

describe('P1-1 草稿不丢', () => {
  it('flushes the draft with keepalive when jumping to the next chapter; it is there on reopen', async () => {
    const server = makeServer();
    const win = await openChapter01(server, { auth_token: jwt('u1') });
    type(win, inputs(win)[0], 'MY ANSWER');          // 不失焦，直接点"下一章"
    win.document.querySelector('#rdr-next').click();
    expect(win.location.search).toContain('ch=02');
    await tick(10);
    expect(server.puts).toEqual([{ keepalive: true,
      body: { book: 'oikos_church', chapter: 'chapter01', question_type: 'guided', question_index: 0, content: 'MY ANSWER' } }]);

    const again = await openChapter01(server, snapshot(win));
    expect(inputs(again)[0].value).toBe('MY ANSWER');
  });

  it('keeps the draft when the flush fails, shows it on reopen and syncs it then', async () => {
    const server = makeServer();
    const win = await openChapter01(server, { auth_token: jwt('u1') });
    server.mode = 'down';
    type(win, inputs(win)[0], 'WRITTEN OFFLINE');
    win.document.querySelector('#rdr-next').click();
    await tick(10);
    expect(JSON.parse(win.localStorage.getItem(DRAFT0)).v).toBe('WRITTEN OFFLINE');

    server.mode = 'up';
    const again = await openChapter01(server, snapshot(win));
    expect(inputs(again)[0].value).toBe('WRITTEN OFFLINE');
    await waitFor(() => server.notes[NOTE0]);
    expect(server.notes[NOTE0].content).toBe('WRITTEN OFFLINE');
    await waitFor(() => again.localStorage.getItem(DRAFT0) === null);
  });

  it('shows (and migrates) a pre-fix plain-text draft when the server has no record', async () => {
    const server = makeServer();
    const win = await openChapter01(server, { auth_token: jwt('u1'), cw_draft_u1_chapter01_guided_1: 'OLD-FORMAT DRAFT' });
    expect(inputs(win)[1].value).toBe('OLD-FORMAT DRAFT');
    await waitFor(() => server.notes['oikos_church|chapter01|guided|1']);
    expect(win.localStorage.getItem('cw_draft_u1_chapter01_guided_1')).toBeNull();
  });

  it('keeps a newer local draft over the older server copy it was based on', async () => {
    const server = makeServer();
    server.notes[NOTE0] = { content: 'OLD SERVER', updated_at: new Date().toISOString() };   // 时间上比草稿新，但草稿基于它
    const draft = JSON.stringify({ v: 'NEWER LOCAL', ts: Date.now() - 60000, sh: textHash('OLD SERVER') });
    const win = await openChapter01(server, { auth_token: jwt('u1'), [DRAFT0]: draft });
    expect(inputs(win)[0].value).toBe('NEWER LOCAL');
    await waitFor(() => server.notes[NOTE0].content === 'NEWER LOCAL');
  });

  it('lets the server win when it was edited elsewhere after the local draft', async () => {
    const server = makeServer();
    server.notes[NOTE0] = { content: 'EDITED ON PHONE', updated_at: new Date().toISOString() };
    const draft = JSON.stringify({ v: 'STALE LOCAL', ts: Date.now() - 60000, sh: textHash('BASE') });
    const win = await openChapter01(server, { auth_token: jwt('u1'), [DRAFT0]: draft });
    expect(inputs(win)[0].value).toBe('EDITED ON PHONE');
    expect(win.localStorage.getItem(DRAFT0)).toBeNull();
    expect(server.puts).toEqual([]);
  });

  it('saves normally on blur and clears the draft', async () => {
    const server = makeServer();
    const win = await openChapter01(server, { auth_token: jwt('u1') });
    const ta = inputs(win)[2];
    type(win, ta, 'NORMAL SAVE');
    ta.dispatchEvent(new win.Event('change', { bubbles: true }));
    await waitFor(() => statusText(win) === '已保存');
    expect(server.puts).toEqual([{ keepalive: false,
      body: { book: 'oikos_church', chapter: 'chapter01', question_type: 'guided', question_index: 2, content: 'NORMAL SAVE' } }]);
    expect(win.localStorage.getItem('cw_draft_u1_oikos_church_chapter01_guided_2')).toBeNull();
  });
});

describe('P1-2 失效 / 离线', () => {
  it('on 401 keeps the token and the draft and asks to log in again; re-login syncs it', async () => {
    const server = makeServer();
    server.mode = 'auth';
    const token = jwt('u1');
    const win = await openChapter01(server, { auth_token: token });
    await waitFor(() => statusText(win).includes('登录已过期，草稿已存本地'));
    type(win, inputs(win)[0], 'TYPED WHILE EXPIRED');
    inputs(win)[0].dispatchEvent(new win.Event('change', { bubbles: true }));
    await tick(10);
    expect(win.localStorage.getItem('auth_token')).toBe(token);
    expect(JSON.parse(win.localStorage.getItem(DRAFT0)).v).toBe('TYPED WHILE EXPIRED');
    expect(statusText(win)).toContain('登录已过期，草稿已存本地');
    expect(win.document.querySelector('.rdr-cw-lock')).toBeNull();   // 没被打回锁屏，输入框还在

    const again = await openChapter01(server, snapshot(win));
    expect(inputs(again)[0].value).toBe('TYPED WHILE EXPIRED');

    server.mode = 'up';
    again.document.querySelector('.rdr-cw-sync-login').click();
    again.document.querySelector('#ra-email').value = 'a@b.c';
    again.document.querySelector('#ra-password').value = 'pw';
    again.document.querySelector('#ra-submit').click();
    await waitFor(() => server.notes[NOTE0]);
    expect(server.notes[NOTE0].content).toBe('TYPED WHILE EXPIRED');
  });

  it('stores the answer locally on network errors and retries when back online', async () => {
    const server = makeServer();
    const win = await openChapter01(server, { auth_token: jwt('u1') });
    server.mode = 'down';
    type(win, inputs(win)[0], 'SPOTTY WIFI');
    inputs(win)[0].dispatchEvent(new win.Event('change', { bubbles: true }));
    await waitFor(() => statusText(win).includes('作答已存本地'));
    expect(JSON.parse(win.localStorage.getItem(DRAFT0)).v).toBe('SPOTTY WIFI');

    server.mode = 'up';
    win.dispatchEvent(new win.Event('online'));
    await waitFor(() => statusText(win) === '已保存');
    expect(server.notes[NOTE0].content).toBe('SPOTTY WIFI');
    expect(win.localStorage.getItem(DRAFT0)).toBeNull();
  });

  it('saves drafts even while the profile request has not come back (no race with getProfile)', async () => {
    const server = makeServer();
    server.profile = 'hang';
    const win = await openChapter01(server, { auth_token: jwt('u1') });
    type(win, inputs(win)[0], 'BEFORE PROFILE');
    inputs(win)[0].dispatchEvent(new win.Event('change', { bubbles: true }));
    await waitFor(() => server.notes[NOTE0]);
    expect(server.notes[NOTE0].content).toBe('BEFORE PROFILE');
  });
});

describe('P3 面板细节', () => {
  it('keeps "mark chapter done" per book (P3-1)', async () => {
    const server = makeServer();
    const zh = await openChapter01(server, { auth_token: jwt('u1') });
    zh.document.querySelector('.rdr-cw-btn-done').click();
    expect(zh.document.querySelector('.rdr-cw-btn-done').textContent).toBe('已标记完成');

    const en = await openChapter01(server, snapshot(zh), 'oikos_church_en');
    expect(en.document.querySelector('.rdr-cw-btn-done').textContent).toBe('标记本章完成');
    const zh2 = await openChapter01(server, snapshot(en));
    expect(zh2.document.querySelector('.rdr-cw-btn-done').textContent).toBe('已标记完成');
  });

  it('says "load failed" with a retry button when courseware.json fails, not "no courseware" (P3-2)', async () => {
    const server = makeServer();
    server.failStatic = /courseware\.json$/;
    const win = await openReader(server, 'book=oikos_church&ch=01', { auth_token: jwt('u1') });
    const btn = await waitFor(() => win.document.querySelector('#rdr-cw-retry-btn'));
    expect(win.document.querySelector('#rdr-cw-content').textContent).toContain('课件加载失败');
    expect(win.document.querySelector('#rdr-cw-content').textContent).not.toContain('暂无课件');

    server.failStatic = null;
    btn.click();
    await waitFor(() => inputs(win).length > 0);
  });
});
