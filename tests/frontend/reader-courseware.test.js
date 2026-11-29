import { describe, it, expect, afterEach } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { Window } from 'happy-dom';

// 阅读器课件面板回归测试（P1-1 草稿丢失 / P1-2 失效态静默不存 / P1-3 ?book= 白名单 / P3-1 / P3-2 /
// P2-5 界面语言 / P2-4 题目指纹）。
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
const CW_PATH = 'oikos_church/courseware/assets/data/courseware.json';
const CW_ZH = JSON.parse(readFileSync(join(LIB, CW_PATH), 'utf-8'));
const CH01 = CW_ZH.parts.flatMap((p) => p.chapters).find((c) => c.id === 'chapter01');

function jwt(sub) {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  return b64({ alg: 'HS256', typ: 'JWT' }) + '.' + b64({ sub, exp: Math.floor(Date.now() / 1000) + 3600 }) + '.sig';
}
function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}
function textHash(s) {   // 与 reader.js 相同的 FNV-1a（与 Python 端的对拍见 tests/unit/question-fingerprint.test.js）
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36);
}
const qfp = (type, i) => textHash(CH01.questions[type][i]);   // oikos_church chapter01 当前题目的指纹
const CJK = /[\u3000-\u303f\u4e00-\u9fff\uff00-\uffef]/;

// 假服务器：静态请求读仓库里的真文件；/api/* 按 mode 回应
function makeServer() {
  const server = {
    notes: {},          // 'book|chapter|type|index' -> { content, updated_at, fp }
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
            { content: b.content, updated_at: new Date().toISOString(), fp: b.question_fingerprint ?? null };
          return json({ success: true });
        }
        const q = new URL(url, 'http://localhost').searchParams;
        const prefix = q.get('book') + '|' + q.get('chapter') + '|';
        const notes = Object.entries(server.notes).filter(([k]) => k.startsWith(prefix)).map(([k, v]) => {
          const p = k.split('|');
          return { question_type: p[2], question_index: Number(p[3]), content: v.content,
            question_fingerprint: v.fp ?? null, updated_at: v.updated_at };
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
      body: { book: 'oikos_church', chapter: 'chapter01', question_type: 'guided', question_index: 0, content: 'MY ANSWER',
        question_fingerprint: qfp('guided', 0) } }]);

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
      body: { book: 'oikos_church', chapter: 'chapter01', question_type: 'guided', question_index: 2, content: 'NORMAL SAVE',
        question_fingerprint: qfp('guided', 2) } }]);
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
    expect(en.document.querySelector('.rdr-cw-btn-done').textContent).toBe('Mark Chapter Complete');   // EN 书英文界面（P2-5）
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

