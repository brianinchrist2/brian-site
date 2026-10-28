/**
 * reader-auth.js — 共享认证模块（阅读器 + 课件页共用）。
 * 经典脚本，暴露全局 ReaderAuth。自注入登录/注册弹窗。
 * 复用现有认证体系：/api/auth/signin|signup，JWT 存 localStorage.auth_token。
 */
(function () {
  'use strict';

  var TOKEN_KEY = 'auth_token';

  // 弹窗与报错文案（P2-5）：阅读器拿到 manifest.lang 后调 setLang('en')；默认 zh。弹窗每次打开时按当前语言重设文字。
  // en 的 noAccount / haveAccount 末尾留空格：后面紧跟"注册/登录"链接。
  var TEXT = {
    zh: { signIn: '登录', signUp: '注册', close: '关闭', sub: '登录后可查看互动课件并保存笔记', nickname: '昵称',
      email: '邮箱', password: '密码', noAccount: '还没有账号？', haveAccount: '已有账号？', forgot: '忘记密码？',
      signInFailed: '登录失败', signUpFailed: '注册失败', missing: '请填写邮箱和密码', failed: '操作失败' },
    en: { signIn: 'Sign in', signUp: 'Sign up', close: 'Close', sub: 'Sign in to view the interactive courseware and save your notes',
      nickname: 'Nickname', email: 'Email', password: 'Password', noAccount: 'No account yet? ', haveAccount: 'Already have an account? ',
      forgot: 'Forgot password?', signInFailed: 'Sign-in failed', signUpFailed: 'Sign-up failed',
      missing: 'Please enter your email and password', failed: 'Something went wrong' }
  };
  var lang = 'zh';
  function setLang(l) { lang = TEXT[l] ? l : 'zh'; }
  function tr(key) { return TEXT[lang][key]; }

  function ev(n, k) { try { if (window.SiteEv && window.SiteEv.track) window.SiteEv.track(n, k); } catch (e) {} }

  function getToken() { try { return localStorage.getItem(TOKEN_KEY); } catch (e) { return null; } }
  function setToken(token) { try { localStorage.setItem(TOKEN_KEY, token); } catch (e) {} }
  function clearToken() { try { localStorage.removeItem(TOKEN_KEY); } catch (e) {} }
  function isLoggedIn() { return !!getToken(); }

  // 失败（401 / 5xx / 离线）一律只返回 null，不清 token：服务器一次 5xx 不能把读者踢下线，
  // 过期令牌里的账号 id 还要用来找回未同步的课件草稿与批注。只有 logout() 清 token，重新登录会覆盖它。
  async function getProfile() {
    var token = getToken();
    if (!token) return null;
    try {
      var res = await fetch('/api/user/profile', { headers: { Authorization: 'Bearer ' + token } });
      if (!res.ok) return null;
      return await res.json();
    } catch (e) { return null; }
  }

  async function signIn(email, password) {
    var res = await fetch('/api/auth/signin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: email.trim().toLowerCase(), password }),
    });
    var data;
    try { data = await res.json(); } catch (e) { data = {}; }
    if (!res.ok) throw new Error(data.error || tr('signInFailed'));
    setToken(data.token);
    _emitLogin(data);
    ev('signin');
    return data;
  }

  async function signUp(nickname, email, password) {
    var res = await fetch('/api/auth/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nickname, email: email.trim().toLowerCase(), password }),
    });
    var data;
    try { data = await res.json(); } catch (e) { data = {}; }
    if (!res.ok) throw new Error(data.error || tr('signUpFailed'));
    if (data.token) { setToken(data.token); _emitLogin(data); }
    ev('signup');
    return data;
  }

  function logout() {
    clearToken();
    if (window.ReaderAuth && typeof window.ReaderAuth._emitLogout === 'function') {
      window.ReaderAuth._emitLogout();
    }
  }

  var _logoutCallbacks = [];
  function _emitLogout() { _logoutCallbacks.forEach(function (cb) { try { cb(); } catch (e) {} }); }

  var _loginCallbacks = [];
  function _emitLogin(data) { _loginCallbacks.forEach(function (cb) { try { cb(data); } catch (e) {} }); }

  // ---------- 登录/注册弹窗（自注入） ----------
  var _modalEl = null;

  function buildModal() {
    var style = document.createElement('style');
    style.textContent =
      '#ra-modal{position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;background:rgba(20,16,10,.5)}' +
      '#ra-modal[hidden]{display:none}' +
      '.ra-box{background:#fff;border-radius:12px;padding:28px;width:min(360px,90vw);box-shadow:0 12px 40px rgba(0,0,0,.25);font-family:system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif}' +
      '.ra-box h2{margin:0 0 4px;font-size:20px}.ra-sub{color:#666;margin:0 0 18px;font-size:13px}' +
      '.ra-field{margin-bottom:12px}.ra-field label{display:block;font-size:13px;margin-bottom:4px;color:#333}' +
      '.ra-field input{width:100%;box-sizing:border-box;padding:9px 11px;border:1px solid #ccc;border-radius:8px;font-size:14px}' +
      '.ra-err{color:#c0392b;font-size:13px;min-height:18px;margin:0 0 8px}' +
      '.ra-btn{width:100%;padding:10px;border:0;border-radius:8px;background:#8A3517;color:#fff;font-size:15px;cursor:pointer}' +
      '.ra-btn:disabled{opacity:.5}' +
      '.ra-toggle{margin-top:12px;text-align:center;font-size:13px;color:#555}.ra-toggle a{color:#8A3517;cursor:pointer;text-decoration:underline}' +
      '.ra-close{float:right;border:0;background:none;font-size:20px;cursor:pointer;color:#888}';
    document.head.appendChild(style);

    var modal = document.createElement('div');
    modal.id = 'ra-modal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.hidden = true;
    modal.innerHTML =
      '<div class="ra-box">' +
      '<button type="button" class="ra-close" data-ra-aria="close">×</button>' +
      '<h2 data-ra="signIn"></h2><p class="ra-sub" data-ra="sub"></p>' +
      '<div id="ra-nickname-field" class="ra-field" hidden><label for="ra-nickname" data-ra="nickname"></label><input id="ra-nickname" autocomplete="nickname"></div>' +
      '<div class="ra-field"><label for="ra-email" data-ra="email"></label><input id="ra-email" type="email" autocomplete="email"></div>' +
      '<div class="ra-field"><label for="ra-password" data-ra="password"></label><input id="ra-password" type="password" autocomplete="current-password"></div>' +
      '<p class="ra-err" id="ra-err"></p>' +
      '<button type="button" class="ra-btn" id="ra-submit"></button>' +
      '<p class="ra-toggle"><span id="ra-toggle-text"></span><a id="ra-toggle-link"></a></p>' +
      '<p class="ra-toggle"><a href="/reset.html" data-ra="forgot"></a></p>' +
      '</div>';
    document.body.appendChild(modal);
    return modal;
  }

  function openLoginModal(onSuccess) {
    if (!_modalEl) _modalEl = buildModal();
    var modal = _modalEl;
    var register = false;
    var nickField = modal.querySelector('#ra-nickname-field');
    var submit = modal.querySelector('#ra-submit');
    var err = modal.querySelector('#ra-err');
    var toggleLink = modal.querySelector('#ra-toggle-link');
    var toggleText = modal.querySelector('#ra-toggle-text');
    var emailInput = modal.querySelector('#ra-email');
    var passInput = modal.querySelector('#ra-password');
    var nickInput = modal.querySelector('#ra-nickname');

    function reset() {
      register = false; nickField.hidden = true; err.textContent = ''; emailInput.value = ''; passInput.value = '';
      submit.textContent = tr('signIn'); toggleText.textContent = tr('noAccount'); toggleLink.textContent = tr('signUp');
      modal.setAttribute('aria-label', tr('signIn'));
      Array.prototype.forEach.call(modal.querySelectorAll('[data-ra]'), function (el) { el.textContent = tr(el.getAttribute('data-ra')); });
      Array.prototype.forEach.call(modal.querySelectorAll('[data-ra-aria]'), function (el) { el.setAttribute('aria-label', tr(el.getAttribute('data-ra-aria'))); });
    }

    toggleLink.onclick = function () {
      register = !register;
      nickField.hidden = !register;
      submit.textContent = register ? tr('signUp') : tr('signIn');
      toggleText.textContent = register ? tr('haveAccount') : tr('noAccount');
      toggleLink.textContent = register ? tr('signIn') : tr('signUp');
      err.textContent = '';
      ev('auth_open', register ? 'signup' : 'signin');
    };

    modal.querySelector('.ra-close').onclick = function () { modal.hidden = true; };
    modal.addEventListener('click', function (e) { if (e.target === modal) modal.hidden = true; });

    submit.onclick = async function () {
      err.textContent = '';
      submit.disabled = true;
      try {
        var email = emailInput.value.trim();
        var password = passInput.value;
        if (!email || !password) throw new Error(tr('missing'));
        var data = register
          ? await signUp(nickInput.value.trim(), email, password)
          : await signIn(email, password);
        modal.hidden = true;
        if (typeof onSuccess === 'function') onSuccess(data);
      } catch (e) {
        err.textContent = e && e.message ? e.message : tr('failed');
      } finally {
        submit.disabled = false;
      }
    };

    reset();
    modal.hidden = false;
    ev('auth_open', 'signin');
    emailInput.focus();
    return modal;
  }

  /** 返回 Promise<user|null>：已登录直接 resolve；否则弹窗，成功后 resolve user。 */
  function ensureLogin() {
    return getProfile().then(function (user) {
      if (user) return user;
      return new Promise(function (resolve) {
        openLoginModal(function (data) {
          resolve(data && data.user ? data.user : null);
        });
      });
    });
  }

  window.ReaderAuth = {
    getToken: getToken,
    setToken: setToken,
    clearToken: clearToken,
    isLoggedIn: isLoggedIn,
    getProfile: getProfile,
    signIn: signIn,
    signUp: signUp,
    logout: logout,
    openLoginModal: openLoginModal,
    ensureLogin: ensureLogin,
    setLang: setLang,
    onLogout: function (cb) { _logoutCallbacks.push(cb); },
    onLogin: function (cb) { _loginCallbacks.push(cb); },
    _emitLogout: _emitLogout,
    _emitLogin: _emitLogin,
  };
})();
