(function () {
  'use strict';

  var fileInput = document.getElementById('mdr-file-input');
  var dropzone = document.getElementById('mdr-dropzone');
  var chooseBtn = document.getElementById('mdr-choose-btn');
  var reuploadBtn = document.getElementById('mdr-reupload-btn');
  var contentEl = document.getElementById('rdr-content');
  var titleEl = document.getElementById('rdr-title');
  var tocEl = document.getElementById('rdr-toc');
  var mainEl = document.getElementById('rdr-main');
  var progressEl = document.getElementById('rdr-progress');
  var backTopBtn = document.getElementById('rdr-back-top');

  // Sidebar / Drawer
  var menuBtn = document.getElementById('rdr-menu');
  var sidebarEl = document.getElementById('rdr-sidebar');
  var scrimEl = document.getElementById('rdr-scrim');
  var closeBtn = sidebarEl ? sidebarEl.querySelector('.rdr-drawer-close') : null;

  // Settings
  var settingsBtn = document.getElementById('rdr-settings-btn');
  var settingsPanel = document.getElementById('rdr-settings');
  var fontMinus = document.getElementById('rdr-font-minus');
  var fontPlus = document.getElementById('rdr-font-plus');
  var fontLabel = document.getElementById('rdr-font-label');
  var measureMinus = document.getElementById('rdr-measure-minus');
  var measurePlus = document.getElementById('rdr-measure-plus');
  var measureLabel = document.getElementById('rdr-measure-label');
  var themeButtons = document.querySelectorAll('#rdr-settings [data-theme]');

  function openFilePicker() {
    fileInput.value = '';
    fileInput.click();
  }

  function renderMarkdown(text, filename) {
    if (typeof marked === 'undefined' || typeof DOMPurify === 'undefined') {
      contentEl.innerHTML = '<p>解析器加载失败，请刷新页面重试。</p>';
      return;
    }

    marked.setOptions({
      gfm: true,
      breaks: false
    });

    var rawHtml = marked.parse(text);
    var cleanHtml = DOMPurify.sanitize(rawHtml);

    contentEl.innerHTML = '<article class="rdr-article">' + cleanHtml + '</article>';
    mainEl.scrollTop = 0;

    var docTitle = filename.replace(/\.(md|markdown|txt)$/i, '');
    var firstH1 = contentEl.querySelector('h1');
    if (firstH1 && firstH1.textContent.trim()) {
      docTitle = firstH1.textContent.trim();
    }
    titleEl.textContent = docTitle;
    document.title = docTitle + ' — Markdown 本地阅读器';

    buildToc();
    updateProgress();
  }

  function buildToc() {
    tocEl.innerHTML = '';
    var headings = contentEl.querySelectorAll('h1, h2, h3');
    if (!headings.length) {
      var emptyLi = document.createElement('li');
      emptyLi.style.padding = '12px 16px';
      emptyLi.style.color = 'var(--rdr-faint)';
      emptyLi.style.fontSize = '0.88em';
      emptyLi.textContent = '当前文档无标题大纲';
      tocEl.appendChild(emptyLi);
      return;
    }

    headings.forEach(function (h, idx) {
      var id = 'mdr-h-' + idx;
      h.id = id;

      var li = document.createElement('li');
      var a = document.createElement('a');
      a.href = '#' + id;
      a.textContent = h.textContent.trim();

      var tag = h.tagName.toLowerCase();
      if (tag === 'h2') {
        a.className = 'mdr-toc-h2';
      } else if (tag === 'h3') {
        a.className = 'mdr-toc-h3';
      }

      a.addEventListener('click', function (e) {
        e.preventDefault();
        h.scrollIntoView({ behavior: 'smooth', block: 'start' });
        if (window.innerWidth <= 960) {
          closeSidebar();
        }
      });

      li.appendChild(a);
      tocEl.appendChild(li);
    });
  }

  function handleFile(file) {
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function (e) {
      renderMarkdown(String(e.target.result || ''), file.name);
    };
    reader.onerror = function () {
      alert('读取文件失败，请重试。');
    };
    reader.readAsText(file, 'UTF-8');
  }

  // File input & buttons
  fileInput.addEventListener('change', function (e) {
    if (e.target.files && e.target.files[0]) {
      handleFile(e.target.files[0]);
    }
  });

  if (chooseBtn) {
    chooseBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      openFilePicker();
    });
  }

  if (dropzone) {
    dropzone.addEventListener('click', openFilePicker);
    dropzone.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openFilePicker();
      }
    });
  }

  if (reuploadBtn) {
    reuploadBtn.addEventListener('click', openFilePicker);
  }

  // Global drag & drop support (even after a file is loaded)
  ['dragenter', 'dragover'].forEach(function (evtName) {
    mainEl.addEventListener(evtName, function (e) {
      e.preventDefault();
      e.stopPropagation();
      if (dropzone) dropzone.classList.add('is-dragover');
    });
  });

  ['dragleave', 'drop'].forEach(function (evtName) {
    mainEl.addEventListener(evtName, function (e) {
      e.preventDefault();
      e.stopPropagation();
      if (dropzone) dropzone.classList.remove('is-dragover');
    });
  });

  mainEl.addEventListener('drop', function (e) {
    var files = e.dataTransfer && e.dataTransfer.files;
    if (files && files[0]) {
      handleFile(files[0]);
    }
  });

  // Reading progress & back-to-top
  function updateProgress() {
    var scrollTop = mainEl.scrollTop;
    var scrollHeight = mainEl.scrollHeight - mainEl.clientHeight;
    var pct = scrollHeight > 0 ? Math.min(100, Math.max(0, (scrollTop / scrollHeight) * 100)) : 0;
    progressEl.style.width = pct + '%';
    progressEl.setAttribute('aria-valuenow', Math.round(pct));
    if (backTopBtn) {
      backTopBtn.classList.toggle('visible', scrollTop > 320);
    }
  }

  mainEl.addEventListener('scroll', updateProgress, { passive: true });
  if (backTopBtn) {
    backTopBtn.addEventListener('click', function () {
      mainEl.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  // Sidebar toggle
  function openSidebar() {
    document.body.classList.remove('rdr-sidebar-collapsed');
    sidebarEl.classList.add('open');
    if (scrimEl) scrimEl.hidden = false;
    menuBtn.setAttribute('aria-expanded', 'true');
  }

  function closeSidebar() {
    document.body.classList.add('rdr-sidebar-collapsed');
    sidebarEl.classList.remove('open');
    if (scrimEl) scrimEl.hidden = true;
    menuBtn.setAttribute('aria-expanded', 'false');
  }

  menuBtn.addEventListener('click', function () {
    var isMobile = window.innerWidth <= 960;
    if (isMobile) {
      if (sidebarEl.classList.contains('open')) {
        closeSidebar();
      } else {
        openSidebar();
      }
    } else {
      if (document.body.classList.contains('rdr-sidebar-collapsed')) {
        openSidebar();
      } else {
        closeSidebar();
      }
    }
  });

  if (closeBtn) closeBtn.addEventListener('click', closeSidebar);
  if (scrimEl) scrimEl.addEventListener('click', closeSidebar);

  // Settings popover
  settingsBtn.addEventListener('click', function (e) {
    e.stopPropagation();
    var open = settingsPanel.classList.toggle('open');
    settingsPanel.setAttribute('aria-hidden', String(!open));
    settingsBtn.setAttribute('aria-expanded', String(open));
  });

  document.addEventListener('click', function (e) {
    if (settingsPanel.classList.contains('open') && !settingsPanel.contains(e.target) && e.target !== settingsBtn) {
      settingsPanel.classList.remove('open');
      settingsPanel.setAttribute('aria-hidden', 'true');
      settingsBtn.setAttribute('aria-expanded', 'false');
    }
  });

  // Font size
  function getFontSize() {
    var v = parseInt(document.documentElement.style.getPropertyValue('--rdr-font-size'), 10);
    return (v >= 14 && v <= 28) ? v : 18;
  }

  function setFontSize(size) {
    var clamped = Math.min(28, Math.max(14, size));
    document.documentElement.style.setProperty('--rdr-font-size', clamped + 'px');
    fontLabel.textContent = String(clamped);
    try { localStorage.setItem('reader_font', String(clamped)); } catch (e) {}
  }

  fontLabel.textContent = String(getFontSize());
  fontMinus.addEventListener('click', function () { setFontSize(getFontSize() - 1); });
  fontPlus.addEventListener('click', function () { setFontSize(getFontSize() + 1); });

  // Measure (line width)
  function getMeasure() {
    var v = parseInt(document.documentElement.style.getPropertyValue('--rdr-measure'), 10);
    return (v >= 26 && v <= 76) ? v : 38;
  }

  function setMeasure(msr) {
    var clamped = Math.min(76, Math.max(26, msr));
    document.documentElement.style.setProperty('--rdr-measure', clamped + 'em');
    measureLabel.textContent = clamped + 'em';
    try { localStorage.setItem('reader_measure', String(clamped)); } catch (e) {}
  }

  measureLabel.textContent = getMeasure() + 'em';
  measureMinus.addEventListener('click', function () { setMeasure(getMeasure() - 4); });
  measurePlus.addEventListener('click', function () { setMeasure(getMeasure() + 4); });

  // Theme
  function applyTheme(theme) {
    document.documentElement.dataset.theme = theme;
    themeButtons.forEach(function (btn) {
      btn.classList.toggle('active', btn.dataset.theme === theme);
    });
    try { localStorage.setItem('reader_theme', theme); } catch (e) {}
  }

  applyTheme(document.documentElement.dataset.theme || 'light');
  themeButtons.forEach(function (btn) {
    btn.addEventListener('click', function () {
      applyTheme(btn.dataset.theme);
    });
  });
})();