describe('P2-5 界面语言（manifest.lang）', () => {
  // 静态外壳：reader.html 原文（zh）里每个 data-i18n / data-i18n-aria 元素的文字
  function staticShell(doc) {
    return [...doc.querySelectorAll('[data-i18n], [data-i18n-aria]')].filter((e) => !e.closest('#rdr-auth-row'))
      .map((e) => [e.getAttribute('data-i18n'), e.getAttribute('data-i18n') ? e.textContent : null,
        e.getAttribute('data-i18n-aria'), e.getAttribute('aria-label')]);
  }
  function uiStrings(win) {   // 除正文（书的内容）以外的全部可见文字 + aria-label / placeholder / title
    const doc = win.document;
    const clone = doc.body.cloneNode(true);
    clone.querySelectorAll('.rdr-chapter-body, .rdr-chapter-title').forEach((e) => e.remove());
    const attrs = [...doc.querySelectorAll('[aria-label], [placeholder], [title]')].filter((e) => !e.closest('.rdr-chapter-body'))
      .flatMap((e) => ['aria-label', 'placeholder', 'title'].map((a) => e.getAttribute(a)).filter(Boolean));
    return [clone.textContent, ...attrs, doc.title];
  }

  it('zh book: <html lang="zh-CN"> and the shell text is exactly the original HTML', async () => {
    const server = makeServer();
    const win = await openChapter01(server, { auth_token: jwt('u1') });
    expect(win.document.documentElement.lang).toBe('zh-CN');
    const tpl = win.document.createElement('template');
    tpl.innerHTML = BODY;
    expect(staticShell(win.document)).toEqual(staticShell(tpl.content));
    expect(win.document.querySelector('#rdr-cw-content .rdr-cw-section-title').textContent).toBe('概要');
    expect(inputs(win)[0].getAttribute('placeholder')).toBe('写下你的思考…');
    expect(inputs(win)[0].getAttribute('aria-label')).toBe('引导思考 第 1 题作答');
    expect(win.document.querySelector('.rdr-cw-btn-done').textContent).toBe('标记本章完成');
    expect(win.document.querySelector('#rdr-auth-row button').textContent).toBe('登出');
  });

  it('en book: <html lang="en"> and no Chinese anywhere in the shell, panel, status bar or attributes', async () => {
    const server = makeServer();
    const win = await openChapter01(server, { auth_token: jwt('u1') }, 'oikos_church_en');
    const doc = win.document;
    expect(doc.documentElement.lang).toBe('en');
    expect(doc.querySelector('#rdr-prev .rdr-nav-label').textContent).toBe('Previous');
    expect(doc.querySelector('#rdr-courseware').textContent).toBe('Courseware');
    expect(doc.querySelector('#rdr-settings-btn').getAttribute('aria-label')).toBe('Reading settings');
    expect([...doc.querySelectorAll('#rdr-cw-content .rdr-cw-section-title')].map((e) => e.textContent))
      .toEqual(['Summary', 'Key Scriptures', 'Key Terms', 'Chapter Outline', 'Guided Questions', 'Exploratory Questions']);   // 本章没有实践题
    expect(inputs(win)[0].getAttribute('placeholder')).toBe('Write your thoughts…');
    expect(inputs(win)[0].getAttribute('aria-label')).toBe('Answer to Guided Questions, question 1');
    await waitFor(() => doc.querySelector('#rdr-auth-row button'));
    expect(doc.querySelector('#rdr-auth-row button').textContent).toBe('Sign out');
    type(win, inputs(win)[0], 'An answer');
    inputs(win)[0].dispatchEvent(new win.Event('change', { bubbles: true }));
    await waitFor(() => statusText(win) === 'Saved');
    for (const s of uiStrings(win)) expect(s).not.toMatch(CJK);

    server.mode = 'auth';   // 登录过期的状态条 + 重新登录按钮
    type(win, inputs(win)[1], 'Another');
    inputs(win)[1].dispatchEvent(new win.Event('change', { bubbles: true }));
    await waitFor(() => statusText(win).startsWith('Your session has expired'));
    expect(doc.querySelector('.rdr-cw-sync-login').textContent).toBe('Sign in again');
  });

  it('en book: the practical-questions section is English too (chapter 11 has one)', async () => {
    const server = makeServer();
    const win = await openReader(server, 'book=oikos_church_en&ch=11', { auth_token: jwt('u1') });
    await waitFor(() => win.document.querySelector('[data-qtype="practical"]'));
    const titles = [...win.document.querySelectorAll('#rdr-cw-content .rdr-cw-section-title')].map((e) => e.textContent);
    expect(titles).toContain('Practical Application');
    expect(win.document.querySelector('[data-qtype="practical"]').getAttribute('aria-label')).toBe('Answer to Practical Application, question 1');
  });

  it('en book: lock screen and the sign-in / sign-up modal are English', async () => {
    const server = makeServer();
    const win = await openReader(server, 'book=oikos_church_en&ch=01');
    const doc = win.document;
    const lock = await waitFor(() => doc.querySelector('.rdr-cw-lock'));
    expect(lock.textContent).toBe('Sign in to view the interactive courseware and save your notesSign in');
    doc.querySelector('#rdr-cw-login-btn').click();
    const modal = doc.querySelector('#ra-modal');
    expect(modal.getAttribute('aria-label')).toBe('Sign in');
    expect(modal.querySelector('h2').textContent).toBe('Sign in');
    expect([...modal.querySelectorAll('label')].map((l) => l.textContent)).toEqual(['Nickname', 'Email', 'Password']);
    expect(modal.querySelector('#ra-submit').textContent).toBe('Sign in');
    expect(modal.querySelector('.ra-close').getAttribute('aria-label')).toBe('Close');
    modal.querySelector('#ra-toggle-link').click();
    expect(modal.querySelector('#ra-submit').textContent).toBe('Sign up');
    expect(modal.querySelector('#ra-toggle-text').textContent).toBe('Already have an account? ');
    modal.querySelector('#ra-submit').click();   // 空表单
    await waitFor(() => modal.querySelector('#ra-err').textContent);
    expect(modal.querySelector('#ra-err').textContent).toBe('Please enter your email and password');
    for (const s of uiStrings(win)) expect(s).not.toMatch(CJK);
  });

  it('zh book: lock screen and modal stay Chinese', async () => {
    const server = makeServer();
    const win = await openReader(server, 'book=oikos_church&ch=01');
    const doc = win.document;
    const lock = await waitFor(() => doc.querySelector('.rdr-cw-lock'));
    expect(lock.textContent).toBe('登录后可查看互动课件并保存笔记登录');
    doc.querySelector('#rdr-cw-login-btn').click();
    const modal = doc.querySelector('#ra-modal');
    expect(modal.querySelector('h2').textContent).toBe('登录');
    expect([...modal.querySelectorAll('label')].map((l) => l.textContent)).toEqual(['昵称', '邮箱', '密码']);
    expect(modal.querySelector('#ra-toggle-text').textContent + modal.querySelector('#ra-toggle-link').textContent).toBe('还没有账号？注册');
    expect(modal.querySelector('.ra-close').getAttribute('aria-label')).toBe('关闭');
  });

  it('en book cover: start / continue reading in English', async () => {
    const server = makeServer();
    const win = await openReader(server, 'book=oikos_church_en', { reader_last_page: 'reader.html?book=oikos_church_en&ch=02' });
    const cta = await waitFor(() => win.document.querySelector('.rdr-cover-cta'));
    expect(cta.textContent).toBe('Start reading');
    expect(win.document.querySelector('.rdr-cover-resume').textContent).toBe('Continue reading');
    expect(win.document.documentElement.lang).toBe('en');
  });
});

