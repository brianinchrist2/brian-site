/**
 * reader.js — independent single-file web book reader.
 *
 * Vanilla JS, no dependencies, no build step. Loaded by books/reader.html
 * AFTER assets/js/marked.min.js (browser global `marked.parse(md) -> HTML`).
 *
 * URL contract:
 *   reader.html?book=<id>            -> cover mode
 *   reader.html?book=<id>&ch=<chId>  -> chapter mode
 *
 * All fetches resolve relative to reader.html: <book>/manifest.json,
 * <book>/<chapter.file>. Settings live in localStorage:
 * reader_theme / reader_measure / reader_font / reader_last_page /
 * book_pos_<bookId>_<chId> (per-chapter scroll restore).
 */
(function () {
  'use strict';

  var THEMES = ['light', 'sepia', 'dark', 'olive'];
  var MEASURE_MIN = 26, MEASURE_MAX = 76, MEASURE_STEP = 2, MEASURE_DEFAULT = 38; // em
  var FONT_MIN = 14, FONT_MAX = 26, FONT_STEP = 2, FONT_DEFAULT = 18;

  var state = {
    bookId: null,   // manifest id from ?book=
    manifest: null, // parsed manifest
    chapters: [],   // flattened [{ part, chapter }] in reading order
    current: null,  // { index, chapter } of open chapter, or null
    font: FONT_DEFAULT,
    measure: MEASURE_DEFAULT,
    coursewareData: null,  // parsed courseware.json
    coursewareReady: null, // promise resolving when courseware.json is loaded
    coursewareError: null,  // courseware.json 加载失败的错误（面板显示"加载失败 + 重试"）
    rcolNoCourseware: false // 本书无 courseware：右栏整列常隐，不受布局开关影响
  };

  // P3 行为事件去重：cw_open 同一章只报一次；cw_save 同一页同一题只报一次
  var evCwOpen = {}, evCwSave = {};
  function evTrack(n, k) { try { if (window.SiteEv && window.SiteEv.track) window.SiteEv.track(n, k); } catch (e) {} }
  function evReady() { try { if (window.SiteEv && window.SiteEv.contentReady) window.SiteEv.contentReady(); } catch (e) {} }

  // 书目白名单：?book= 只接受 library/ 下真实存在的书（新增书目时同步这里）。
  // 名单外的值一律不发请求——否则 ?book=https://外站/x 会把外站的 manifest 和 MD 拉进来渲染（P1-3）。
  var KNOWN_BOOKS = ['oikos_church', 'oikos_church_en', 'lordship_gospel',
    'parish_presupposition', 'living_room_christ_body'];
  function isKnownBook(id) {
    return typeof id === 'string' && /^[a-z0-9_]+$/.test(id) && KNOWN_BOOKS.indexOf(id) !== -1;
  }

  // ---- 界面文案（P2-5）：按 manifest.lang 选表，lang 缺失或不是 en* 时用 zh ----
  // reader.html 的静态外壳文字用 data-i18n（textContent）/ data-i18n-aria（aria-label）标记，zh 表须与 HTML 原文一致。
  // 拿到 manifest 之前（含书目参数错误等报错页）一律 zh。登录弹窗文案在 reader-auth.js（ReaderAuth.setLang）；
  // 批注 UI 在 reader-annotations.js（T1c 已接入，模块内自建表，按 manifest.lang）。
  var I18N = {
    zh: {
      htmlLang: 'zh-CN',
      appTitle: '在线读书',
      progress: '阅读进度',
      toc: '目录',
      chapterNav: '章节导航',
      prev: '上一章',
      next: '下一章',
      courseware: '互动课件',
      myNotes: '我的笔记',
      settings: '阅读设置',
      fontSize: '字号',
      fontDec: '减小字号',
      fontInc: '增大字号',
      measure: '行宽',
      measureDec: '减小行宽',
      measureInc: '增大行宽',
      theme: '主题',
      themeLight: '浅色',
      themeSepia: '羊皮',
      themeDark: '深色',
      themeOlive: '青橄榄',
      closeToc: '关闭目录',
      bookshelf: '回到书籍总目录',
      related: '延伸阅读',
      backTop: '回到顶部',
      divider: '调整正文与课件的分隔',
      closeCourseware: '关闭课件',
      startReading: '开始阅读',
      resume: '继续阅读',
      backToBooks: '返回书目',
      missingBook: '缺少书目参数（?book=<id>）。请从书目页面进入阅读器。',
      unknownBook: '无法加载书目：未找到该书目。请从书目页面进入阅读器。',
      bookLoadFailed: '无法加载书目：',
      chapterLoadFailed: '无法加载本章内容：',
      badManifest: 'manifest 数据无效',
      login: '登录',
      logout: '登出',
      cwLockTitle: '登录后可查看互动课件并保存笔记',
      cwLoadFailed: '课件加载失败',
      cwLoadFailedHint: '可能是网络问题，课件内容暂时没有取到。',
      retry: '重试',
      cwEmpty: '本章暂无课件内容',
      cwEmptyChapter: '当前章节没有配套的互动课件。',
      cwEmptyBook: '当前书目未配置互动课件。',
      summary: '概要',
      noSummary: '本章暂无概要。',
      scriptures: '核心经文',
      keyTerms: '关键术语',
      outline: '本章大纲',
      guided: '引导思考',
      exploratory: '探索思考',
      practical: '实践应用',
      answerPlaceholder: '写下你的思考…',
      answerLabel: '{type} 第 {n} 题作答',
      questionUpdated: '题目已更新：这条作答写于题目修订之前',
      markDone: '标记本章完成',
      markedDone: '已标记完成',
      syncPending: '有未保存的修改…',
      syncSaving: '保存中…',
      syncSaved: '已保存',
      syncOffline: '离线暂存：作答已存本地，联网后自动同步',
      syncDown: '暂时无法同步：作答已存本地，稍后自动重试',
      syncAuth: '登录已过期，草稿已存本地',
      syncError: '有作答未能保存（可能内容过长），已保留在本地',
      relogin: '重新登录',
      privacy: '隐私说明'
    },
    en: {
      htmlLang: 'en',
      appTitle: 'Online Reader',
      progress: 'Reading progress',
      toc: 'Contents',
      chapterNav: 'Chapter navigation',
      prev: 'Previous',
      next: 'Next',
      courseware: 'Courseware',
      myNotes: 'My notes',
      settings: 'Reading settings',
      fontSize: 'Font size',
      fontDec: 'Decrease font size',
      fontInc: 'Increase font size',
      measure: 'Line width',
      measureDec: 'Decrease line width',
      measureInc: 'Increase line width',
      theme: 'Theme',
      themeLight: 'Light',
      themeSepia: 'Sepia',
      themeDark: 'Dark',
      themeOlive: 'Olive',
      closeToc: 'Close contents',
      bookshelf: 'Back to all books',
      related: 'Further Reading',
      backTop: 'Back to top',
      divider: 'Resize text and courseware panes',
      closeCourseware: 'Close courseware',
      startReading: 'Start reading',
      resume: 'Continue reading',
      backToBooks: 'Back to books',
      missingBook: 'Missing book parameter (?book=<id>). Please open the reader from the book list.',
      unknownBook: 'Unable to load the book: it was not found. Please open the reader from the book list.',
      bookLoadFailed: 'Unable to load the book: ',
      chapterLoadFailed: 'Unable to load this chapter: ',
      badManifest: 'invalid manifest data',
      login: 'Sign in',
      logout: 'Sign out',
      cwLockTitle: 'Sign in to view the interactive courseware and save your notes',
      cwLoadFailed: 'Courseware failed to load',
      cwLoadFailedHint: 'This may be a network problem; the courseware could not be fetched just now.',
      retry: 'Retry',
      cwEmpty: 'No courseware for this chapter',
      cwEmptyChapter: 'This chapter has no accompanying interactive courseware.',
      cwEmptyBook: 'This book has no interactive courseware.',
      summary: 'Summary',
      noSummary: 'No summary for this chapter yet.',
      scriptures: 'Key Scriptures',
      keyTerms: 'Key Terms',
      outline: 'Chapter Outline',
      guided: 'Guided Questions',
      exploratory: 'Exploratory Questions',
      practical: 'Practical Application',
      answerPlaceholder: 'Write your thoughts…',
      answerLabel: 'Answer to {type}, question {n}',
      questionUpdated: 'Question updated: this answer was written for an earlier version of the question',
      markDone: 'Mark Chapter Complete',
      markedDone: 'Marked Complete',
      syncPending: 'Unsaved changes…',
      syncSaving: 'Saving…',
      syncSaved: 'Saved',
      syncOffline: 'Offline: your answers are stored on this device and will sync when you are back online',
      syncDown: 'Cannot sync right now: your answers are stored on this device; retrying shortly',
      syncAuth: 'Your session has expired; drafts are stored on this device',
      syncError: 'Some answers could not be saved (possibly too long); they are kept on this device',
      relogin: 'Sign in again',
      privacy: 'Privacy note'
    }
  };
  var uiLang = 'zh';
  function t(key, vars) {
    var s = I18N[uiLang][key];
    if (s == null) s = I18N.zh[key];
    if (s == null) return key;
    return vars ? s.replace(/\{(\w+)\}/g, function (m, k) { return vars[k] != null ? String(vars[k]) : m; }) : s;
  }
  function applyStaticText() {
    els('[data-i18n]').forEach(function (el) { el.textContent = t(el.getAttribute('data-i18n')); });
    els('[data-i18n-aria]').forEach(function (el) { el.setAttribute('aria-label', t(el.getAttribute('data-i18n-aria'))); });
  }
  function setUiLang(lang) {
    uiLang = /^en(-|$)/i.test(String(lang || '')) ? 'en' : 'zh';
    document.documentElement.lang = t('htmlLang');
    applyStaticText();
    if (AUTH && typeof AUTH.setLang === 'function') AUTH.setLang(uiLang);
  }

  // ---- 课件登录门禁 + 用户笔记 ----
  var AUTH = window.ReaderAuth;
  function notesUrl(chapter) {
    return '/api/courseware/notes?book=' + encodeURIComponent(state.bookId || 'lordship_gospel') +
      '&chapter=' + encodeURIComponent(chapter);
  }
  /* 本地草稿 = 还没同步到服务器的作答：PUT 成功且发送期间没有新编辑才删。
     键按 账号 + 书 + 章 + 题 分区（三本书的章节 id 大量重名）；值为
     { v: 文本, ts: 本地编辑序号, sh: 编辑时已知的服务器内容哈希（未知为 null）, fp: 编辑时的题目指纹（未知为 null）}。
     sh 用来判断"服务器在这次编辑之后有没有被别处改过"，不依赖两端时钟；fp 随作答一起上传（P2-4）。
     旧版本的键不带书名、值是纯文本：读到时迁入当前书，按"未同步、比服务器新"处理。 */
  function draftKey(userId, chapter, qtype, index) {
    return 'cw_draft_' + userId + '_' + state.bookId + '_' + chapter + '_' + qtype + '_' + index;
  }
  function legacyDraftKey(userId, chapter, qtype, index) {
    return 'cw_draft_' + userId + '_' + chapter + '_' + qtype + '_' + index;
  }
  function clearDraft(userId, chapter, qtype, index) {
    try { localStorage.removeItem(draftKey(userId, chapter, qtype, index)); } catch (e) {}
  }
  function saveDraft(userId, chapter, qtype, index, d) {
    try { localStorage.setItem(draftKey(userId, chapter, qtype, index), JSON.stringify(d)); return true; } catch (e) { return false; }
  }
  function loadDraft(userId, chapter, qtype, index) {
    try {
      var raw = localStorage.getItem(draftKey(userId, chapter, qtype, index));
      if (raw != null) {
        var d = JSON.parse(raw);
        if (d && typeof d.v === 'string') return { v: d.v, ts: Number(d.ts) || 0, sh: typeof d.sh === 'string' ? d.sh : null,
          fp: typeof d.fp === 'string' ? d.fp : null };
      }
      var legacy = localStorage.getItem(legacyDraftKey(userId, chapter, qtype, index));
      if (legacy) {
        var m = { v: legacy, ts: 0, sh: null, fp: null };
        if (saveDraft(userId, chapter, qtype, index, m)) localStorage.removeItem(legacyDraftKey(userId, chapter, qtype, index));
        return m;
      }
    } catch (e) { /* 损坏的草稿当作没有 */ }
    return null;
  }
  var lastDraftTs = 0;
  function draftTick() { lastDraftTs = Math.max(Date.now(), lastDraftTs + 1); return lastDraftTs; }
  /* FNV-1a 32 位，逐 UTF-16 码元（charCodeAt），结果为无符号整数的 base36。用途：
     比较"是不是同一份服务器内容"（草稿 sh）；题目指纹（P2-4，questionFp）。题目指纹的口径写死在这里：
     scripts/check_question_drift.py 的 fingerprint() 必须与它逐位一致（tests/unit/question-fingerprint.test.js 对拍），
     改这个函数就是改指纹口径——已存的指纹全部会对不上。 */
  function textHash(s) {
    var h = 0x811c9dc5;
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
    return (h >>> 0).toString(36);
  }
  function questionFp(q) { return textHash(String(q == null ? '' : q)); }   // 题目原文，不做任何规范化
  /* 账号 id 取 JWT payload.sub（signin.js 签发，与 profile 的 user.id 相同）。同步解码、不验签、不看过期：
     只用来给本地草稿分区，所以 profile 请求慢、失败或令牌已过期时，作答照样能存到正确的账号名下。 */
  function jwtSub(token) {
    try {
      var p = String(token).split('.')[1];
      if (!p) return null;
      p = p.replace(/-/g, '+').replace(/_/g, '/');
      while (p.length % 4) p += '=';
      var payload = JSON.parse(atob(p));
      return payload && payload.sub != null && payload.sub !== '' ? String(payload.sub) : null;
    } catch (e) { return null; }
  }

  function qs(sel) { return document.querySelector(sel); }
  function els(sel) { return Array.prototype.slice.call(document.querySelectorAll(sel)); }
  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function setVisible(el, visible) {
    if (!el) return;
    if (visible) el.removeAttribute('hidden'); else el.setAttribute('hidden', '');
  }

  function bookUrl(chId) {
    var url = 'reader.html?book=' + encodeURIComponent(state.bookId);
    if (chId != null) url += '&ch=' + encodeURIComponent(chId);
    return url;
  }
  function bookPosKey(chId) { return 'book_pos_' + state.bookId + '_' + chId; }
  function flattenChapters(manifest) {
    var flat = [];
    manifest.parts.forEach(function (part) {
      part.chapters.forEach(function (chapter) { flat.push({ part: part.part, chapter: chapter }); });
    });
    return flat;
  }
  function findChapterIndex(chId) {
    if (chId == null) return -1;
    for (var i = 0; i < state.chapters.length; i++) {
      if (state.chapters[i].chapter.id === chId) return i;
    }
    return -1;
  }

  // Render markdown via vendored marked, sanitized by vendored DOMPurify (marked 不净化原始 HTML，P1-3).
  // 任一库缺失时退回纯文本，绝不把未净化的 HTML 交给 innerHTML。
  function renderMarkdown(md) {
    var purify = window.DOMPurify;
    if (window.marked && typeof window.marked.parse === 'function' &&
        purify && purify.isSupported && typeof purify.sanitize === 'function') {
      return purify.sanitize(window.marked.parse(md));
    }
    return '<pre>' + escapeHtml(md) + '</pre>';
  }
  // First line of every chapter file is "# 标题" — split the title off.
  function splitMarkdown(md, fallbackTitle) {
    var text = md.replace(/^\uFEFF/, '').replace(/^\n+/, '');
    var match = text.match(/^#\s+([^\n]+)\n?/);
    if (match) return { title: match[1].trim(), body: text.slice(match[0].length) };
    return { title: fallbackTitle || '', body: text };
  }

  /* ── 小节锚点（供深链跳转）─────────────────────────────────────────────
     正文 h2-h4 生成稳定 id：h<该章正文标题序号><-去空格标点后前12字(小写)>。
     该规则必须与 drafts/oikos_lectures/build_anchors.py 的 aid_for() 完全一致，
     否则从大纲/思维导图跳过来的 #锚点 会对不上。 */
  function aidFor(text, i) {
    var t = String(text == null ? '' : text).replace(/[\s\u3000]+/g, '').replace(/[^\u4e00-\u9fa5A-Za-z0-9]/g, '');
    t = t.slice(0, 12).toLowerCase();
    return 'h' + i + (t ? '-' + t : '');
  }

  function decorateHeadings(scope) {
    if (!scope) return;
    var hs = scope.querySelectorAll('.rdr-chapter-body h2, .rdr-chapter-body h3, .rdr-chapter-body h4');
    for (var i = 0; i < hs.length; i++) {
      if (!hs[i].id) hs[i].id = aidFor(hs[i].textContent, i + 1);
    }
  }

  function findAnchor(id) {
    if (!id) return null;
    var dec = id;
    try { dec = decodeURIComponent(id); } catch (e) {}
    var all = document.querySelectorAll('.rdr-chapter-body [id]');
    for (var i = 0; i < all.length; i++) {
      var raw = all[i].id, dc = raw;
      try { dc = decodeURIComponent(raw); } catch (e) {}
      if (raw === id || dc === dec) return all[i];
    }
    return null;
  }

  // 有 #锚点 则定位到该小节；返回是否真的定位成功
  function jumpToHash() {
    var h = (window.location.hash || '').replace(/^#/, '');
    if (!h) return false;
    var el = findAnchor(h), main = qs('#rdr-main');
    if (!el || !main) return false;
    main.scrollTop += el.getBoundingClientRect().top - main.getBoundingClientRect().top - 24;
    el.classList.add('rdr-anchor-hit');
    window.setTimeout(function () { el.classList.remove('rdr-anchor-hit'); }, 2200);
    return true;
  }

  async function fetchManifest() {
    var resp = await fetch(state.bookId + '/manifest.json');
    if (!resp.ok) throw new Error('HTTP ' + resp.status);
    var manifest = await resp.json();
    if (!manifest || !Array.isArray(manifest.parts)) throw new Error(t('badManifest'));
    return manifest;
  }

  /* 延伸阅读（manifest.related）：把这本书与同一主题的另一份内容连起来。
     related: [{ href, label, note? }]，缺省则整块不渲染。href 相对 reader.html 解析，
     指向另一本书时用 reader.html?book=<id>。 */
  function renderRelated() {
    var m = state.manifest;
    var items = m && Array.isArray(m.related) ? m.related.filter(function (r) { return r && r.href; }) : [];
    if (!items.length) return '';
    var links = items.map(function (r) {
      return '<a class="rdr-related-item" href="' + escapeHtml(r.href) + '">' +
        '<span class="rdr-related-label">' + escapeHtml(r.label || r.href) + '</span>' +
        (r.note ? '<span class="rdr-related-note">' + escapeHtml(r.note) + '</span>' : '') +
        '</a>';
    }).join('');
    return '<nav class="rdr-related">' +
      '<div class="rdr-related-title">' + escapeHtml(t('related')) + '</div>' +
      links +
      '</nav>';
  }

  function renderCover() {
    var m = state.manifest;
    var lastUrl = localStorage.getItem('reader_last_page');
    var tocHtml = m.parts.map(function (part) {
      return '<div class="rdr-part-title">' + escapeHtml(part.part) + '</div>' +
        part.chapters.map(function (c) {
          return '<a class="rdr-toc-item" href="' + escapeHtml(bookUrl(c.id)) + '">' + escapeHtml(c.title) + '</a>';
        }).join('');
    }).join('');
    var first = state.chapters[0];
    var resumeAttr = lastUrl ? ' href="' + escapeHtml(lastUrl) + '"' : ' hidden';
    var ctaHtml = first ? '<a class="rdr-cover-cta" href="' + escapeHtml(bookUrl(first.chapter.id)) + '">' + escapeHtml(t('startReading')) + '</a>' : '';
    qs('#rdr-content').innerHTML =
      '<div class="rdr-cover">' +
        '<h1 class="rdr-cover-title">' + escapeHtml(m.title || '') + '</h1>' +
        (m.subtitle ? '<p class="rdr-cover-subtitle">' + escapeHtml(m.subtitle) + '</p>' : '') +
        (m.desc ? '<p class="rdr-cover-desc">' + escapeHtml(m.desc) + '</p>' : '') +
        (m.stat ? '<p class="rdr-cover-stat">' + escapeHtml(m.stat) + '</p>' : '') +
        (m.notice ? '<p class="rdr-cover-notice">' + escapeHtml(m.notice) + '</p>' : '') +
        '<a class="rdr-cover-resume"' + resumeAttr + '>' + escapeHtml(t('resume')) + '</a>' + ctaHtml +
        renderRelated() +
        '<nav class="rdr-cover-toc">' + tocHtml + '</nav>' +
      '</div>';
    document.title = m.title || state.bookId || '';
  }

  async function renderChapter() {
    var entry = state.current;
    var ch = entry.chapter;
    var main = qs('#rdr-main');
    try {
      var resp = await fetch(state.bookId + '/' + ch.file);
      if (!resp.ok) throw new Error('HTTP ' + resp.status);
      var md = await resp.text();
      var parts = splitMarkdown(md, ch.title);
      document.title = state.manifest.title || '';
      var titleEl = qs('#rdr-title');
      if (titleEl) titleEl.textContent = state.manifest.title || '';
      qs('#rdr-content').innerHTML =
        '<h1 class="rdr-chapter-title">' + escapeHtml(parts.title) + '</h1>' +
        '<div class="rdr-chapter-body">' + renderMarkdown(parts.body) + '</div>';
      renderToc(ch.id);
      showCoursewareFor(ch.cw);
      evReady();
      localStorage.setItem('reader_last_page', window.location.href);
      decorateHeadings(qs('#rdr-content'));
      if (window.ReaderAnnotations) window.ReaderAnnotations.mount({ bookId: state.bookId, chapter: ch,
        manifest: state.manifest, body: qs('#rdr-content .rdr-chapter-body'), onRendered: jumpToHash });
      // Restore previous scroll position once layout settles.
      var saved = parseInt(localStorage.getItem(bookPosKey(ch.id)) || '0', 10) || 0;
      window.setTimeout(function () {
        // 带 #锚点 时以锚点为准，不恢复上次阅读位置
        if (!jumpToHash() && main) main.scrollTop = saved;
        updateProgress();
      }, 0);
      // 图片/字体就位后章节高度还会变，补两次锚点定位
      window.setTimeout(jumpToHash, 160);
      window.setTimeout(jumpToHash, 420);
    } catch (err) {
      renderError(t('chapterLoadFailed') + (err && err.message ? err.message : String(err)));
    }
  }

  function renderToc(activeId) {
    var toc = qs('#rdr-toc');
    if (!toc) return;
    var html = state.manifest.parts.map(function (part) {
      return '<div class="rdr-part-title">' + escapeHtml(part.part) + '</div>' +
        part.chapters.map(function (c) {
          var cls = (activeId != null && c.id === activeId) ? 'rdr-toc-item active' : 'rdr-toc-item';
          return '<a class="' + cls + '" href="' + escapeHtml(bookUrl(c.id)) + '">' + escapeHtml(c.title) + '</a>';
        }).join('');
    }).join('');
    toc.innerHTML = html;
    renderExtras();
  }

  /* 目录底部的返回链接：默认回书籍总目录；manifest.backTo 可让一本书回到自己的目录页
     （学习材料挂在 materials/ 下，与 bookshelf 不同源）。href 相对 reader.html 解析。 */
  function applyBackLink(backTo) {
    var el = qs('#rdr-toc-bookshelf');
    if (!el || !backTo || !backTo.href) return;
    el.setAttribute('href', backTo.href);
    if (backTo.label) el.textContent = backTo.label;
  }

  /* 目录底部的附加资源（讲义、幻灯片等）。数据来自 manifest.json 的 extras：
     extras: [{ title, items: [{ label, href, note?, newTab? }] }]
     缺省或为空时整块隐藏；href 相对 reader.html 解析。 */
  function renderExtras() {
    var box = qs('#rdr-toc-extras');
    if (!box) return;
    var groups = state.manifest && state.manifest.extras;
    if (!Array.isArray(groups) || !groups.length) {
      box.innerHTML = '';
      setVisible(box, false);
      return;
    }
    box.innerHTML = groups.map(function (group) {
      var items = (group.items || []).map(function (item) {
        if (!item || !item.href) return '';
        var note = item.note ? '<span class="rdr-extras-note">' + escapeHtml(item.note) + '</span>' : '';
        var ext = item.newTab ? ' target="_blank" rel="noopener"' : '';
        return '<a class="rdr-extras-item" href="' + escapeHtml(item.href) + '"' + ext + '>' +
          '<span class="rdr-extras-label">' + escapeHtml(item.label || item.href) + '</span>' + note +
          '</a>';
      }).join('');
      if (!items) return '';
      return '<div class="rdr-extras-group">' +
        '<div class="rdr-extras-title">' + escapeHtml(group.title || '') + '</div>' +
        items +
        '</div>';
    }).join('');
    setVisible(box, !!box.innerHTML);
  }

  function renderError(message) {
    var content = qs('#rdr-content');
    if (!content) return;
    var backUrl = state.bookId ? 'reader.html?book=' + encodeURIComponent(state.bookId) : 'reader.html';
    content.innerHTML =
      '<div class="rdr-error">' +
        '<p>' + escapeHtml(message) + '</p>' +
        '<a href="' + escapeHtml(backUrl) + '">' + escapeHtml(t('backToBooks')) + '</a>' +
      '</div>';
  }

  function setNav(btn, entry) {
    if (!btn) return;
    if (!entry) {
      btn.setAttribute('disabled', '');
      btn.removeAttribute('href');
    } else {
      btn.removeAttribute('disabled');
      btn.setAttribute('href', bookUrl(entry.chapter.id));
    }
  }
  function updateNav() {
    var prev = null, next = null;
    if (state.current) {
      var index = state.current.index;
      if (index > 0) prev = state.chapters[index - 1];
      if (index < state.chapters.length - 1) next = state.chapters[index + 1];
    }
    setNav(qs('#rdr-prev'), prev);
    setNav(qs('#rdr-next'), next);
  }
  function updateCourseware(ch) {
    var m = state.manifest;
    var show = !!(m && m.courseware && ch && ch.cw);
    setVisible(qs('#rdr-courseware'), show);
  }

  function updateProgress() {
    var main = qs('#rdr-main');
    if (!main) return;
    var max = main.scrollHeight - main.clientHeight;
    var pct = max > 0 ? (main.scrollTop / max) * 100 : 0;
    var bar = qs('#rdr-progress');
    if (bar) bar.style.width = pct.toFixed(2) + '%';
    setVisible(qs('#rdr-back-top'), main.scrollTop > 400);
  }
  function saveScroll() {
    if (!state.current || !state.manifest) return;
    var main = qs('#rdr-main');
    if (!main) return;
    localStorage.setItem(bookPosKey(state.current.chapter.id), String(main.scrollTop));
  }

  // Read the numeric reading measure (em) from storage, mapping the old
  // narrow/standard/wide presets so existing readers keep their width.
  function readMeasure() {
    var raw = localStorage.getItem('reader_measure');
    var m;
    if (raw === 'narrow') m = 30;
    else if (raw === 'standard') m = 38;
    else if (raw === 'wide') m = 48;
    else m = parseInt(raw, 10);
    if (isNaN(m)) m = MEASURE_DEFAULT;
    return Math.min(MEASURE_MAX, Math.max(MEASURE_MIN, m));
  }

  function applySettings() {
    var theme = localStorage.getItem('reader_theme') || THEMES[0];
    if (THEMES.indexOf(theme) === -1) theme = THEMES[0];
    var measure = readMeasure();
    var font = parseInt(localStorage.getItem('reader_font') || String(FONT_DEFAULT), 10);
    if (isNaN(font)) font = FONT_DEFAULT;
    font = Math.min(FONT_MAX, Math.max(FONT_MIN, font));
    state.font = font;
    state.measure = measure;
    document.documentElement.setAttribute('data-theme', theme);
    document.documentElement.style.setProperty('--rdr-measure', measure + 'em');
    document.documentElement.style.setProperty('--rdr-font-size', font + 'px');
    els('[data-theme]').forEach(function (btn) {
      btn.classList.toggle('active', btn.getAttribute('data-theme') === theme);
    });
    var label = qs('#rdr-font-label');
    if (label) label.textContent = font + 'px';
    var mlabel = qs('#rdr-measure-label');
    if (mlabel) mlabel.textContent = measure + 'em';
  }
  function adjustFont(delta) {
    state.font = Math.min(FONT_MAX, Math.max(FONT_MIN, state.font + delta));
    localStorage.setItem('reader_font', String(state.font));
    document.documentElement.style.setProperty('--rdr-font-size', state.font + 'px');
    var label = qs('#rdr-font-label');
    if (label) label.textContent = state.font + 'px';
  }
  function adjustMeasure(delta) {
    state.measure = Math.min(MEASURE_MAX, Math.max(MEASURE_MIN, state.measure + delta));
    localStorage.setItem('reader_measure', String(state.measure));
    document.documentElement.style.setProperty('--rdr-measure', state.measure + 'em');
    var label = qs('#rdr-measure-label');
    if (label) label.textContent = state.measure + 'em';
  }

  function wireStaticUi() {
    var settingsBtn = qs('#rdr-settings-btn');
    var settingsPanel = qs('#rdr-settings');
    function syncSettingsAria() {
      var open = document.body.classList.contains('rdr-settings-open');
      if (settingsBtn) settingsBtn.setAttribute('aria-expanded', String(open));
      if (settingsPanel) settingsPanel.setAttribute('aria-hidden', String(!open));
    }
    if (settingsBtn) settingsBtn.addEventListener('click', function () {
      document.body.classList.toggle('rdr-settings-open');
      syncSettingsAria();
    });
    var minus = qs('#rdr-font-minus');
    if (minus) minus.addEventListener('click', function () { adjustFont(-FONT_STEP); });
    var plus = qs('#rdr-font-plus');
    if (plus) plus.addEventListener('click', function () { adjustFont(FONT_STEP); });

    els('[data-theme]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var value = btn.getAttribute('data-theme');
        if (THEMES.indexOf(value) === -1) return;
        localStorage.setItem('reader_theme', value);
        document.documentElement.setAttribute('data-theme', value);
        els('[data-theme]').forEach(function (b) { b.classList.toggle('active', b === btn); });
      });
    });
    var mMinus = qs('#rdr-measure-minus');
    if (mMinus) mMinus.addEventListener('click', function () { adjustMeasure(-MEASURE_STEP); });
    var mPlus = qs('#rdr-measure-plus');
    if (mPlus) mPlus.addEventListener('click', function () { adjustMeasure(MEASURE_STEP); });

    var backTop = qs('#rdr-back-top');
    if (backTop) backTop.addEventListener('click', function () {
      var main = qs('#rdr-main');
      if (main) main.scrollTo({ top: 0, behavior: 'smooth' });
    });
    var main = qs('#rdr-main');
    if (main) main.addEventListener('scroll', updateProgress);

    // Chapter nav (topbar): navigate via JS so scroll is saved first.
    ['#rdr-prev', '#rdr-next'].forEach(function (sel) {
      var btn = qs(sel);
      if (!btn) return;
      btn.addEventListener('click', function (event) {
        var href = btn.getAttribute('href');
        if (btn.hasAttribute('disabled') || !href) { event.preventDefault(); return; }
        event.preventDefault();
        saveScroll();
        flushCoursewareBeforeLeave();
        window.location.href = href;
      });
    });

    // Safety net: save scroll before ANY same-site link (TOC, courseware…).
    document.addEventListener('click', function (event) {
      var target = event.target;
      var link = target && target.closest ? target.closest('a[href]') : null;
      if (link) saveScroll();
    });
    window.addEventListener('beforeunload', saveScroll);
    window.addEventListener('hashchange', function () { jumpToHash(); });

    // 键盘导航：←/→ 切换上一章/下一章（输入框、弹层打开时忽略，避免与课件作答冲突）
    document.addEventListener('keydown', function (event) {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      var target = event.target;
      var tag = target && target.tagName ? target.tagName.toLowerCase() : '';
      if (tag === 'input' || tag === 'textarea' || (target && target.isContentEditable)) return;
      if (document.body.classList.contains('rdr-settings-open')) return;
      if (document.body.classList.contains('rdr-notes-open')) return;
      if (document.body.classList.contains('rdr-lcol-expanded') ||
          document.body.classList.contains('rdr-rcol-expanded')) return;
      var btn = qs(event.key === 'ArrowLeft' ? '#rdr-prev' : '#rdr-next');
      if (btn && !btn.hasAttribute('disabled') && btn.getAttribute('href')) {
        event.preventDefault();
        saveScroll();
        flushCoursewareBeforeLeave();
        window.location.href = btn.getAttribute('href');
      }
    });
  }

  // ---------- 设置面板登录/登出行 ----------
  function renderAuthRow() {
    var row = qs('#rdr-auth-row');
    if (!row) return;
    AUTH.getProfile().then(function (user) {
      if (user) {
        row.innerHTML = '<span class="rdr-auth-user">' +
          escapeHtml((user.user && (user.user.nickname || user.user.email)) || '') +
          '</span><button type="button" id="rdr-logout-btn" data-i18n="logout">' + escapeHtml(t('logout')) + '</button>';
        var out = qs('#rdr-logout-btn');
        if (out) out.addEventListener('click', function () {
          AUTH.logout();
          renderAuthRow();
          // 登出后重新渲染课件面板（会回到锁屏）
          if (state.current && state.current.chapter && state.current.chapter.cw) {
            renderCourseware(state.current.chapter.cw);
          }
        });
      } else {
        row.innerHTML = '<button type="button" id="rdr-login-btn" data-i18n="login">' + escapeHtml(t('login')) + '</button>';
        var login = qs('#rdr-login-btn');
        if (login) login.addEventListener('click', function () {
          AUTH.openLoginModal(function () {
            renderAuthRow();
            if (state.current && state.current.chapter && state.current.chapter.cw) {
              renderCourseware(state.current.chapter.cw);
            }
          });
        });
      }
    });
  }

  // ---------- Three-column layout ----------

  // Left TOC column is FIXED width (--rdr-lcol-w = 280px) — no divider, not draggable.
  var RCOL_MIN = 140;   // courseware floor — freely draggable, just enough to grab the divider
  var DIVIDER_W = 8;    // matches --rdr-divider-w
  var CENTER_MIN = 60;  // reading pane floor so it never collapses to 0

  // Right (courseware) column is fully free: it can grow to fill everything
  // right of the fixed TOC column. The max is viewport-dependent, so it is
  // computed live (the left TOC column is fixed width).
  function rcolMax() {
    var lw = document.body.classList.contains('rdr-lcol-collapsed') ? 0
      : (parseInt(getComputedStyle(document.documentElement).getPropertyValue('--rdr-lcol-w'), 10) || 280);
    return Math.max(RCOL_MIN, window.innerWidth - lw - DIVIDER_W * 2 - CENTER_MIN);
  }

  // Two breakpoints, two different behaviours:
  //   ≤1023           both side columns are drawers (phone / portrait iPad)
  //   1024–1279       left TOC is inline but collapsible, right courseware is a drawer
  //   ≥1280           both columns inline and collapsible
  var mqNarrow = window.matchMedia('(max-width: 1279px)');
  var mqDrawer = window.matchMedia('(max-width: 1023px)');

  function isNarrow() { return mqNarrow.matches; }
  function isDrawer() { return mqDrawer.matches; }

  function clamp(value, min, max) { return Math.max(min, Math.min(max, value)); }

  function saveLayoutState() {
    var root = document.documentElement;
    try {
      var rw = parseInt(getComputedStyle(root).getPropertyValue('--rdr-rcol-w'), 10);
      localStorage.setItem('reader_rcol_w', String(isFinite(rw) && rw ? rw : 360));
      localStorage.setItem('reader_lcol_collapsed', String(document.body.classList.contains('rdr-lcol-collapsed')));
      // 无课件的书强制收起右栏，不能把这个状态写回偏好（否则下一本书也会被收起）
      if (!state.rcolNoCourseware) {
        localStorage.setItem('reader_rcol_collapsed', String(document.body.classList.contains('rdr-rcol-collapsed')));
      }
    } catch (e) { /* localStorage unavailable */ }
  }

  function restoreLayoutState() {
    var root = document.documentElement;
    function read(key, fallback) {
      try {
        var v = localStorage.getItem(key);
        return v == null ? fallback : v;
      } catch (e) { return fallback; }
    }
    var rw = parseInt(read('reader_rcol_w', '360'), 10);
    if (isFinite(rw)) root.style.setProperty('--rdr-rcol-w', clamp(rw, RCOL_MIN, rcolMax()) + 'px');
    // Left TOC collapse applies wherever the column is inline (tablet + desktop);
    // the right column only collapses where it is inline (desktop).
    var lInline = !isDrawer();
    var rInline = !isNarrow();
    document.body.classList.toggle('rdr-lcol-collapsed',
      lInline && read('reader_lcol_collapsed', 'false') === 'true');
    document.body.classList.toggle('rdr-rcol-collapsed',
      state.rcolNoCourseware || (rInline && read('reader_rcol_collapsed', 'false') === 'true'));
  }

  function setColCollapsed(cls, collapsed) {
    document.body.classList.toggle(cls, collapsed);
    saveLayoutState();
    syncColAria();
  }

  function syncColAria() {
    syncTopbarAria();
  }

  function syncTopbarAria() {
    var body = document.body;
    var menu = qs('#rdr-menu');
    var cw = qs('#rdr-courseware');
    if (isDrawer()) {
      if (menu) menu.setAttribute('aria-expanded', String(body.classList.contains('rdr-lcol-expanded')));
    } else if (menu) {
      menu.setAttribute('aria-expanded', String(!body.classList.contains('rdr-lcol-collapsed')));
    }
    if (isNarrow()) {
      if (cw) cw.setAttribute('aria-expanded', String(body.classList.contains('rdr-rcol-expanded')));
    } else if (cw) {
      cw.setAttribute('aria-expanded', String(!body.classList.contains('rdr-rcol-collapsed')));
    }
  }

  function syncDividerAria() {
    var root = document.documentElement;
    var rw = parseInt(getComputedStyle(root).getPropertyValue('--rdr-rcol-w'), 10) || 360;
    var max = rcolMax();
    var dr = qs('#rdr-divider-cr');
    if (dr) {
      dr.setAttribute('aria-valuemin', String(RCOL_MIN));
      dr.setAttribute('aria-valuemax', String(max));
      dr.setAttribute('aria-valuenow', String(clamp(rw, RCOL_MIN, max)));
    }
  }

  function wireColToggles() {
    // Collapse buttons removed from column headers; toggling is handled
    // by the topbar (#rdr-menu for the TOC column, #rdr-courseware for the
    // courseware column). Center column is not collapsible.
  }

  function syncScrim() {
    var scrim = qs('#rdr-scrim');
    if (!scrim) return;
    var open = document.body.classList.contains('rdr-lcol-expanded') ||
               document.body.classList.contains('rdr-rcol-expanded');
    if (open) scrim.removeAttribute('hidden');
    else scrim.setAttribute('hidden', '');
  }

  function wireTopbarToggles() {
    var menu = qs('#rdr-menu');
    if (menu) menu.addEventListener('click', function () {
      if (isDrawer()) {
        document.body.classList.toggle('rdr-lcol-expanded');
      } else {
        setColCollapsed('rdr-lcol-collapsed', !document.body.classList.contains('rdr-lcol-collapsed'));
      }
      syncTopbarAria();
      syncScrim();
    });
    var cw = qs('#rdr-courseware');
    if (cw) cw.addEventListener('click', function () {
      if (isNarrow()) {
        document.body.classList.toggle('rdr-rcol-expanded');
      } else {
        setColCollapsed('rdr-rcol-collapsed', !document.body.classList.contains('rdr-rcol-collapsed'));
      }
      syncTopbarAria();
      syncScrim();
    });
    function onBreakpointChange() {
      document.body.classList.remove('rdr-lcol-expanded', 'rdr-rcol-expanded');
      // Rebuild collapse state for the mode we just entered: drawer modes drop
      // the desktop collapse classes, inline modes restore them from storage.
      restoreLayoutState();
      syncColAria();
      syncTopbarAria();
      syncScrim();
    }
    mqNarrow.addEventListener('change', onBreakpointChange);
    mqDrawer.addEventListener('change', onBreakpointChange);
  }

  function wireDrawerClose() {
    var leftClose = qs('#rdr-sidebar .rdr-drawer-close');
    if (leftClose) leftClose.addEventListener('click', function () {
      document.body.classList.remove('rdr-lcol-expanded');
      syncTopbarAria();
      syncScrim();
    });
    var rightClose = qs('#rdr-courseware-panel .rdr-drawer-close');
    if (rightClose) rightClose.addEventListener('click', function () {
      document.body.classList.remove('rdr-rcol-expanded');
      syncTopbarAria();
      syncScrim();
    });
    var scrim = qs('#rdr-scrim');
    if (scrim) scrim.addEventListener('click', function () {
      document.body.classList.remove('rdr-lcol-expanded', 'rdr-rcol-expanded');
      syncTopbarAria();
      syncScrim();
    });
  }

  function wireDividerDrag() {
    var pairs = [
      ['#rdr-divider-cr', '--rdr-rcol-w', RCOL_MIN, rcolMax, -1]
    ];
    pairs.forEach(function (pair) {
      var divider = qs(pair[0]);
      if (!divider) return;
      var prop = pair[1], min = pair[2], maxFn = pair[3], dir = pair[4];
      divider.addEventListener('pointerdown', function (e) {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        var root = document.documentElement;
        var startX = e.clientX;
        var startW = parseInt(getComputedStyle(root).getPropertyValue(prop), 10) || 0;
        document.body.classList.add('rdr-dragging');
        divider.setPointerCapture(e.pointerId);
        function move(ev) {
          // dir=+1: 分隔条往右拖 → 左栏变宽（正常）
          // dir=-1: 分隔条往右拖 → 右栏变窄（分隔条在中栏与右栏之间）
          var w = clamp(startW + dir * (ev.clientX - startX), min, maxFn());
          root.style.setProperty(prop, w + 'px');
          divider.setAttribute('aria-valuenow', String(w));
        }
        function up() {
          document.body.classList.remove('rdr-dragging');
          divider.removeEventListener('pointermove', move);
          divider.removeEventListener('pointerup', up);
          divider.removeEventListener('pointercancel', up);
          saveLayoutState();
          syncDividerAria();
        }
        divider.addEventListener('pointermove', move);
        divider.addEventListener('pointerup', up);
        divider.addEventListener('pointercancel', up);
      });
    });
  }

  function wireDividerKeyboard() {
    var pairs = [
      ['#rdr-divider-cr', '--rdr-rcol-w', RCOL_MIN, rcolMax, -1]
    ];
    pairs.forEach(function (pair) {
      var divider = qs(pair[0]);
      if (!divider) return;
      var prop = pair[1], min = pair[2], maxFn = pair[3], dir = pair[4];
      divider.addEventListener('keydown', function (e) {
        var root = document.documentElement;
        var current = parseInt(getComputedStyle(root).getPropertyValue(prop), 10) || 0;
        var next = current;
        if (e.key === 'ArrowLeft') next = current - 10 * dir;
        else if (e.key === 'ArrowRight') next = current + 10 * dir;
        else if (e.key === 'Home') next = min;
        else if (e.key === 'End') next = maxFn();
        else return;
        e.preventDefault();
        next = clamp(next, min, maxFn());
        root.style.setProperty(prop, next + 'px');
        divider.setAttribute('aria-valuenow', String(next));
        saveLayoutState();
      });
    });
  }

  function initLayout() {
    restoreLayoutState();
    wireColToggles();
    wireTopbarToggles();
    wireDrawerClose();
    wireDividerDrag();
    wireDividerKeyboard();
    syncDividerAria();
    syncColAria();
    syncTopbarAria();

    // Window shrink: pull the courseware back within the new max so the
    // reading pane is never crushed into negative space. Desktop only — on
    // narrow screens the courseware is a drawer with no drag bounds.
    window.addEventListener('resize', function () {
      if (isNarrow()) return;
      var root = document.documentElement;
      var rw = parseInt(getComputedStyle(root).getPropertyValue('--rdr-rcol-w'), 10) || 360;
      var max = rcolMax();
      if (isFinite(rw) && rw > max) {
        root.style.setProperty('--rdr-rcol-w', max + 'px');
        saveLayoutState();
        syncDividerAria();
      }
    });
  }

  // ---------- Courseware panel ----------

  function fetchCoursewareData(bookId) {
    if (state.coursewareData) return Promise.resolve(state.coursewareData);
    return fetch(bookId + '/courseware/assets/data/courseware.json')
      .then(function (resp) {
        if (!resp.ok) throw new Error('HTTP ' + resp.status);
        return resp.json();
      })
      .then(function (data) {
        state.coursewareData = data;
        return data;
      });
  }

  function findCoursewareChapter(data, cwId) {
    if (!data || !Array.isArray(data.parts)) return null;
    for (var i = 0; i < data.parts.length; i++) {
      var chapters = data.parts[i].chapters || [];
      for (var j = 0; j < chapters.length; j++) {
        if (chapters[j].id === cwId) return chapters[j];
      }
    }
    return null;
  }

  function answersKey(cwId) { return 'courseware_answers_' + cwId; }
  // 完成标记按 书 + 账号 分区（P3-1）。旧的全局键 'courseware_progress' 会在三本书的同名章节、
  // 同设备的不同账号之间串，独立课件页（storage.js）也用这个键名；新键还没写过时从旧键继承，旧键本身不动。
  function progressKey() {
    var uid = jwtSub(AUTH.getToken());
    return 'courseware_progress_' + state.bookId + (uid ? '_' + uid : '');
  }
  function readProgress() {
    var done = readJson(progressKey(), null);
    if (Array.isArray(done)) return done;
    var legacy = readJson('courseware_progress', []);
    return Array.isArray(legacy) ? legacy.slice() : [];
  }

  function readJson(key, fallback) {
    try {
      var raw = localStorage.getItem(key);
      return raw == null ? fallback : JSON.parse(raw);
    } catch (e) { return fallback; }
  }

  function renderCourseware(cwId) {
    var panel = qs('#rdr-cw-content');
    if (!panel) return;
    stopCoursewareSync();
    if (!AUTH.isLoggedIn()) {
      panel.innerHTML =
        '<div class="rdr-cw-lock">' +
        '<p class="rdr-cw-lock-title">' + escapeHtml(t('cwLockTitle')) + '</p>' +
        '<button type="button" class="rdr-cw-lock-btn" id="rdr-cw-login-btn">' + escapeHtml(t('login')) + '</button>' +
        '</div>';
      var loginBtn = panel.querySelector('#rdr-cw-login-btn');
      if (loginBtn) loginBtn.addEventListener('click', function () {
        AUTH.openLoginModal(function () {
          renderCourseware(cwId);
          renderAuthRow();   // 同步齿轮设置里的登录/登出行
        });
      });
      return;
    }
    if (!state.coursewareData && state.coursewareError) {   // 加载失败 ≠ 本章没有课件（P3-2）
      panel.innerHTML =
        '<div class="rdr-cw-empty"><div class="rdr-cw-empty-title">' + escapeHtml(t('cwLoadFailed')) + '</div>' +
        '<p>' + escapeHtml(t('cwLoadFailedHint')) + '</p>' +
        '<button type="button" class="rdr-cw-lock-btn" id="rdr-cw-retry-btn">' + escapeHtml(t('retry')) + '</button></div>';
      var retryBtn = panel.querySelector('#rdr-cw-retry-btn');
      if (retryBtn) retryBtn.addEventListener('click', function () {
        retryBtn.disabled = true;
        loadCoursewareData().then(function () { renderCourseware(cwId); });
      });
      return;
    }
    var chapter = findCoursewareChapter(state.coursewareData, cwId);
    if (!chapter) {
      panel.innerHTML =
        '<div class="rdr-cw-empty"><div class="rdr-cw-empty-title">' + escapeHtml(t('cwEmpty')) + '</div>' +
        '<p>' + escapeHtml(t('cwEmptyChapter')) + '</p></div>';
      return;
    }
    var savedLocal = {};   // 已登录后端为准；不读跨用户的旧 courseware_answers 键
    var done = readProgress();
    var doneFlag = done.indexOf(cwId) !== -1;
    var html = '';

    html += '<section class="rdr-cw-section">';
    html += '<h2 class="rdr-cw-section-title">' + escapeHtml(t('summary')) + '</h2>';
    html += '<p class="rdr-cw-text">' + (escapeHtml(chapter.summary) || escapeHtml(t('noSummary'))) + '</p>';
    html += '</section>';

    if (chapter.scriptures && chapter.scriptures.length) {
      html += '<section class="rdr-cw-section"><h2 class="rdr-cw-section-title">' + escapeHtml(t('scriptures')) + '</h2><ul class="rdr-cw-list">';
      chapter.scriptures.forEach(function (s) { html += '<li>' + escapeHtml(s) + '</li>'; });
      html += '</ul></section>';
    }

    if (chapter.keyTerms && chapter.keyTerms.length) {
      html += '<section class="rdr-cw-section"><h2 class="rdr-cw-section-title">' + escapeHtml(t('keyTerms')) + '</h2><ul class="rdr-cw-term-list">';
      chapter.keyTerms.forEach(function (t) { html += '<li class="rdr-cw-term-pill">' + escapeHtml(t) + '</li>'; });
      html += '</ul></section>';
    }

    if (chapter.outline && chapter.outline.length) {
      html += '<section class="rdr-cw-section"><h2 class="rdr-cw-section-title">' + escapeHtml(t('outline')) + '</h2><ol class="rdr-cw-outline-list">';
      chapter.outline.forEach(function (o) {
        var cls = o.level === 4 ? 'level-4' : 'level-3';
        html += '<li class="' + cls + '">' + escapeHtml(o.text) + '</li>';
      });
      html += '</ol></section>';
    }

    var qtypes = ['guided', 'exploratory', 'practical'];
    qtypes.forEach(function (qt) {
      var list = chapter.questions && chapter.questions[qt];
      if (!list || !list.length) return;
      html += '<section class="rdr-cw-section"><h2 class="rdr-cw-section-title">' + escapeHtml(t(qt)) + '</h2>';
      list.forEach(function (q, qi) {
        var saved = (savedLocal[qt] && savedLocal[qt][qi]) ? savedLocal[qt][qi] : '';
        html += '<div class="rdr-cw-question-card">';
        html += '<p class="rdr-cw-question-text">' + escapeHtml(q) + '</p>';
        html += '<p class="rdr-cw-q-updated" hidden>' + escapeHtml(t('questionUpdated')) + '</p>';
        html += '<textarea class="rdr-cw-answer-input" data-qtype="' + qt + '" data-index="' + qi +
          '" data-fp="' + questionFp(q) + '" rows="2" placeholder="' + escapeHtml(t('answerPlaceholder')) +
          '" aria-label="' + escapeHtml(t('answerLabel', { type: t(qt), n: qi + 1 })) + '">' +
          escapeHtml(saved) + '</textarea>';
        html += '</div>';
      });
      html += '</section>';
    });

    html += '<section class="rdr-cw-section">';
    html += '<button class="rdr-cw-btn-done" type="button" data-cw="' + escapeHtml(cwId) + '" aria-pressed="' +
      (doneFlag ? 'true' : 'false') + '">' + escapeHtml(t(doneFlag ? 'markedDone' : 'markDone')) + '</button>';
    html += '</section>';
    html += '<p class="rdr-cw-sync" role="status" aria-live="polite" hidden></p>';

    panel.innerHTML = html;
    mountCoursewareSync(cwId, panel);
    bindCwMarkDone(cwId);
  }

  // ---------- 课件作答同步（P1-1 / P1-2）----------
  // 每次输入先同步写本地草稿，停顿 CW_SAVE_DELAY 或失焦时 PUT；翻章、pagehide、切到后台时用 keepalive 冲刷。
  // 本地草稿就是待发队列，所以随时离开页面，最坏也只是"下次打开本章再补发"。
  // 失败分流：401/403 → 不清 token，提示重新登录；网络错误 / 5xx / 429 → 离线暂存并退避重试；
  // 其余 4xx（如内容超长）→ 保留草稿，不再自动重试。
  var CW_SAVE_DELAY = 1000;
  var CW_RETRY = [5000, 15000, 30000, 60000];
  var cwSync = null;   // 当前面板的同步上下文；面板重绘（登录/登出）时整体替换

  function cwInputs(ctx) { return Array.prototype.slice.call(ctx.panel.querySelectorAll('.rdr-cw-answer-input')); }
  function cwKey(input) { return input.getAttribute('data-qtype') + ':' + input.getAttribute('data-index'); }
  function cwGet(ctx, input) {   // localStorage 写不进去（配额/隐私模式）时草稿暂存在内存里
    return ctx.mem[cwKey(input)] ||
      loadDraft(ctx.uid, ctx.cwId, input.getAttribute('data-qtype'), input.getAttribute('data-index'));
  }
  function cwPut(ctx, input, d) {
    if (saveDraft(ctx.uid, ctx.cwId, input.getAttribute('data-qtype'), input.getAttribute('data-index'), d)) delete ctx.mem[cwKey(input)];
    else ctx.mem[cwKey(input)] = d;
  }
  function cwDrop(ctx, input) {
    delete ctx.mem[cwKey(input)];
    clearDraft(ctx.uid, ctx.cwId, input.getAttribute('data-qtype'), input.getAttribute('data-index'));
    input.classList.remove('rdr-cw-unsynced');
  }

  /* 题目指纹（P2-4）：作答按「题型 + 序号」位置存，数据重建后同一位置可能换了题。作答所针对的题目指纹
     （有本地草稿看草稿的，否则看服务器的）与当前题目不同 → 显示「题目已更新」，作答照常显示、不丢；
     指纹未知（旧笔记 / 旧草稿）或作答为空时不标。在当前题目下编辑过的作答随新指纹保存，标记随之消失。 */
  function cwMarkStale(ctx, input) {
    var d = cwGet(ctx, input);
    var fp = d ? d.fp : ctx.fp[cwKey(input)];
    var stale = !!fp && fp !== input.getAttribute('data-fp') && input.value !== '';
    setVisible(input.parentNode && input.parentNode.querySelector('.rdr-cw-q-updated'), stale);
  }

  function cwStatus(ctx, kind) {
    ctx.status = kind;
    var el = ctx.panel.querySelector('.rdr-cw-sync');
    if (!el) return;
    var text = {
      pending: t('syncPending'),
      saving: t('syncSaving'),
      saved: t('syncSaved'),
      offline: navigator.onLine === false ? t('syncOffline') : t('syncDown'),
      auth: t('syncAuth'),
      error: t('syncError')
    }[kind] || '';
    el.className = 'rdr-cw-sync' + (kind ? ' is-' + kind : '');
    el.textContent = text;
    if (kind === 'auth') {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'rdr-cw-sync-login';
      btn.textContent = t('relogin');
      btn.addEventListener('click', function () {
        AUTH.openLoginModal(function () {
          renderCourseware(ctx.cwId);   // 新上下文会先合并服务器版本，再补发本地草稿
          renderAuthRow();
        });
      });
      el.appendChild(btn);
    }
    setVisible(el, !!text);
  }

  // 拉服务器作答并与本地草稿合并。本地胜出：本页刚输入过 / 草稿基于当前服务器内容（sh 一致）/
  // 旧版草稿（sh 未知）；服务器在这次编辑之后被别处改过（sh 不一致）时按时间新者胜。
  function cwLoad(ctx) {
    return fetch(notesUrl(ctx.cwId), { headers: { Authorization: 'Bearer ' + AUTH.getToken() } }).then(function (r) {
      if (r.status === 401 || r.status === 403) return 'auth';
      if (!r.ok) return 'down';
      return r.json().then(function (data) {
        if (!data || !Array.isArray(data.notes)) return 'down';
        if (cwSync !== ctx) return 'stale';
        var byKey = {};
        data.notes.forEach(function (n) { byKey[n.question_type + ':' + n.question_index] = n; });
        cwInputs(ctx).forEach(function (input) {
          var key = cwKey(input), n = byKey[key];
          var server = n && typeof n.content === 'string' ? n.content : '';
          ctx.known[key] = server;
          ctx.fp[key] = n && typeof n.question_fingerprint === 'string' ? n.question_fingerprint : null;
          var d = cwGet(ctx, input);
          if (!d) { if (!ctx.touched[key]) input.value = server; return; }
          if (d.v === server) { cwDrop(ctx, input); return; }
          var localWins = ctx.touched[key] || d.sh === null || d.sh === textHash(server) ||
            !(Date.parse(n && n.updated_at) > d.ts);
          if (localWins) {
            if (!ctx.touched[key]) input.value = d.v;
            input.classList.add('rdr-cw-unsynced');
          } else {
            input.value = server;
            cwDrop(ctx, input);
          }
        });
        cwInputs(ctx).forEach(function (input) { cwMarkStale(ctx, input); });
        ctx.loaded = true;
        return 'ok';
      }, function () { return 'down'; });
    }, function () { return 'down'; });
  }
  function cwEnsureLoaded(ctx) {
    if (ctx.loaded) return Promise.resolve('ok');
    if (!ctx.loading) ctx.loading = cwLoad(ctx).then(function (res) { ctx.loading = null; return res; });
    return ctx.loading;
  }

  // PUT 一道题的当前草稿。同一题同时只发一个请求（新版本等在途的回来再发，保证服务器上是最后一版）；
  // 离开页面时例外，keepalive 直接补发新版本。
  function cwSend(ctx, input, keepalive) {
    var key = cwKey(input), d = cwGet(ctx, input);
    if (!d) return Promise.resolve('ok');
    var fly = ctx.inflight[key];
    if (fly && fly.ts === d.ts) return fly.p;
    if (fly && !keepalive) { ctx.again = true; return fly.p; }
    var payload = { book: state.bookId, chapter: ctx.cwId, question_type: input.getAttribute('data-qtype'),
      question_index: Number(input.getAttribute('data-index')), content: d.v };
    if (d.fp) payload.question_fingerprint = d.fp;   // 草稿写下时的题目指纹；旧草稿没有，服务器存 NULL（不参与校验）
    var body = JSON.stringify(payload);
    var req;
    try {
      req = fetch('/api/courseware/notes', {
        method: 'PUT',
        keepalive: !!keepalive,
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + AUTH.getToken() },
        body: body
      });
    } catch (e) { req = Promise.reject(e); }
    var entry = { ts: d.ts };
    entry.p = req.then(function (r) {
      if (r.status === 401 || r.status === 403) return 'auth';
      if (r.status === 429 || r.status >= 500) return 'down';
      if (!r.ok) return 'bad';
      // 非 JSON 的 200（路由未部署、代理页）不算保存成功
      return r.json().then(function (data) { return data && data.success ? 'ok' : 'down'; }, function () { return 'down'; });
    }, function () { return 'down'; }).then(function (res) {
      if (ctx.inflight[key] === entry) delete ctx.inflight[key];
      if (res === 'ok') {
        var sk = state.bookId + '/' + ctx.cwId + '/' + key;
        if (!evCwSave[sk]) { evCwSave[sk] = 1; evTrack('cw_save', state.bookId + '/' + ctx.cwId); }
        ctx.known[key] = d.v;
        ctx.fp[key] = d.fp || null;
        var cur = cwGet(ctx, input);
        if (cur && cur.ts === d.ts && cur.v === d.v) cwDrop(ctx, input);
        else if (cur) { cur.sh = textHash(d.v); cwPut(ctx, input, cur); ctx.again = true; }   // 发送期间又改过：以刚写入的版本为基准再发一轮
        cwMarkStale(ctx, input);
      }
      return res;
    });
    ctx.inflight[key] = entry;
    return entry.p;
  }

  function cwFlush(ctx, keepalive) {
    if (!ctx || !ctx.uid) return Promise.resolve();
    clearTimeout(ctx.saveTimer); ctx.saveTimer = 0;
    if (ctx.authFailed) return Promise.resolve();          // 等重新登录
    if (!ctx.loaded) {
      // 还没拿到服务器版本：先合并再发，避免盲写覆盖别处的修改。离开页面时来不及，草稿留在本地，下次打开本章再合并
      if (keepalive) return Promise.resolve();
      return cwEnsureLoaded(ctx).then(function (res) {
        if (cwSync !== ctx) return;
        if (res === 'ok') return cwFlush(ctx);
        cwSettle(ctx, [res]);
      });
    }
    var pending = cwInputs(ctx).filter(function (input) { return !!cwGet(ctx, input); });
    if (!pending.length) {
      if (ctx.status === 'pending' || ctx.status === 'saving') cwStatus(ctx, 'saved');
      return Promise.resolve();
    }
    if (!keepalive) cwStatus(ctx, 'saving');
    return Promise.all(pending.map(function (input) { return cwSend(ctx, input, keepalive); })).then(function (results) {
      if (cwSync === ctx) cwSettle(ctx, results);
    });
  }

  function cwSettle(ctx, results) {
    if (results.indexOf('auth') !== -1) {
      ctx.authFailed = true;
      clearTimeout(ctx.retryTimer);
      cwStatus(ctx, 'auth');
      return;
    }
    if (results.indexOf('down') !== -1) {
      cwStatus(ctx, 'offline');
      clearTimeout(ctx.retryTimer);
      ctx.retryTimer = setTimeout(function () {
        ctx.retryTimer = 0;
        if (cwSync === ctx) cwFlush(ctx);
      }, CW_RETRY[Math.min(ctx.retryN++, CW_RETRY.length - 1)]);
      return;
    }
    if (results.indexOf('bad') !== -1) { cwStatus(ctx, 'error'); return; }
    ctx.retryN = 0;
    if (ctx.again) { ctx.again = false; cwFlush(ctx); return; }
    if (results.indexOf('ok') !== -1 && ctx.status !== 'pending') cwStatus(ctx, 'saved');
  }

  function cwStart(ctx) {
    cwInputs(ctx).forEach(function (input) {
      var key = cwKey(input);
      var d = cwGet(ctx, input);
      if (d) { input.value = d.v; input.classList.add('rdr-cw-unsynced'); cwMarkStale(ctx, input); }   // 离线也先看到自己写过的内容
      input.addEventListener('input', function () {
        if (cwSync !== ctx) return;
        ctx.touched[key] = true;
        var known = Object.prototype.hasOwnProperty.call(ctx.known, key) ? ctx.known[key] : null;
        cwPut(ctx, input, { v: input.value, ts: draftTick(), sh: known == null ? null : textHash(known),
          fp: input.getAttribute('data-fp') });
        input.classList.add('rdr-cw-unsynced');
        cwMarkStale(ctx, input);
        if (!ctx.authFailed) cwStatus(ctx, 'pending');
        clearTimeout(ctx.saveTimer);
        ctx.saveTimer = setTimeout(function () { ctx.saveTimer = 0; cwFlush(ctx); }, CW_SAVE_DELAY);
      });
      input.addEventListener('change', function () { if (cwSync === ctx) cwFlush(ctx); });
    });
    cwFlush(ctx);   // 先拉服务器版本合并，再补发胜出的本地草稿
  }

  function mountCoursewareSync(cwId, panel) {
    var ctx = cwSync = { cwId: cwId, panel: panel, uid: jwtSub(AUTH.getToken()), known: {}, fp: {}, touched: {}, mem: {},
      inflight: {}, loaded: false, loading: null, authFailed: false, again: false, retryN: 0,
      saveTimer: 0, retryTimer: 0, status: '' };
    if (ctx.uid) { cwStart(ctx); return; }
    // 非 JWT 令牌（本地 mock 等）：退回资料接口取账号 id
    AUTH.getProfile().then(function (p) {
      if (cwSync !== ctx) return;
      ctx.uid = p && p.user && p.user.id != null ? String(p.user.id) : null;
      if (ctx.uid) cwStart(ctx);
      else { ctx.authFailed = true; cwStatus(ctx, 'auth'); }
    });
  }
  function stopCoursewareSync() {
    if (!cwSync) return;
    clearTimeout(cwSync.saveTimer);
    clearTimeout(cwSync.retryTimer);
    cwSync = null;
  }
  // 翻章前调用：keepalive 请求在页面卸载后仍会发完
  function flushCoursewareBeforeLeave() { if (cwSync) cwFlush(cwSync, true); }
  function wireCoursewareSync() {
    window.addEventListener('pagehide', flushCoursewareBeforeLeave);
    document.addEventListener('visibilitychange', function () {
      if (!cwSync) return;
      if (document.visibilityState === 'hidden') cwFlush(cwSync, true);
      else if (cwSync.status === 'offline') { cwSync.retryN = 0; cwFlush(cwSync); }
    });
    window.addEventListener('online', function () {
      if (!cwSync || cwSync.authFailed) return;
      clearTimeout(cwSync.retryTimer);
      cwSync.retryN = 0;
      cwFlush(cwSync);
    });
  }

  function bindCwMarkDone(cwId) {
    var panel = qs('#rdr-cw-content');
    if (!panel) return;
    var btn = panel.querySelector('.rdr-cw-btn-done');
    if (!btn) return;
    btn.addEventListener('click', function () {
      var done = readProgress();
      var idx = done.indexOf(cwId);
      var pressed;
      if (idx === -1) { done.push(cwId); pressed = true; }
      else { done.splice(idx, 1); pressed = false; }
      try { localStorage.setItem(progressKey(), JSON.stringify(done)); } catch (e) { /* ignore */ }
      btn.setAttribute('aria-pressed', pressed ? 'true' : 'false');
      btn.textContent = t(pressed ? 'markedDone' : 'markDone');
    });
  }

  function showCoursewareFor(cwId) {
    var panel = qs('#rdr-cw-content');
    if (!panel) return;
    if (cwId && state.bookId) {
      var ck = state.bookId + '/' + cwId;
      if (!evCwOpen[ck]) { evCwOpen[ck] = 1; evTrack('cw_open', ck); }
    }
    var render = function () { renderCourseware(cwId); };
    if (state.coursewareData) { render(); return; }
    if (state.coursewareReady) {
      state.coursewareReady.then(render, render);
    } else {
      render();
    }
  }

  /* 整本书都没有互动课件时（如学习材料），收起右栏与分隔条：
     否则会留下一条 360px 宽的空面板，占着正文的版面。若读者自己把右栏展开过，
     回到有课件的书时仍按 rdr-rcol-expanded 显示。 */
  function applyRightColumn(manifest) {
    var hasCw = !!(manifest && manifest.courseware);
    document.body.classList.toggle('rdr-no-cw', !hasCw);
    if (!hasCw) document.body.classList.add('rdr-rcol-collapsed');
  }

  function initCoursewarePanel() {
    var panel = qs('#rdr-cw-content');
    if (!state.manifest || !state.manifest.courseware) {
      if (panel) panel.innerHTML =
        '<div class="rdr-cw-empty"><div class="rdr-cw-empty-title">' + escapeHtml(t('cwEmpty')) + '</div>' +
        '<p>' + escapeHtml(t('cwEmptyBook')) + '</p></div>';
      // 无课件的书：整列隐藏，别留一块空面板（按钮由 updateCourseware 隐藏）
      document.body.classList.add('rdr-rcol-collapsed');
      state.rcolNoCourseware = true;
      return;
    }
    loadCoursewareData();
  }
  function loadCoursewareData() {
    state.coursewareError = null;
    state.coursewareReady = fetchCoursewareData(state.bookId)
      .catch(function (err) { state.coursewareError = err || new Error('courseware load failed'); });
    return state.coursewareReady;
  }

  async function init() {
    applySettings();
    renderAuthRow();
    wireStaticUi();
    wireCoursewareSync();
    initLayout();
    var params = new URLSearchParams(window.location.search);
    state.bookId = params.get('book');
    if (!state.bookId) {
      renderError(t('missingBook'));
      return;
    }
    if (!isKnownBook(state.bookId)) {
      state.bookId = null;   // 不拿它拼任何 URL（含"返回书目"链接）
      renderError(t('unknownBook'));
      return;
    }
    try {
      var manifest = await fetchManifest();
      state.manifest = manifest;
      state.chapters = flattenChapters(manifest);
      setUiLang(manifest.lang);
      applyBackLink(manifest.backTo);
      applyRightColumn(manifest);
      document.title = manifest.title || state.bookId;
      var titleEl = qs('#rdr-title');
      if (titleEl) titleEl.textContent = manifest.title || state.bookId;
      renderToc(null);   // cover mode: sidebar TOC with no active chapter
      updateNav();
      updateCourseware(null);
      initCoursewarePanel();
      var index = findChapterIndex(params.get('ch'));
      if (index >= 0) {
        state.current = { index: index, chapter: state.chapters[index].chapter };
        updateNav();
        updateCourseware(state.current.chapter);
        await renderChapter();
      } else {
        renderCover();
        if (window.ReaderAnnotations) window.ReaderAnnotations.mount({ bookId: state.bookId, chapter: null,
          manifest: state.manifest, body: null, onRendered: jumpToHash });
        showCoursewareFor(null);
      }
    } catch (err) {
      renderError(t('bookLoadFailed') + (err && err.message ? err.message : String(err)));
    }
  }

  // Self-initialize; works before or after DOM ready.
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