describe('P2-4 题目指纹', () => {
  const flagOf = (input) => input.parentNode.querySelector('.rdr-cw-q-updated');
  const flagged = (win) => inputs(win).filter((i) => !flagOf(i).hasAttribute('hidden')).map((i) => i.getAttribute('data-index'));

  it('no flag when the stored fingerprint matches; flag (answer kept) after the question text is rebuilt; re-editing clears it', async () => {
    const server = makeServer();
    const win = await openChapter01(server, { auth_token: jwt('u1') });
    type(win, inputs(win)[0], 'ANSWER 0');
    type(win, inputs(win)[1], 'ANSWER 1');
    inputs(win)[1].dispatchEvent(new win.Event('change', { bubbles: true }));
    await waitFor(() => statusText(win) === '已保存');
    expect(server.notes[NOTE0].fp).toBe(qfp('guided', 0));

    const same = await openChapter01(server, snapshot(win));
    expect(inputs(same)[0].value).toBe('ANSWER 0');
    expect(flagged(same)).toEqual([]);

    // 重建数据：guided[0] 题文改了，guided[1] 没变
    const rebuilt = structuredClone(CW_ZH);
    rebuilt.parts.flatMap((p) => p.chapters).find((c) => c.id === 'chapter01').questions.guided[0] += '（修订）';
    server.staticOverride[CW_PATH] = JSON.stringify(rebuilt);
    const after = await openChapter01(server, snapshot(same));
    expect(inputs(after)[0].value).toBe('ANSWER 0');
    expect(inputs(after)[1].value).toBe('ANSWER 1');
    expect(flagged(after)).toEqual(['0']);
    expect(flagOf(inputs(after)[0]).textContent).toBe('题目已更新：这条作答写于题目修订之前');

    type(after, inputs(after)[0], 'ANSWER 0 for the revised question');
    expect(flagged(after)).toEqual([]);
    inputs(after)[0].dispatchEvent(new after.Event('change', { bubbles: true }));
    await waitFor(() => server.notes[NOTE0].content === 'ANSWER 0 for the revised question');
    expect(server.notes[NOTE0].fp).toBe(textHash(CH01.questions.guided[0] + '（修订）'));
    const later = await openChapter01(server, snapshot(after));
    expect(flagged(later)).toEqual([]);
  });

  it('does not flag legacy notes without a fingerprint, nor empty answers', async () => {
    const server = makeServer();
    const now = new Date().toISOString();
    server.notes[NOTE0] = { content: 'LEGACY', updated_at: now, fp: null };
    server.notes['oikos_church|chapter01|guided|1'] = { content: '', updated_at: now, fp: 'stale' };
    const win = await openChapter01(server, { auth_token: jwt('u1') });
    expect(inputs(win)[0].value).toBe('LEGACY');
    expect(flagged(win)).toEqual([]);
  });

  it('flags an unsynced draft written for an older question and uploads it with that older fingerprint', async () => {
    const server = makeServer();
    const draft = JSON.stringify({ v: 'DRAFT FOR OLD Q', ts: Date.now(), sh: null, fp: 'oldfp' });
    const win = await openChapter01(server, { auth_token: jwt('u1'), [DRAFT0]: draft });
    expect(inputs(win)[0].value).toBe('DRAFT FOR OLD Q');
    expect(flagged(win)).toEqual(['0']);
    await waitFor(() => server.notes[NOTE0]);
    expect(server.notes[NOTE0]).toMatchObject({ content: 'DRAFT FOR OLD Q', fp: 'oldfp' });
    await waitFor(() => win.localStorage.getItem(DRAFT0) === null);
    expect(flagged(win)).toEqual(['0']);   // 同步后仍按服务器上的旧指纹标记
  });

  it('flags in English on the en book', async () => {
    const server = makeServer();
    server.notes['oikos_church_en|chapter01|guided|0'] = { content: 'OLD', updated_at: new Date().toISOString(), fp: 'zh-era-fp' };
    const win = await openChapter01(server, { auth_token: jwt('u1') }, 'oikos_church_en');
    expect(flagged(win)).toEqual(['0']);
    expect(flagOf(inputs(win)[0]).textContent).toBe('Question updated: this answer was written for an earlier version of the question');
  });
});

describe('manifest.backTo：目录底部返回链接', () => {
  it('defaults to the bookshelf when the manifest has no backTo', async () => {
    const server = makeServer();
    const win = await openReader(server, 'book=lordship_gospel&ch=00');
    const link = await waitFor(() => win.document.querySelector('#rdr-toc-bookshelf'));
    expect(link.getAttribute('href')).toBe('../bookshelf/index.html');
    expect(link.textContent).toBe('回到书籍总目录');
  });

  it('points a study material back to its own catalog', async () => {
    const server = makeServer();
    const win = await openReader(server, 'book=living_room_christ_body&ch=01');
    const link = await waitFor(() => {
      const el = win.document.querySelector('#rdr-toc-bookshelf');
      return el && el.getAttribute('href') === '../materials/index.html' ? el : null;
    });
    expect(link.textContent).toBe('回到学习材料');
  });
});

describe('无互动课件书目：右栏收起', () => {
  it('collapses the courseware column for a book without courseware', async () => {
    const server = makeServer();
    const win = await openReader(server, 'book=living_room_christ_body&ch=01');
    await waitFor(() => win.document.body.classList.contains('rdr-no-cw'));
    expect(win.document.body.classList.contains('rdr-rcol-collapsed')).toBe(true);
  });

  it('leaves the courseware column alone for a book that has courseware', async () => {
    const server = makeServer();
    const win = await openChapter01(server, { auth_token: jwt('u1') });
    await waitFor(() => win.document.querySelector('#rdr-cw-content .rdr-cw-section-title'));
    expect(win.document.body.classList.contains('rdr-no-cw')).toBe(false);
    expect(win.document.body.classList.contains('rdr-rcol-collapsed')).toBe(false);
  });
});

describe('manifest.related：封面延伸阅读', () => {
  async function coverOf(server, book) {
    const win = await openReader(server, 'book=' + book);
    await waitFor(() => win.document.querySelector('.rdr-cover-title'));
    return win;
  }

  it('links the handbook to the book it is the practical companion of', async () => {
    const win = await coverOf(makeServer(), 'living_room_christ_body');
    const link = win.document.querySelector('.rdr-related-item');
    expect(link.getAttribute('href')).toBe('reader.html?book=oikos_church');
    expect(link.textContent).toContain('家教会的本体论革命');
    expect(win.document.querySelector('.rdr-related-title').textContent).toBe('延伸阅读');
  });

  it('links the book back to the handbook', async () => {
    const win = await coverOf(makeServer(), 'oikos_church');
    const link = win.document.querySelector('.rdr-related-item');
    expect(link.getAttribute('href')).toBe('reader.html?book=living_room_christ_body');
    expect(link.textContent).toContain('客厅里的基督身体');
  });

  it('renders no related block for a book without a related list', async () => {
    const win = await coverOf(makeServer(), 'lordship_gospel');
    expect(win.document.querySelector('.rdr-related')).toBeNull();
  });
});
