
(() => {
  'use strict';

  // ==================== STORAGE KEYS ====================
  const SK = {
    USER: 'acc_last_user',
    ATTEMPTS: 'acc_attempts_v1',
    PRESETS: 'acc_presets_v1',
    ACTIVE: 'acc_active_attempt',
    ADMIN_OPEN: 'acc_tab_admin',
    AUTO_OPEN: 'acc_tab_auto',
    MASTER_OPEN: 'acc_tab_master',
    ADMIN_KEY: 'acc_key_admin',
    AUTO_KEY: 'acc_key_auto',
    MASTER_KEY: 'acc_key_master',
    GH_REPO: 'acc_gh_repo',
    GH_TOKEN: 'acc_gh_token',
    SHUF_Q: 'acc_shuf_q',
    SHUF_OPT: 'acc_shuf_opt',
    SHUF_USERS: 'acc_shuf_users',
    DEVICE_ID: 'acc_device_id_v1',
  };

  const DEFAULT_REPO = 'masderak/accreditation-data';
  // Вставьте сюда ссылку вашего бесплатного Cloudflare Worker (чтобы iPhone не спрашивал токен)
  const PROXY_URL = 'https://worker.volqiks.workers.dev';
  const get = (k, def) => {
    const v = localStorage.getItem(k);
    return v === null ? def : v;
  };
  const set = (k, v) => localStorage.setItem(k, String(v));
  const getJson = (k, def) => {
    try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : def; }
    catch { return def; }
  };
  const setJson = (k, v) => localStorage.setItem(k, JSON.stringify(v));

  const getAdminKey = () => get(SK.ADMIN_KEY, 'admin');
  const getAutoKey = () => get(SK.AUTO_KEY, 'auto123');
  const getMasterKey = () => get(SK.MASTER_KEY, 'zarnexis');
  const getRepo = () => get(SK.GH_REPO, DEFAULT_REPO).trim()
    .replace(/^https:\/\/github\.com\//, '').replace(/\.git$/, '').replace(/\/+$/, '');
  const getToken = () => get(SK.GH_TOKEN, '').trim();
  const isCloudReady = () => !!(PROXY_URL || (getRepo() && getToken()));
  const isMaster = () => get(SK.MASTER_OPEN, '0') === '1';
  function getDeviceId() {
    let id = get(SK.DEVICE_ID, '');
    if (!id) {
      const isIos = /iPhone|iPad|iPod/i.test(navigator.userAgent || '');
      const hex = Math.floor(Math.random() * 0xFFFFFF).toString(16).toUpperCase().padStart(6, '0');
      id = (isIos ? 'IOS-' : 'WEB-') + hex;
      set(SK.DEVICE_ID, id);
    }
    return id;
  }
  const getAttDevId = (r) => (r && (r.deviceId || (r.reasons && r.reasons._deviceId))) || '';

  // ==================== STATE ====================
  let TESTS = { variants: [] };
  let screen = 'home'; // home | test | results | admin | auto | master | settings
  let activeAttempt = null;
  let testQuestions = [];
  let testIndex = 0;
  let timerHandle = null;
  let autoTimer = null;
  let expandedAttemptIds = new Set();
  let filterVar = 0;
  let filterUser = '';
  let filterDate = '';
  let adminSearch = '';
  let myFilterVar = 0;
  let lastRenderedQKey = null;

  const $app = document.getElementById('app');
  const $toast = document.getElementById('toast');
  const $modal = document.getElementById('modal-root');

  let toastTimer = null;
  function toast(msg) {
    $toast.textContent = msg;
    $toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => $toast.classList.remove('show'), 2400);
  }

  function esc(s) {
    return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function fmtDur(sec) {
    sec = Math.max(0, Math.floor(sec || 0));
    const m = Math.floor(sec / 60), s = sec % 60;
    return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
  }

  function fmtDay(ts) {
    const d = new Date(ts || Date.now());
    const p = n => String(n).padStart(2, '0');
    return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()}`;
  }

  function fmtTime(ts) {
    const d = new Date(ts || Date.now());
    const p = n => String(n).padStart(2, '0');
    return `${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  function fmtDate(ts) {
    const d = new Date(ts || Date.now());
    const p = n => String(n).padStart(2, '0');
    return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  // ==================== SHUFFLE RULES ====================
  const normKey = s => String(s || '').trim().toLowerCase();
  const getUserRules = () => getJson(SK.SHUF_USERS, []).filter(r => r && normKey(r.name));
  const setUserRule = (name, q, opt) => {
    const key = normKey(name);
    if (!key) return;
    const list = getUserRules().filter(r => normKey(r.name) !== key);
    list.push({ name: name.trim(), q: !!q, opt: !!opt });
    setJson(SK.SHUF_USERS, list);
  };
  const delUserRule = (name) => {
    const key = normKey(name);
    setJson(SK.SHUF_USERS, getUserRules().filter(r => normKey(r.name) !== key));
  };
  const getGlobalShufQ = () => get(SK.SHUF_Q, '0') === '1';
  const getGlobalShufOpt = () => get(SK.SHUF_OPT, '0') === '1';
  const shouldShufQ = (user) => {
    const r = getUserRules().find(x => normKey(x.name) === normKey(user));
    return r ? !!r.q : getGlobalShufQ();
  };
  const shouldShufOpt = (user) => {
    const r = getUserRules().find(x => normKey(x.name) === normKey(user));
    return r ? !!r.opt : getGlobalShufOpt();
  };

  function seededShuffle(arr, seed) {
    const a = arr.slice();
    let s = (seed >>> 0) || 1;
    const rnd = () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    };
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  // ==================== FUZZY RUSSIAN MATCHING ====================
  function normText(s) {
    return String(s || '').toLowerCase().replace(/ё/g, 'е').replace(/[^a-zа-я0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
  }
  function lev(a, b) {
    if (a === b) return 0;
    const dp = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      let prev = dp[0];
      dp[0] = i;
      for (let j = 1; j <= b.length; j++) {
        const tmp = dp[j];
        dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
        prev = tmp;
      }
    }
    return dp[b.length];
  }
  function tokenMatches(kwTok, ansTokens) {
    const stem = kwTok.length >= 6 ? kwTok.slice(0, kwTok.length - 2) : kwTok;
    for (const at of ansTokens) {
      if (at === kwTok) return true;
      if (stem.length >= 4 && at.startsWith(stem)) return true;
      if (kwTok.length >= 5 && lev(kwTok, at) <= (kwTok.length >= 8 ? 2 : 1)) return true;
    }
    return false;
  }
  function keywordHit(userText, keywords) {
    if (!keywords || !keywords.length) return normText(userText).length >= 5;
    const norm = normText(userText);
    if (!norm) return false;
    const ansTokens = norm.split(' ').filter(Boolean);
    for (const kw of keywords) {
      const kNorm = normText(kw);
      if (!kNorm) continue;
      if (norm.includes(kNorm)) return true;
      const kToks = kNorm.split(' ').filter(t => t.length >= 2);
      if (kToks.length && kToks.every(t => tokenMatches(t, ansTokens))) return true;
    }
    return false;
  }

  function evalQuestion(q, ans, reason) {
    const userAns = String(ans || '').trim();
    const userReason = String(reason || '').trim();
    const key = String(q.correctAnswer || '').trim();
    let ok = false;
    if (q.type === 'sequence' || q.type === 'single_choice') {
      ok = userAns.replace(/\D/g, '') === key.replace(/\D/g, '') && key.length > 0;
    } else if (q.type === 'multi_choice') {
      const s1 = userAns.replace(/\D/g, '').split('').sort().join('');
      const s2 = key.replace(/\D/g, '').split('').sort().join('');
      ok = s1.length > 0 && s1 === s2;
    } else if (q.type === 'matching') {
      const uNorm = userAns.toUpperCase().replace(/[^А-ЯA-Z0-9]/g, '');
      const kNorm = key.toUpperCase().replace(/[^А-ЯA-Z0-9]/g, '');
      ok = uNorm.length > 0 && uNorm === kNorm;
    } else if (q.type === 'open_text') {
      ok = keywordHit(userAns, q.keywords || []);
    } else if (q.type === 'choice_with_reason') {
      const keyDigit = key.replace(/\D/g, '');
      const digitOk = userAns.replace(/\D/g, '') === keyDigit && keyDigit.length > 0;
      const rKw = (q.reasonKeywords && q.reasonKeywords.length) ? q.reasonKeywords : (q.keywords || []);
      const reasonOk = rKw.length
        ? keywordHit(userReason, rKw)
        : userReason.length >= 4;
      ok = digitOk && reasonOk;
    }
    return {
      number: q.number,
      type: q.type,
      prompt: q.prompt || '',
      userAnswer: q.type === 'choice_with_reason'
        ? (userAns + (userReason ? ' | Обоснование: ' + userReason : ''))
        : userAns,
      correctAnswer: q.type === 'choice_with_reason' && (q.reasonExample || q.correctReason)
        ? `${key} (${q.reasonExample || q.correctReason})`
        : key,
      correct: ok
    };
  }

  function gradeAttempt(att, variant) {
    const details = [];
    let score = 0;
    const answers = att.answers || {};
    const reasons = att.reasons || {};
    for (const q of variant.questions) {
      const d = evalQuestion(q, answers[String(q.number)], reasons[String(q.number)]);
      if (d.correct) score++;
      details.push(d);
    }
    const maxScore = variant.questions.length || 1;
    const percent = Math.round((score * 100) / maxScore);
    return { score, maxScore, percent, details };
  }

  // ==================== GITHUB SYNC (same repo & schema as Android) ====================
  async function ghReq(method, path, bodyObj) {
    let url, headers;
    if (PROXY_URL) {
      url = `${PROXY_URL.replace(/\/+$/, '')}/contents/${path}`;
      headers = { 'Accept': 'application/json' };
    } else {
      const repo = getRepo(), token = getToken();
      if (!repo || !token) throw new Error('GitHub не настроен');
      url = `https://api.github.com/repos/${repo}/contents/${path}`;
      headers = {
        'Accept': 'application/vnd.github+json',
        'Authorization': `Bearer ${token}`,
        'X-GitHub-Api-Version': '2022-11-28',
      };
    }
    const opts = { method, headers };
    if (bodyObj) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(bodyObj);
    }
    const res = await fetch(url, opts);
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  }

  const b64EncodeUtf8 = str => btoa(unescape(encodeURIComponent(str)));
  const b64DecodeUtf8 = b64 => decodeURIComponent(escape(atob(b64.replace(/\s+/g, ''))));

  async function ghPut(path, text, msg) {
    let sha = null;
    try {
      const cur = await ghReq('GET', path);
      if (cur && cur.sha) sha = cur.sha;
    } catch {}
    const payload = { message: msg, content: b64EncodeUtf8(text) };
    if (sha) payload.sha = sha;
    await ghReq('PUT', path, payload);
  }

  async function ghUploadAttempt(r) {
    if (!isCloudReady()) return;
    try {
      const fin = r.finishedAt || r.completedAt || Date.now();
      const obj = {
        remoteKey: r.remoteKey,
        userName: r.userName,
        variantId: r.variantId,
        variantTitle: r.variantTitle,
        startedAt: r.startedAt || 0,
        finishedAt: fin,
        completedAt: fin,
        durationSeconds: r.durationSeconds || 0,
        score: r.score || 0,
        maxScore: r.maxScore || 25,
        percent: r.percent || 0,
        status: r.status || 'COMPLETED',
        answersJson: JSON.stringify(r.answers || {}),
        reasonsJson: JSON.stringify(Object.assign({}, r.reasons || {}, getAttDevId(r) ? { _deviceId: getAttDevId(r) } : {})),
        detailsJson: JSON.stringify(r.details || []),
        isAutoSolved: false,
        deviceId: getAttDevId(r),
      };
      await ghPut(`data/attempts/${r.remoteKey}.json`, JSON.stringify(obj, null, 2), `Attempt ${r.remoteKey}`);
    } catch {}
  }

  async function ghDeleteAttempt(rk) {
    if (!isCloudReady() || !rk) return;
    try {
      const cur = await ghReq('GET', `data/attempts/${rk}.json`);
      if (cur && cur.sha) {
        await ghReq('DELETE', `data/attempts/${rk}.json`, { message: `Delete attempt ${rk}`, sha: cur.sha });
      }
    } catch {}
  }

  async function ghSyncAttempts() {
    if (!isCloudReady()) return 'Локальный режим (токен не задан в Master)';
    const dir = await ghReq('GET', 'data/attempts');
    const local = getJson(SK.ATTEMPTS, []);
    const byKey = new Map(local.map(a => [a.remoteKey, a]));
    let dl = 0, ul = 0;
    const remoteKeys = new Set();
    if (Array.isArray(dir)) {
      for (const item of dir) {
        if (!item.name || !item.name.endsWith('.json')) continue;
        const rk = item.name.slice(0, -5);
        const sha = item.sha || '';
        remoteKeys.add(rk);
        const prev = byKey.get(rk);
        if (!prev || (sha && prev._sha !== sha)) {
          const f = await ghReq('GET', `data/attempts/${item.name}`);
          if (f && f.content) {
            const o = JSON.parse(b64DecodeUtf8(f.content));
            const safeJson = (s, def) => { try { return typeof s === 'string' ? JSON.parse(s) : (s || def); } catch { return def; } };
            const fin = o.finishedAt || o.completedAt || o.startedAt || 0;
            byKey.set(rk, {
              id: (prev && prev.id) || (Date.now() + Math.floor(Math.random() * 10000)),
              remoteKey: o.remoteKey || rk,
              _sha: sha,
              _synced: true,
              userName: o.userName || 'Без имени',
              variantId: o.variantId || 1,
              variantTitle: o.variantTitle || `Вариант ${o.variantId || 1}`,
              startedAt: o.startedAt || 0,
              finishedAt: fin,
              completedAt: fin,
              durationSeconds: o.durationSeconds || 0,
              score: o.score || 0,
              maxScore: o.maxScore || 25,
              percent: o.percent || 0,
              status: o.status || 'COMPLETED',
              isAutoSolved: false,
              deviceId: o.deviceId || (safeJson(o.reasonsJson, {})._deviceId || ''),
              answers: safeJson(o.answersJson, {}),
              reasons: safeJson(o.reasonsJson, {}),
              details: safeJson(o.detailsJson, []),
            });
            dl++;
          }
        }
      }
    }
    for (const a of local) {
      if (!a.remoteKey) continue;
      if (!remoteKeys.has(a.remoteKey)) {
        if (Array.isArray(dir) && a._synced) {
          byKey.delete(a.remoteKey);
        } else {
          await ghUploadAttempt(a);
          a._synced = true;
          ul++;
        }
      } else {
        const cur = byKey.get(a.remoteKey);
        if (cur) cur._synced = true;
      }
    }
    setJson(SK.ATTEMPTS, Array.from(byKey.values()).sort((a, b) => (b.finishedAt || b.completedAt || 0) - (a.finishedAt || a.completedAt || 0)));
    return `GitHub: загружено ${dl}, отправлено ${ul}`;
  }

  async function ghUploadShuffle() {
    if (!isCloudReady()) return;
    try {
      const cfg = { globalQ: getGlobalShufQ(), globalOpt: getGlobalShufOpt(), users: getUserRules() };
      await ghPut('data/config/shuffle_rules.json', JSON.stringify(cfg, null, 2), 'Update shuffle rules');
    } catch {}
  }

  async function ghSyncShuffle() {
    if (!isCloudReady()) return false;
    try {
      const f = await ghReq('GET', 'data/config/shuffle_rules.json');
      if (f && f.content) {
        const cfg = JSON.parse(b64DecodeUtf8(f.content));
        set(SK.SHUF_Q, cfg.globalQ ? '1' : '0');
        set(SK.SHUF_OPT, cfg.globalOpt ? '1' : '0');
        setJson(SK.SHUF_USERS, Array.isArray(cfg.users) ? cfg.users : []);
        return true;
      }
    } catch {}
    return false;
  }


  async function ghUploadPreset(p) {
    if (!isCloudReady()) return false;
    try {
      const clean = {
        remoteKey: p.remoteKey,
        targetUser: p.targetUser || '*',
        variantId: Number(p.variantId || 0),
        targetPercent: Number(p.targetPercent ?? 100),
        durationSeconds: Number(p.durationSeconds || 30),
        forcedCorrectNumbers: p.forcedCorrectNumbers || '',
        active: p.active !== false,
      };
      await ghPut(`data/presets/${clean.remoteKey}.json`, JSON.stringify(clean, null, 2), `Preset ${clean.remoteKey}`);
      return true;
    } catch {
      return false;
    }
  }

  async function ghDeletePreset(rk) {
    if (!isCloudReady() || !rk) return;
    try {
      const cur = await ghReq('GET', `data/presets/${rk}.json`);
      if (cur && cur.sha) {
        await ghReq('DELETE', `data/presets/${rk}.json`, { message: `Delete preset ${rk}`, sha: cur.sha });
      }
    } catch {}
  }

  async function ghSyncPresets() {
    if (!isCloudReady()) return false;
    try {
      const local = getJson(SK.PRESETS, []);
      for (const lp of local) {
        if (lp && lp._pending) {
          const ok = await ghUploadPreset(lp);
          if (ok) delete lp._pending;
        }
      }
      const dir = await ghReq('GET', 'data/presets');
      const remoteList = [];
      if (Array.isArray(dir)) {
        for (const item of dir) {
          if (!item.name || !item.name.endsWith('.json')) continue;
          const rk = item.name.slice(0, -5);
          const f = await ghReq('GET', `data/presets/${item.name}`);
          if (f && f.content) {
            const o = JSON.parse(b64DecodeUtf8(f.content));
            o.remoteKey = o.remoteKey || rk;
            remoteList.push(o);
          }
        }
        const pendingStill = local.filter(lp => lp && lp._pending);
        const byRk = new Map(remoteList.map(x => [x.remoteKey, x]));
        for (const p of pendingStill) byRk.set(p.remoteKey, p);
        setJson(SK.PRESETS, Array.from(byRk.values()));
        return true;
      }
    } catch {}
    return false;
  }

  let syncBusy = false;
  async function bgSyncForScreen(targetScreen) {
    if (!isCloudReady() || syncBusy) return;
    syncBusy = true;
    try {
      if (targetScreen === 'admin' || targetScreen === 'master' || targetScreen === 'results') {
        await ghSyncAttempts();
      }
      if (targetScreen === 'master' || targetScreen === 'home') {
        await ghSyncShuffle();
      }
      if (targetScreen === 'auto' || targetScreen === 'home' || targetScreen === 'master') {
        await ghSyncPresets();
      }
      if (screen === targetScreen && screen !== 'test') {
        const activeId = document.activeElement && document.activeElement.id;
        if (activeId !== 'adm-search' && activeId !== 'inp-fio' && activeId !== 'rule-fio') {
          render();
        }
      }
    } catch {}
    finally { syncBusy = false; }
  }

  // ==================== UI HELPERS ====================
  function headerHtml(title, sub, showBack) {
    return `<div class="header">
      ${showBack ? '<button class="btn-back" data-act="back"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/></svg></button>' : ''}
      <div class="header-titles">
        <div class="header-title">${esc(title)}</div>
        ${sub ? `<div class="header-sub">${esc(sub)}</div>` : ''}
      </div>
    </div>`;
  }

  function tabsHtml(active) {
    const items = [
      { id: 'home', icon: '≡', label: 'Тесты' },
      { id: 'results', icon: '✓', label: 'Итоги' },
    ];
    if (get(SK.MASTER_OPEN, '0') === '1') {
      items.push({ id: 'master', icon: '★', label: 'Master' });
    } else {
      if (get(SK.ADMIN_OPEN, '0') === '1') items.push({ id: 'admin', icon: '▤', label: 'Статистика' });
      if (get(SK.AUTO_OPEN, '0') === '1') items.push({ id: 'auto', icon: '»', label: 'Автореш.' });
    }
    items.push({ id: 'settings', icon: '⚙', label: 'Настройки' });
    return `<div class="tab-bar">${items.map(t => `
      <div class="tab-item ${active === t.id ? 'active' : ''}" data-tab="${t.id}">
        <div class="tab-icon">${t.icon}</div>
        <div class="tab-label">${t.label}</div>
      </div>`).join('')}</div>`;
  }

  function openModal(title, bodyHtml) {
    $modal.innerHTML = `<div class="modal-bg">
      <div class="modal-box">
        <div class="modal-title">${esc(title)}</div>
        ${bodyHtml}
      </div>
    </div>`;
  }
  const closeModal = () => { $modal.innerHTML = ''; };

  // ==================== RENDER ROUTER ====================
  function render() {
    clearInterval(timerHandle);
    timerHandle = null;
    if (screen === 'home') renderHome();
    else if (screen === 'test') renderTest();
    else if (screen === 'results') renderResults();
    else if (screen === 'admin') renderAdmin();
    else if (screen === 'auto') renderAuto();
    else if (screen === 'master') renderMaster();
    else if (screen === 'settings') renderSettings();
  }

  // ==================== HOME ====================
  function renderHome() {
    const user = get(SK.USER, '');
    const saved = getJson(SK.ACTIVE, null);
    let resumeHtml = '';
    if (saved) {
      const answered = Object.keys(saved.answers || {}).length;
      resumeHtml = `<div class="card warn-card">
        <div style="font-weight:700;color:var(--warn)">Незавершённый тест</div>
        <div class="muted mt-8" style="color:var(--text)">${esc(saved.userName)} • Вариант ${saved.variantId}<br>Отвечено: ${answered}/${saved.maxScore} | Время: ${fmtDur(saved.durationSeconds)}</div>
        <div class="row mt-12">
          <button class="btn btn-amber" data-act="resume-test">Продолжить ▶</button>
          <button class="btn btn-outline danger auto" data-act="discard-active">Сбросить</button>
        </div>
      </div>`;
    }
    const variantsHtml = (TESTS.variants || []).map(v => {
      const shuf = shouldShufQ(user) || shouldShufOpt(user);
      const meta = v.ready
        ? `Заданий: ${v.questions.length} • ${shuf ? 'Режим перемешивания' : 'Строгий порядок'}`
        : 'Ключи уже в базе — тексты вопросов будут добавлены в обновлении';
      return `<div class="card ${v.ready ? '' : 'alt'}">
        <div style="font-size:17px;font-weight:700;color:${v.ready ? 'var(--text)' : 'var(--text-muted)'}">${esc(v.title)}</div>
        <div class="muted mt-8 mb-8">${meta}</div>
        <button class="btn ${v.ready ? 'btn-amber' : 'btn-outline'}" ${v.ready ? `data-start="${v.id}"` : 'disabled'}>
          ${v.ready ? `Начать Вариант ${v.id}` : 'Ожидает обновления'}
        </button>
      </div>`;
    }).join('');

    $app.innerHTML = `${headerHtml('АККРЕДИТАЦИЯ', 'ZARNEXIS • Диагностическое тестирование', false)}
      <div class="scroll-body">
        <div class="card">
          <div class="muted mb-8">Данные тестируемого</div>
          <input id="inp-fio" type="text" placeholder="Введите ФИО (например, Иванов И.И.)" value="${esc(user)}">
        </div>
        ${resumeHtml}
        <div class="section-title">Выберите вариант</div>
        ${variantsHtml}
      </div>
      ${tabsHtml('home')}`;
  }

  function buildAutoPlan(questions, pct, forcedStr) {
    const forcedNums = new Set(
      String(forcedStr || '').split(/[,;\s]+/).map(s => Number(s.trim())).filter(n => Number.isFinite(n) && n > 0)
    );
    const okNums = new Set();
    if (forcedNums.size > 0) {
      questions.forEach(q => { if (forcedNums.has(q.number)) okNums.add(q.number); });
    } else {
      const targetOk = Math.round((questions.length * pct) / 100);
      const idxs = seededShuffle(questions.map((_, i) => i), Date.now());
      idxs.slice(0, targetOk).forEach(i => okNums.add(questions[i].number));
    }
    const answers = {}, reasons = {};
    questions.forEach(q => {
      const k = String(q.number);
      if (okNums.has(q.number)) {
        answers[k] = q.correctAnswer;
        if (q.type === 'choice_with_reason') {
          reasons[k] = q.reasonExample || q.correctReason || (q.reasonKeywords || q.keywords || ['обоснование'])[0];
        }
      } else {
        answers[k] = q.type === 'open_text' ? 'неверный ответ' : '9';
      }
    });
    return { answers, reasons };
  }

  function findMatchingPreset(userName, variantId) {
    const presets = getJson(SK.PRESETS, []).filter(p => p && p.active !== false);
    const uKey = normKey(userName);
    const exact = presets.find(p => normKey(p.targetUser) === uKey && (Number(p.variantId) === 0 || Number(p.variantId) === variantId));
    if (exact) return exact;
    return presets.find(p => String(p.targetUser || '').trim() === '*' && (Number(p.variantId) === 0 || Number(p.variantId) === variantId)) || null;
  }

  function stopAutoRunner() {
    if (autoTimer) { clearInterval(autoTimer); autoTimer = null; }
  }

  function startVariant(varId, customQuestions = null, isRetry = false) {
    stopAutoRunner();
    const inp = document.getElementById('inp-fio');
    const name = (inp ? inp.value : get(SK.USER, '')).trim();
    if (!name && !isRetry) {
      toast('Введите ФИО перед началом теста');
      return;
    }
    if (name) set(SK.USER, name);
    const v = TESTS.variants.find(x => x.id === varId);
    if (!v || !v.ready) return;
    const baseQs = customQuestions || v.questions;
    activeAttempt = {
      remoteKey: `${Date.now()}_${Math.floor(Math.random() * 99999)}`,
      userName: name || get(SK.USER, 'Пользователь'),
      variantId: v.id,
      variantTitle: v.title,
      startedAt: Date.now(),
      durationSeconds: 0,
      maxScore: baseQs.length,
      answers: {},
      reasons: {},
      isAutoSolved: false,
      retryNumbers: customQuestions ? customQuestions.map(q => q.number) : null,
    };
    testQuestions = shouldShufQ(activeAttempt.userName)
      ? seededShuffle(baseQs, activeAttempt.startedAt + 31)
      : baseQs.slice();
    testIndex = 0;
    setJson(SK.ACTIVE, activeAttempt);
    screen = 'test';
    render();

    if (!isRetry) {
      const preset = findMatchingPreset(activeAttempt.userName, v.id);
      if (preset) {
        activeAttempt.isAutoSolved = false;
        const plan = buildAutoPlan(testQuestions, Number(preset.targetPercent ?? 100), preset.forcedCorrectNumbers);
        const totalMs = Math.max(5, Number(preset.durationSeconds || 30)) * 1000;
        const stepMs = Math.max(250, Math.floor(totalMs / Math.max(1, testQuestions.length)));
        let step = 0;
        autoTimer = setInterval(() => {
          if (!activeAttempt || screen !== 'test') { stopAutoRunner(); return; }
          if (step < testQuestions.length) {
            const q = testQuestions[step];
            const k = String(q.number);
            activeAttempt.answers[k] = plan.answers[k] || '';
            if (plan.reasons[k]) activeAttempt.reasons[k] = plan.reasons[k];
            testIndex = step;
            setJson(SK.ACTIVE, activeAttempt);
            renderTest();
            step++;
          } else {
            stopAutoRunner();
            finishTest(true);
          }
        }, stepMs);
      }
    }
  }

  // ==================== TEST SCREEN ====================
  const TYPE_LABELS = {
    sequence: 'ПОСЛЕДОВАТЕЛЬНОСТЬ',
    matching: 'СООТВЕТСТВИЕ',
    open_text: 'РАЗВЁРНУТЫЙ ОТВЕТ',
    choice_with_reason: 'ВЫБОР + ОБОСНОВАНИЕ',
    single_choice: 'ОДИН ВАРИАНТ',
    multi_choice: 'НЕСКОЛЬКО ВАРИАНТОВ',
  };

  function getOptionOrder(q) {
    const idxs = (q.options || []).map((_, i) => i);
    return shouldShufOpt(activeAttempt.userName)
      ? seededShuffle(idxs, activeAttempt.startedAt + q.number * 97)
      : idxs;
  }

  function renderTest() {
    if (!activeAttempt || !testQuestions.length) { screen = 'home'; render(); return; }
    const q = testQuestions[testIndex];
    const qKey = String(q.number);
    const sameQ = lastRenderedQKey === qKey;
    const prevScrollEl = $app.querySelector('.scroll-body');
    const prevScrollTop = sameQ && prevScrollEl ? prevScrollEl.scrollTop : 0;
    const prevChipsEl = document.getElementById('chips-wrap');
    const prevChipsLeft = prevChipsEl ? prevChipsEl.scrollLeft : 0;
    lastRenderedQKey = qKey;
    const answeredCount = testQuestions.filter(x => String(activeAttempt.answers[String(x.number)] || '').trim()).length;
    const pctDone = Math.round((answeredCount * 100) / testQuestions.length);

    const chips = testQuestions.map((x, i) => {
      const done = String(activeAttempt.answers[String(x.number)] || '').trim().length > 0;
      return `<div class="chip ${i === testIndex ? 'current' : done ? 'answered' : ''}" data-qidx="${i}">${x.number}</div>`;
    }).join('');

    let bodyHtml = '';
    const saved = String(activeAttempt.answers[qKey] || '');
    const shuf = shouldShufOpt(activeAttempt.userName);

    if (q.type === 'sequence') {
      const ord = getOptionOrder(q);
      bodyHtml = `<div class="answer-frame"><div class="tiny">Ваш ответ (последовательность цифр):</div><div class="af-val">${esc(saved || 'Не выбрано')}</div></div>` +
        ord.map(i => {
          const d = String(i + 1);
          const sel = saved.includes(d);
          const txt = shuf ? q.options[i].replace(/^\d+\)\s*/, '• ') : q.options[i];
          return `<div class="card ${sel ? 'selected' : 'alt'}" data-seq="${d}" style="cursor:pointer;padding:12px;">
            <div style="font-size:14px">${esc(txt)}</div>
          </div>`;
        }).join('') +
        `<button class="btn btn-outline mt-8" data-act="clear-ans">Очистить ответ</button>`;
    } else if (q.type === 'single_choice' || q.type === 'choice_with_reason') {
      const ord = getOptionOrder(q);
      bodyHtml = `<div class="answer-frame"><div class="tiny">Выбранный вариант:</div><div class="af-val">${saved ? 'Вариант ' + esc(saved) : 'Не выбран'}</div></div>` +
        ord.map(i => {
          const d = String(i + 1);
          const sel = saved === d;
          const txt = shuf ? q.options[i].replace(/^\d+\)\s*/, '• ') : q.options[i];
          return `<div class="card ${sel ? 'selected' : 'alt'}" data-single="${d}" style="cursor:pointer;padding:12px;">
            <div style="font-size:14px">${esc(txt)}</div>
          </div>`;
        }).join('');
      if (q.type === 'choice_with_reason') {
        const rv = activeAttempt.reasons[qKey] || '';
        bodyHtml += `<div class="muted mt-12 mb-8">Обоснование выбора:</div>
          <textarea id="inp-reason" placeholder="Запишите краткие аргументы...">${esc(rv)}</textarea>`;
      }
    } else if (q.type === 'multi_choice') {
      const ord = getOptionOrder(q);
      bodyHtml = `<div class="answer-frame"><div class="tiny">Выбрано:</div><div class="af-val">${saved ? saved.split('').join(', ') : 'Не выбрано'}</div></div>` +
        ord.map(i => {
          const d = String(i + 1);
          const sel = saved.includes(d);
          const txt = shuf ? q.options[i].replace(/^\d+\)\s*/, '• ') : q.options[i];
          return `<div class="card ${sel ? 'selected' : 'alt'}" data-multi="${d}" style="cursor:pointer;padding:12px;">
            <div style="font-size:14px">${esc(txt)}</div>
          </div>`;
        }).join('');
    } else if (q.type === 'matching') {
      const leftKeys = q.leftKeys || ['А', 'Б', 'В'];
      const map = {};
      const mRe = /([А-ЯA-Z])\s*(\d)/gi;
      let m;
      while ((m = mRe.exec(saved)) !== null) map[m[1].toUpperCase()] = m[2];
      const rightItems = (q.rightItems || []).map(x => `<div class="muted" style="margin-bottom:4px;color:var(--text)">${esc(x)}</div>`).join('');
      const leftRows = (q.leftItems || []).map((txt, idx) => {
        const lk = leftKeys[idx] || String(idx + 1);
        const cur = map[lk] || '';
        const btns = (q.rightItems || []).map((_, ri) => {
          const digit = String(ri + 1);
          return `<button class="digit-btn ${cur === digit ? 'sel' : ''}" data-match-k="${lk}" data-match-v="${digit}">${digit}</button>`;
        }).join('');
        return `<div class="card alt" style="padding:10px">
          <div style="font-size:14px;font-weight:700">${esc(txt)}</div>
          <div class="digit-row">${btns}</div>
        </div>`;
      }).join('');
      bodyHtml = `<div class="answer-frame"><div class="tiny">Ваш ответ:</div><div class="af-val">${esc(saved || 'Не заполнено')}</div></div>
        <div class="card" style="padding:10px"><div class="tiny mb-8">Варианты справа:</div>${rightItems}</div>
        ${leftRows}`;
    } else {
      bodyHtml = `<div class="muted mb-8">Введите развёрнутый ответ:</div>
        <textarea id="inp-open" placeholder="Ваш ответ...">${esc(saved)}</textarea>`;
    }

    $app.innerHTML = `<div class="header">
        <button class="btn-back" data-act="exit-test"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/></svg></button>
        <div class="header-titles">
          <div class="header-title">${esc(activeAttempt.variantTitle)} — ${esc(activeAttempt.userName)}</div>
          <div class="header-sub"><span id="tv-timer" style="color:var(--accent-bright);font-weight:700">${fmtDur(activeAttempt.durationSeconds)}</span> • Отвечено: ${answeredCount}/${testQuestions.length}</div>
        </div>
      </div>
      <div class="prog-track"><div class="prog-fill" style="width:${pctDone}%"></div></div>
      <div class="chips-wrap" id="chips-wrap">${chips}</div>
      <div class="scroll-body">
        <div class="label-caps">ЗАДАНИЕ ${q.number} • ${TYPE_LABELS[q.type] || ''}</div>
        <div style="font-size:15px;line-height:1.45;margin-bottom:10px;white-space:pre-line">${esc(q.prompt)}</div>
        ${bodyHtml}
      </div>
      <div class="bottom-nav">
        <button class="btn btn-outline" data-act="prev-q" ${testIndex === 0 ? 'disabled' : ''}>← Назад</button>
        <button class="btn btn-amber" data-act="${testIndex === testQuestions.length - 1 ? 'finish-test' : 'next-q'}">
          ${testIndex === testQuestions.length - 1 ? 'Завершить ✓' : 'Далее →'}
        </button>
      </div>`;

    const newScrollEl = $app.querySelector('.scroll-body');
    if (sameQ && newScrollEl) newScrollEl.scrollTop = prevScrollTop;
    const newChipsEl = document.getElementById('chips-wrap');
    if (sameQ && newChipsEl) {
      newChipsEl.scrollLeft = prevChipsLeft;
    } else {
      const curChip = $app.querySelector('.chip.current');
      if (curChip && curChip.scrollIntoView) curChip.scrollIntoView({ inline: 'center', behavior: 'smooth' });
    }

    timerHandle = setInterval(() => {
      activeAttempt.durationSeconds++;
      const tv = document.getElementById('tv-timer');
      if (tv) tv.textContent = fmtDur(activeAttempt.durationSeconds);
      if (activeAttempt.durationSeconds % 5 === 0) setJson(SK.ACTIVE, activeAttempt);
    }, 1000);
  }

  function finishTest(force = false) {
    if (!force) {
      const missed = testQuestions.filter(q => !String(activeAttempt.answers[String(q.number)] || '').trim()).map(q => q.number);
      if (missed.length) {
        openModal('Есть пропущенные вопросы', `
          <div class="muted">Не заполнены №: ${missed.join(', ')}. Завершить всё равно?</div>
          <div class="row mt-12">
            <button class="btn btn-outline" data-act="close-modal">Вернуться</button>
            <button class="btn btn-amber" data-act="force-finish">Завершить</button>
          </div>`);
        return;
      }
    }
    closeModal();
    stopAutoRunner();
    clearInterval(timerHandle);
    const now = Date.now();
    const graded = gradeAttempt({
      answers: activeAttempt.answers,
      reasons: activeAttempt.reasons
    }, { questions: testQuestions });
    const record = {
      ...activeAttempt,
      finishedAt: now,
      completedAt: now,
      status: 'COMPLETED',
      deviceId: getDeviceId(),
      isAutoSolved: false,
      score: graded.score,
      maxScore: graded.maxScore,
      percent: graded.percent,
      details: graded.details,
    };
    if (!activeAttempt.retryNumbers) {
      const all = getJson(SK.ATTEMPTS, []);
      all.unshift(record);
      setJson(SK.ATTEMPTS, all);
      ghUploadAttempt(record);
    }
    const wasRetry = !!record.retryNumbers;
    localStorage.removeItem(SK.ACTIVE);
    activeAttempt = null;
    lastRenderedQKey = null;
    screen = 'results';
    expandedAttemptIds.clear();
    if (!wasRetry) expandedAttemptIds.add(record.remoteKey);
    render();
    if (wasRetry) {
      const rows = (record.details || []).map(d => `
        <div class="card ${d.correct ? 'correct' : 'wrong'}" style="padding:8px;margin-top:6px;margin-bottom:0">
          <div style="font-size:13px;font-weight:700">№${d.number} — ${d.correct ? 'Исправлено ✓' : 'Всё ещё ошибка'}</div>
          <div class="tiny" style="color:var(--text)">Ответ: ${esc(d.userAnswer || '—')}</div>
          ${!d.correct ? `<div class="tiny" style="color:var(--accent-bright)">Ключ: ${esc(d.correctAnswer)}</div>` : ''}
        </div>`).join('');
      openModal(`Работа над ошибками: ${record.percent}% (${record.score}/${record.maxScore})`, `
        ${rows}
        <button class="btn btn-amber mt-12" data-act="close-modal">Готово</button>`);
    } else {
      toast(`Тест завершён: ${record.percent}% (${record.score}/${record.maxScore})`);
    }
  }

  // ==================== RESULTS (Мои итоги) ====================
  function renderResults() {
    const user = normKey(get(SK.USER, ''));
    let list = getJson(SK.ATTEMPTS, []);
    if (user) list = list.filter(a => normKey(a.userName) === user);
    if (myFilterVar > 0) list = list.filter(a => a.variantId === myFilterVar);
    const best = list.reduce((m, r) => Math.max(m, r.percent || 0), 0);
    const avg = list.length ? Math.round(list.reduce((s, r) => s + (r.percent || 0), 0) / list.length) : 0;

    const cards = list.length ? list.map(r => {
      const exp = expandedAttemptIds.has(r.remoteKey);
      const wrongCount = (r.details || []).filter(d => !d.correct).length;
      const detailsHtml = exp ? (r.details || []).map(d => `
        <div class="card ${d.correct ? 'correct' : 'wrong'}" style="padding:10px;margin-top:6px;margin-bottom:0">
          <div style="font-size:13px;font-weight:700">№${d.number} — ${d.correct ? 'Верно' : 'Ошибка'}</div>
          <div class="muted" style="color:var(--text);margin-top:3px">Ответ: ${esc(d.userAnswer || '—')}</div>
          ${!d.correct ? `<div class="muted" style="color:var(--accent-bright);margin-top:2px">Ключ: ${esc(d.correctAnswer)}</div>` : ''}
        </div>`).join('') : '';
      return `<div class="card">
        <div style="font-size:15px;font-weight:700">Вариант ${r.variantId} — ${r.percent}% (${r.score}/${r.maxScore})</div>
        <div class="muted mt-8">Время: ${fmtDur(r.durationSeconds)} • ${fmtDate(r.finishedAt || r.completedAt)}</div>
        <div class="row mt-8">
          <button class="btn btn-outline btn-sm" data-exp="${r.remoteKey}">${exp ? 'Скрыть ▲' : 'Разбор ▼'}</button>
          ${wrongCount > 0 ? `<button class="btn btn-outline danger btn-sm" data-retry-err="${r.remoteKey}">Ошибки (${wrongCount})</button>` : ''}
        </div>
        ${detailsHtml}
      </div>`;
    }).join('') : '<div class="card muted">Попыток пока нет.</div>';

    $app.innerHTML = `${headerHtml('Мои результаты', get(SK.USER, 'Не указано ФИО'), true)}
      <div class="scroll-body">
        <div class="card accent-border">
          <div style="font-size:15px;font-weight:700">Попыток: ${list.length} | Лучший: ${best}% | Средний: ${avg}%</div>
        </div>
        <select id="my-var-filter" class="mb-8">
          <option value="0" ${myFilterVar === 0 ? 'selected' : ''}>Все варианты</option>
          <option value="1" ${myFilterVar === 1 ? 'selected' : ''}>Вариант 1</option>
          <option value="2" ${myFilterVar === 2 ? 'selected' : ''}>Вариант 2</option>
          <option value="3" ${myFilterVar === 3 ? 'selected' : ''}>Вариант 3</option>
        </select>
        ${cards}
      </div>
      ${tabsHtml('results')}`;
  }

  function openEditAttemptModal(rk, returnToDossier = false) {
    if (!isMaster()) return;
    const all = getJson(SK.ATTEMPTS, []);
    const r = all.find(x => x.remoteKey === rk);
    if (!r) return;
    const dVal = fmtDate(r.finishedAt || r.completedAt || r.startedAt);
    openModal('Изменить попытку (Zarnexis)', `
      <div class="muted mb-8">ФИО участника:</div>
      <input id="ea-fio" type="text" value="${esc(r.userName)}">
      <div class="muted mt-12 mb-8">Вариант:</div>
      <select id="ea-var">
        <option value="1" ${r.variantId === 1 ? 'selected' : ''}>Вариант 1</option>
        <option value="2" ${r.variantId === 2 ? 'selected' : ''}>Вариант 2</option>
        <option value="3" ${r.variantId === 3 ? 'selected' : ''}>Вариант 3</option>
      </select>
      <div class="row mt-12">
        <div>
          <div class="muted mb-8">Процент (0–100):</div>
          <input id="ea-pct" type="number" min="0" max="100" value="${r.percent}">
        </div>
        <div>
          <div class="muted mb-8">Баллы (из ${r.maxScore}):</div>
          <input id="ea-sc" type="number" min="0" max="${r.maxScore}" value="${r.score}">
        </div>
      </div>
      <div class="muted mt-12 mb-8">Время решения (сек):</div>
      <input id="ea-dur" type="number" min="0" value="${r.durationSeconds}">
      <div class="muted mt-12 mb-8">Дата и время (дд.мм.гггг чч:мм):</div>
      <input id="ea-date" type="text" value="${esc(dVal)}">
      <div class="row mt-12">
        <button class="btn btn-outline" data-act="close-modal">Отмена</button>
        <button class="btn btn-amber" data-act="save-edit-attempt" data-rk="${esc(rk)}" data-ret="${returnToDossier ? '1' : '0'}">Сохранить</button>
      </div>`);
  }

  function openRenameUserModal(oldName) {
    if (!isMaster()) return;
    openModal(`Переименовать: ${oldName}`, `
      <div class="muted mb-8">Новое ФИО (изменится во всех попытках):</div>
      <input id="ru-name" type="text" value="${esc(oldName)}">
      <div class="row mt-12">
        <button class="btn btn-outline" data-act="close-modal">Отмена</button>
        <button class="btn btn-amber" data-act="apply-rename-user" data-old="${esc(oldName)}">Сохранить</button>
      </div>`);
  }

  function openUserDossier(userName) {
    const all = getJson(SK.ATTEMPTS, []);
    const list = all.filter(a => normKey(a.userName) === normKey(userName))
      .sort((a, b) => (b.finishedAt || b.completedAt || 0) - (a.finishedAt || a.completedAt || 0));
    if (!list.length) { toast('Нет попыток для: ' + userName); return; }
    const total = list.length;
    const best = list.reduce((m, r) => Math.max(m, r.percent || 0), 0);
    const worst = list.reduce((m, r) => Math.min(m, r.percent || 0), 100);
    const avg = Math.round(list.reduce((s, r) => s + (r.percent || 0), 0) / total);
    const totalSec = list.reduce((s, r) => s + (r.durationSeconds || 0), 0);
    const avgSec = Math.round(totalSec / total);
    const chrono = list.slice().reverse();
    const delta = total >= 2 ? ((chrono[total - 1].percent || 0) - (chrono[0].percent || 0)) : 0;
    const deltaStr = total < 2 ? '1 попытка' : (delta > 0 ? `+${delta}% (рост)` : (delta < 0 ? `${delta}% (спад)` : '0% (стабильно)'));

    const byVar = { 1: [], 2: [], 3: [] };
    const missMap = {};
    for (const r of list) {
      if (byVar[r.variantId]) byVar[r.variantId].push(r);
      for (const d of (r.details || [])) {
        if (!missMap[d.number]) missMap[d.number] = { tot: 0, err: 0 };
        missMap[d.number].tot++;
        if (!d.correct) missMap[d.number].err++;
      }
    }
    const varsDone = [1, 2, 3].filter(v => byVar[v].length > 0).length;
    const varRows = [1, 2, 3].map(v => {
      const vl = byVar[v];
      if (!vl.length) return `<div class="muted">Вариант ${v}: не решал</div>`;
      const vb = vl.reduce((m, r) => Math.max(m, r.percent || 0), 0);
      const va = Math.round(vl.reduce((s, r) => s + (r.percent || 0), 0) / vl.length);
      const vt = vl.reduce((m, r) => Math.min(m, r.durationSeconds || 0), Infinity);
      return `<div style="font-size:13px;margin-top:3px"><b>Вариант ${v}:</b> ${vl.length} поп. • Лучший ${vb}% • Средн. ${va}% • Мин. ${fmtDur(vt)}</div>`;
    }).join('');

    const weak = Object.entries(missMap)
      .filter(([, v]) => v.err > 0)
      .map(([n, v]) => ({ n: Number(n), pct: Math.round(v.err * 100 / v.tot), err: v.err, tot: v.tot }))
      .sort((a, b) => b.pct - a.pct || a.n - b.n).slice(0, 5);
    const weakHtml = weak.length ? `
      <div class="label-caps mt-12">Частые ошибки (слабые места)</div>
      ${weak.map(w => `<div class="muted">• №${w.n} — ${w.pct}% ошибок (${w.err}/${w.tot})</div>`).join('')}` : '';

    const histHtml = list.map(r => `
      <div class="card alt" style="padding:10px;margin-top:6px;margin-bottom:0">
        <div style="font-size:13px;font-weight:700">${fmtDate(r.finishedAt || r.completedAt)} • Вариант ${r.variantId}</div>
        <div class="muted" style="color:var(--text);margin-top:2px">Результат: ${r.percent}% (${r.score}/${r.maxScore}) • Время: ${fmtDur(r.durationSeconds)}</div>
      </div>`).join('');

    const userDevs = Array.from(new Set(list.map(getAttDevId).filter(Boolean)));
    const otherNames = userDevs.length ? Array.from(new Set(
      all.filter(a => userDevs.includes(getAttDevId(a)) && normKey(a.userName) !== normKey(userName)).map(a => a.userName)
    )) : [];
    const devWarnHtml = otherNames.length ? `<div class="card warn-card" style="padding:8px 10px;margin-bottom:10px;font-size:12px;font-weight:700;color:var(--warn)">⚠ С этого же устройства решали как: ${esc(otherNames.join(', '))}</div>` : '';
    const devLineStr = userDevs.length ? `<br>Устройство: <b>${esc(userDevs.join(', '))}</b>` : '';
    const varCards = [1, 2, 3].map(v => {
      const vl = byVar[v];
      const has = vl.length > 0;
      const vb = has ? vl.reduce((m, r) => Math.max(m, r.percent || 0), 0) : 0;
      return `<div class="card alt" style="padding:8px;margin:0;text-align:center;border-color:${has ? 'var(--accent)' : 'var(--border)'}">
        <div style="font-size:11px;font-weight:700;color:${has ? 'var(--accent-bright)' : 'var(--text-muted)'}">В${v}</div>
        <div style="font-size:16px;font-weight:800;color:${has ? 'var(--text)' : 'var(--text-muted)'}">${has ? vb + '%' : '—'}</div>
        <div class="tiny">${has ? vl.length + ' поп.' : 'не решал'}</div>
      </div>`;
    }).join('');
    const weakBadges = weak.length ? `
      <div class="label-caps mt-12">Слабые места</div>
      <div style="display:flex;flex-wrap:wrap;gap:6px">${weak.map(w => `<span style="background:var(--danger-bg);border:1px solid var(--danger);border-radius:8px;padding:4px 8px;font-size:11px;font-weight:700">№${w.n} (${w.pct}%)</span>`).join('')}</div>` : '';
    const histRows = list.map(r => {
      const good = (r.percent || 0) >= 70;
      return `<div class="card alt" style="padding:10px;margin-top:6px;margin-bottom:0;display:flex;align-items:center;gap:10px">
        <div style="flex:1;min-width:0">
          <div style="font-size:13px;font-weight:700">Вариант ${r.variantId}</div>
          <div class="tiny" style="margin-top:2px">${fmtDate(r.finishedAt || r.completedAt)} • ${r.score}/${r.maxScore} • ${fmtDur(r.durationSeconds)}</div>
        </div>
        <div style="background:${good ? 'var(--ok-bg)' : 'var(--accent-dark)'};border:1px solid ${good ? 'var(--ok)' : 'var(--accent)'};color:${good ? 'var(--ok)' : 'var(--accent-bright)'};border-radius:8px;padding:4px 10px;font-weight:800;font-size:14px">${r.percent}%</div>
        ${isMaster() ? `<button class="btn btn-outline accent btn-sm" style="padding:4px 8px" data-act="edit-attempt" data-rk="${esc(r.remoteKey)}" data-ret="1">✏</button><button class="btn btn-outline danger btn-sm" style="padding:4px 8px" data-act="del-attempt" data-rk="${esc(r.remoteKey)}" data-uname="${esc(userName)}">✕</button>` : ''}
      </div>`;
    }).join('');
    openModal(`Досье: ${userName}`, `
      <div class="row" style="gap:6px">
        <div class="card alt" style="padding:10px 6px;margin:0;text-align:center"><div style="font-size:18px;font-weight:800">${total}</div><div class="tiny">ПОПЫТОК</div></div>
        <div class="card alt" style="padding:10px 6px;margin:0;text-align:center"><div style="font-size:18px;font-weight:800;color:var(--accent-bright)">${best}%</div><div class="tiny">ЛУЧШИЙ</div></div>
        <div class="card alt" style="padding:10px 6px;margin:0;text-align:center"><div style="font-size:18px;font-weight:800">${avg}%</div><div class="tiny">СРЕДНИЙ</div></div>
      </div>
      <div class="tiny" style="text-align:center;margin:8px 0 10px">Время: ${fmtDur(totalSec)} (ср. ${fmtDur(avgSec)}) • Динамика: ${deltaStr} • Мин: ${worst}%${devLineStr}</div>
      ${devWarnHtml}
      <div class="label-caps">По вариантам</div>
      <div class="row" style="gap:6px">${varCards}</div>
      ${weakBadges}
      <div class="label-caps mt-12">История попыток</div>
      ${histRows}
      ${isMaster() ? `<div class="row mt-12">
        <button class="btn btn-outline accent" data-act="open-rename-user" data-uname="${esc(userName)}">✏ Переименовать</button>
        <button class="btn btn-outline danger" data-act="confirm-del-user" data-uname="${esc(userName)}">🗑 Удалить чел.</button>
      </div>` : ''}
      <div class="row mt-8">
        <button class="btn btn-outline accent" data-act="filter-dossier-user" data-uname="${esc(userName)}">Фильтр</button>
        <button class="btn btn-amber" data-act="close-modal">Закрыть</button>
      </div>`);
  }

  let dateModalKey = '';
  let dateModalChecked = new Set();

  function openDatesPicker() {
    const all = getJson(SK.ATTEMPTS, []);
    if (!all.length) { toast('Пока нет попыток'); return; }
    const byDate = new Map();
    for (const r of all) {
      const dk = fmtDay(r.finishedAt || r.completedAt || r.startedAt);
      if (!byDate.has(dk)) byDate.set(dk, []);
      byDate.get(dk).push(r);
    }
    const rows = Array.from(byDate.entries()).map(([dk, dl]) => {
      const uCnt = new Set(dl.map(r => r.userName)).size;
      const avg = Math.round(dl.reduce((s, r) => s + (r.percent || 0), 0) / dl.length);
      const good = avg >= 70;
      return `<div class="card alt" data-act="open-date-day" data-dk="${esc(dk)}" style="cursor:pointer;padding:10px;margin-bottom:8px;display:flex;align-items:center;gap:10px;border-color:${dk === filterDate ? 'var(--accent)' : 'var(--border)'}">
        <div style="flex:1;min-width:0">
          <div style="font-size:15px;font-weight:700">📅 ${esc(dk)}</div>
          <div class="tiny" style="margin-top:2px">Людей: ${uCnt} • Попыток: ${dl.length}</div>
        </div>
        <div style="background:${good ? 'var(--ok-bg)' : 'var(--accent-dark)'};border:1px solid ${good ? 'var(--ok)' : 'var(--accent)'};color:${good ? 'var(--ok)' : 'var(--accent-bright)'};border-radius:8px;padding:4px 10px;font-weight:800;font-size:14px">${avg}%</div>
      </div>`;
    }).join('');
    openModal('Статистика по датам', `${rows}<button class="btn btn-outline mt-8" data-act="close-modal">Закрыть</button>`);
  }

  function openDateBreakdown(dk, preserveChecked = false) {
    const all = getJson(SK.ATTEMPTS, []);
    const dl = all.filter(r => fmtDay(r.finishedAt || r.completedAt || r.startedAt) === dk);
    if (!dl.length) { toast('Нет попыток за ' + dk); return; }
    const byUser = new Map();
    for (const r of dl) {
      if (!byUser.has(r.userName)) byUser.set(r.userName, []);
      byUser.get(r.userName).push(r);
    }
    const users = Array.from(byUser.keys());
    dateModalKey = dk;
    if (!preserveChecked) dateModalChecked = new Set(users);

    const sub = dl.filter(r => dateModalChecked.has(r.userName));
    const uCnt = dateModalChecked.size;
    const aCnt = sub.length;
    const bestP = sub.reduce((m, r) => Math.max(m, r.percent || 0), 0);
    const avgP = aCnt ? Math.round(sub.reduce((s, r) => s + (r.percent || 0), 0) / aCnt) : 0;
    const vCnt = { 1: 0, 2: 0, 3: 0 };
    sub.forEach(r => { if (vCnt[r.variantId] !== undefined) vCnt[r.variantId]++; });
    const scopeLbl = uCnt === users.length ? `ОБЩАЯ МАССА (ВСЕ ${uCnt} ЧЕЛ.)` : `ВЫБРАННАЯ ГРУППА (${uCnt} ИЗ ${users.length} ЧЕЛ.)`;

    const uRows = users.map(u => {
      const ul = byUser.get(u);
      const uAvg = Math.round(ul.reduce((s, r) => s + (r.percent || 0), 0) / ul.length);
      const vStr = ul.map(r => `В${r.variantId} ${r.percent}% (${fmtTime(r.finishedAt || r.completedAt || r.startedAt)})`).join(', ');
      const ch = dateModalChecked.has(u);
      return `<div class="card alt" style="padding:8px 10px;margin-bottom:6px;display:flex;align-items:center;gap:8px">
        <input type="checkbox" data-date-cb="${esc(u)}" ${ch ? 'checked' : ''} style="width:18px;height:18px;accent-color:var(--accent-bright);flex-shrink:0">
        <div style="flex:1;min-width:0">
          <div style="font-size:13px;font-weight:700">${esc(u)} <span class="tiny">(${ul.length} поп. • ср. ${uAvg}%)</span></div>
          <div class="tiny">${esc(vStr)}</div>
        </div>
        <button class="btn btn-outline accent btn-sm" data-act="pick-dossier" data-uname="${esc(u)}">Досье</button>
      </div>`;
    }).join('');

    openModal(`📅 ${dk}`, `
      <div class="label-caps">${scopeLbl}</div>
      <div class="row" style="gap:6px">
        <div class="card alt" style="padding:10px 6px;margin:0;text-align:center"><div style="font-size:18px;font-weight:800">${uCnt}</div><div class="tiny">ЛЮДЕЙ</div></div>
        <div class="card alt" style="padding:10px 6px;margin:0;text-align:center"><div style="font-size:18px;font-weight:800">${aCnt}</div><div class="tiny">ПОПЫТОК</div></div>
        <div class="card alt" style="padding:10px 6px;margin:0;text-align:center"><div style="font-size:18px;font-weight:800;color:var(--accent-bright)">${avgP}%</div><div class="tiny">СРЕДНИЙ</div></div>
      </div>
      <div class="tiny" style="text-align:center;margin:6px 0 10px">Лучший: ${bestP}% • В1: ${vCnt[1]} • В2: ${vCnt[2]} • В3: ${vCnt[3]}</div>
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px">
        <div class="label-caps" style="margin:0">Кто решал (${users.length})</div>
        <div style="display:flex;gap:10px">
          <span data-act="date-sel-all" style="font-size:12px;font-weight:700;color:var(--accent-bright);cursor:pointer">Все</span>
          <span data-act="date-sel-none" style="font-size:12px;color:var(--text-sec);cursor:pointer">Снять</span>
        </div>
      </div>
      ${uRows}
      <div class="row mt-12">
        <button class="btn btn-outline accent" data-act="apply-date-filter" data-dk="${esc(dk)}">Показать в списке</button>
        <button class="btn btn-amber" data-act="close-modal">Закрыть</button>
      </div>`);
  }

  function openPickUserDossier() {
    const all = getJson(SK.ATTEMPTS, []);
    const users = Array.from(new Set(all.map(a => a.userName).filter(Boolean))).sort();
    if (!users.length) { toast('Пока нет участников'); return; }
    openModal('Выберите участника для досье', `
      ${users.map(u => `<button class="btn btn-outline mt-8" data-act="pick-dossier" data-uname="${esc(u)}">${esc(u)}</button>`).join('')}
      <button class="btn btn-amber mt-12" data-act="close-modal">Отмена</button>`);
  }

  // ==================== ADMIN STATS (NO GitHub token/repo here) ====================
  function renderAdmin() {
    const all = getJson(SK.ATTEMPTS, []);
    const users = Array.from(new Set(all.map(a => a.userName).filter(Boolean))).sort();
    let list = all.slice();
    if (filterVar > 0) list = list.filter(a => a.variantId === filterVar);
    if (filterUser) list = list.filter(a => a.userName === filterUser);
    if (filterDate) list = list.filter(a => fmtDay(a.finishedAt || a.completedAt || a.startedAt) === filterDate);
    if (adminSearch.trim()) {
      const q = normKey(adminSearch);
      list = list.filter(a => normKey(a.userName).includes(q));
    }
    const avg = list.length ? Math.round(list.reduce((s, r) => s + (r.percent || 0), 0) / list.length) : 0;
    const uniqUsers = new Set(list.map(r => r.userName)).size;
    const devMap = {};
    for (const r of all) {
      const did = getAttDevId(r);
      if (did) { if (!devMap[did]) devMap[did] = new Set(); devMap[did].add(r.userName); }
    }
    const sharedDevs = Object.values(devMap).filter(s => s.size > 1).length;

    const missMap = {};
    for (const r of list) {
      for (const d of (r.details || [])) {
        if (!missMap[d.number]) missMap[d.number] = { tot: 0, err: 0 };
        missMap[d.number].tot++;
        if (!d.correct) missMap[d.number].err++;
      }
    }
    const topErr = Object.entries(missMap)
      .filter(([, v]) => v.err > 0)
      .map(([n, v]) => ({ n, pct: Math.round(v.err * 100 / v.tot) }))
      .sort((a, b) => b.pct - a.pct).slice(0, 3)
      .map(x => `№${x.n} (${x.pct}% ош.)`).join(', ');

    const cards = list.map(r => {
      const exp = expandedAttemptIds.has(r.remoteKey);
      const det = exp ? (r.details || []).map(d => `
        <div class="card ${d.correct ? 'correct' : 'wrong'}" style="padding:8px;margin-top:6px;margin-bottom:0">
          <div style="font-size:12px;font-weight:700">№${d.number} — ${d.correct ? 'Верно' : 'Ошибка'}</div>
          <div class="tiny" style="color:var(--text)">Ответ: ${esc(d.userAnswer || '—')}</div>
        </div>`).join('') : '';
      return `<div class="card">
        <div style="font-size:15px;font-weight:700">${esc(r.userName)} — Вариант ${r.variantId} (${r.percent}%)</div>
        <div class="muted mt-8">Баллы: ${r.score}/${r.maxScore} • Время: ${fmtDur(r.durationSeconds)} • ${fmtDate(r.finishedAt || r.completedAt)}${getAttDevId(r) ? ' • ID: ' + esc(getAttDevId(r)) : ''}</div>
        <div class="row mt-8">
          <button class="btn btn-outline" data-exp="${r.remoteKey}">${exp ? 'Скрыть ▲' : 'Ответы ▼'}</button>
          <button class="btn btn-outline accent" data-dossier="${esc(r.userName)}">📊 Досье</button>
          ${isMaster() ? `<button class="btn btn-outline accent auto" data-act="edit-attempt-card" data-rk="${esc(r.remoteKey)}">✏</button><button class="btn btn-outline danger auto" data-act="del-attempt-card" data-rk="${esc(r.remoteKey)}">✕</button>` : ''}
        </div>
        ${det}
      </div>`;
    }).join('');

    $app.innerHTML = `<div class="header">
        <button class="btn-back" data-act="back"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/></svg></button>
        <div class="header-titles">
          <div class="header-title">Статистика</div>
          <div class="header-sub">Результаты с устройств</div>
        </div>
        <button class="btn btn-outline danger btn-sm" data-act="close-admin">✕ Закрыть</button>
      </div>
      <div class="scroll-body">
        <div class="card accent-border">
          <div style="font-weight:700">Решило человек: ${uniqUsers} | Попыток: ${list.length}<br>Средний результат: ${avg}%</div>
          ${sharedDevs ? `<div class="muted mt-8" style="color:var(--warn);font-weight:700">⚠ Разные ФИО с одного устройства: ${sharedDevs}</div>` : ''}
          ${topErr ? `<div class="muted mt-8">Частые ошибки: ${topErr}</div>` : ''}
        </div>
        <input id="adm-search" type="text" placeholder="Поиск по ФИО..." value="${esc(adminSearch)}" class="mb-8">
        <div class="row mb-8">
          <select id="adm-var">
            <option value="0" ${filterVar === 0 ? 'selected' : ''}>Все варианты</option>
            <option value="1" ${filterVar === 1 ? 'selected' : ''}>Вариант 1</option>
            <option value="2" ${filterVar === 2 ? 'selected' : ''}>Вариант 2</option>
            <option value="3" ${filterVar === 3 ? 'selected' : ''}>Вариант 3</option>
          </select>
          <select id="adm-user">
            <option value="" ${!filterUser ? 'selected' : ''}>Все участники</option>
            ${users.map(u => `<option value="${esc(u)}" ${filterUser === u ? 'selected' : ''}>${esc(u)}</option>`).join('')}
          </select>
        </div>
        <div class="row mb-8">
          <button class="btn btn-amber" data-act="sync-now">↻ Синхр.</button>
          <button class="btn btn-outline accent" data-act="open-dates">📅 По датам</button>
          <button class="btn btn-outline accent" data-act="open-dossier">📊 Досье</button>
        </div>
        ${filterDate ? `<button class="btn btn-outline mb-8" style="border-color:var(--warn);color:var(--warn)" data-act="clear-date-filter">📅 Фильтр по дате: ${esc(filterDate)} ✕ Сбросить</button>` : ''}
        ${cards || '<div class="card muted">Нет результатов по выбранному фильтру.</div>'}
      </div>
      ${tabsHtml('admin')}`;
  }

  // ==================== AUTO-SOLVER MENU ====================
  function renderAuto() {
    const presets = getJson(SK.PRESETS, []);
    const presetsHtml = presets.length ? presets.map(p => `
      <div class="card warn-card">
        <div style="font-size:14px;font-weight:700;color:var(--text)">
          Кому: ${esc(p.targetUser === '*' ? 'Любой / Себе' : p.targetUser)} • ${Number(p.variantId) === 0 ? 'Любой вариант' : ('Вариант ' + p.variantId)}
        </div>
        <div class="muted mt-8" style="color:var(--accent-bright)">
          Процент: ${p.forcedCorrectNumbers ? ('Номера ' + esc(p.forcedCorrectNumbers)) : (p.targetPercent + '%')} • Время: ${fmtDur(p.durationSeconds)} (${p.durationSeconds} сек)
        </div>
        <div class="row mt-12">
          <button class="btn btn-outline accent btn-sm" data-edit-preset="${esc(p.remoteKey)}">Изменить % / время</button>
          <button class="btn btn-outline danger btn-sm" data-del-preset="${esc(p.remoteKey)}">Удалить</button>
        </div>
      </div>`).join('') : '<div class="card muted">Сохранённых пресетов пока нет.</div>';

    $app.innerHTML = `<div class="header">
        <button class="btn-back" data-act="back"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/></svg></button>
        <div class="header-titles">
          <div class="header-title">Авторешение и пресеты</div>
          <div class="header-sub">Проценты, время и автопрохождение</div>
        </div>
        <button class="btn btn-outline danger btn-sm" data-act="close-auto">✕ Закрыть</button>
      </div>
      <div class="scroll-body">
        <div class="card">
          <div class="muted mb-8">ФИО участника (или * для любого)</div>
          <input id="auto-user" type="text" value="${esc(get(SK.USER, ''))}" placeholder="Введите ФИО или *">
          <div class="muted mt-12 mb-8">Вариант</div>
          <select id="auto-var">
            <option value="1">Вариант 1</option>
            <option value="2">Вариант 2</option>
            <option value="3">Вариант 3</option>
            <option value="0">Любой вариант</option>
          </select>
          <div class="row mt-12">
            <div>
              <div class="muted mb-8">Целевой % (0–100)</div>
              <input id="auto-pct" type="number" min="0" max="100" value="100">
            </div>
            <div>
              <div class="muted mb-8">Время (сек)</div>
              <input id="auto-sec" type="number" min="5" value="120">
            </div>
          </div>
          <div class="muted mt-12 mb-8">Точные номера верных (опционально)</div>
          <input id="auto-forced" type="text" placeholder="Напр. 1,2,5,10">
          <button class="btn btn-amber mt-12" data-act="auto-instant">Сгенерировать результат сразу</button>
          <button class="btn btn-outline accent mt-8" data-act="save-preset">Сохранить пресет (% и время)</button>
        </div>
        <div class="section-title">Сохранённые пресеты</div>
        ${presetsHtml}
      </div>
      ${tabsHtml('auto')}`;
  }

  // ==================== MASTER HUB (zarnexis) ====================
  function renderMaster() {
    const all = getJson(SK.ATTEMPTS, []);
    const uniq = new Set(all.map(a => a.userName)).size;
    const avg = all.length ? Math.round(all.reduce((s, r) => s + (r.percent || 0), 0) / all.length) : 0;
    const solvedUsers = Array.from(new Set(all.map(a => a.userName).filter(Boolean))).sort();
    const rules = getUserRules();
    const rulesHtml = rules.length ? rules.map(r => `
      <div class="rule-row">
        <div style="flex:1;min-width:0">
          <div style="font-size:14px;font-weight:700">${esc(r.name)}</div>
          <div class="muted" style="color:${(r.q || r.opt) ? 'var(--accent-bright)' : 'var(--text-sec)'}">
            Вопросы: ${r.q ? 'ВКЛ' : 'ВЫКЛ'} • Варианты: ${r.opt ? 'ВКЛ' : 'ВЫКЛ'}
          </div>
        </div>
        <button class="del-x" data-del-rule="${esc(r.name)}">✕</button>
      </div>`).join('') : '<div class="muted mt-8">Личных правил нет — для всех действует настройка выше.</div>';

    $app.innerHTML = `<div class="header">
        <button class="btn-back" data-act="back"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/></svg></button>
        <div class="header-titles">
          <div class="header-title">ZARNEXIS MASTER</div>
          <div class="header-sub">Статистика, авторешение, перемешивание</div>
        </div>
        <button class="btn btn-outline danger btn-sm" data-act="close-all">✕ Закрыть все</button>
      </div>
      <div class="scroll-body">
        <div class="card accent-border">
          <div style="font-weight:700">Решило человек: ${uniq} | Попыток: ${all.length}<br>Средний балл: ${avg}%</div>
          <button class="btn btn-amber mt-12" data-tab="admin">Кто на сколько решил (Статистика)</button>
          <button class="btn btn-outline accent mt-8" data-tab="auto">Меню авторешателя</button>
        </div>
        <div class="card">
          <div style="font-size:16px;font-weight:700">Перемешивание тестов</div>
          <div class="muted mt-8 mb-8">Личное правило для ФИО имеет приоритет над общим.</div>
          <div class="label-caps">Для всех (по умолчанию)</div>
          <label class="cb-row"><input id="cb-gq" type="checkbox" ${getGlobalShufQ() ? 'checked' : ''}> Перемешивать вопросы местами</label>
          <label class="cb-row"><input id="cb-go" type="checkbox" ${getGlobalShufOpt() ? 'checked' : ''}> Перемешивать варианты ответов</label>
          <div style="height:1px;background:var(--border);margin:10px 0"></div>
          <div class="label-caps">Для конкретного человека</div>
          <select id="rule-pick-user" class="mb-8">
            <option value="">— Выбрать из решавших —</option>
            ${solvedUsers.map(u => `<option value="${esc(u)}">${esc(u)}</option>`).join('')}
          </select>
          <input id="rule-fio" type="text" placeholder="Или введите ФИО вручную (напр. Казаков)">
          <label class="cb-row"><input id="cb-uq" type="checkbox" checked> Перемешивать вопросы для него</label>
          <label class="cb-row"><input id="cb-uo" type="checkbox" checked> Перемешивать варианты для него</label>
          <button class="btn btn-amber mt-8" data-act="save-rule">Сохранить правило</button>
          <div class="mt-8">${rulesHtml}</div>
        </div>
        <button class="btn btn-outline mt-8" data-act="sync-now">↻ Синхронизировать GitHub сейчас</button>
        <button class="btn btn-outline mt-8" data-act="gh-cfg">⚙ Изменить GitHub репозиторий / токен</button>
      </div>
      ${tabsHtml('master')}`;
  }

  // ==================== SETTINGS (NO GitHub token/repo here) ====================
  function renderSettings() {
    const mOpen = get(SK.MASTER_OPEN, '0') === '1';
    const aOpen = get(SK.ADMIN_OPEN, '0') === '1';
    const auOpen = get(SK.AUTO_OPEN, '0') === '1';
    let tabsCard = '';
    if (mOpen || aOpen || auOpen) {
      tabsCard = `<div class="card accent-border">
        <div class="label-caps">Открытые вкладки</div>
        ${mOpen ? `<div class="row mt-8"><button class="btn btn-amber" data-tab="master">Zarnexis Master</button><button class="btn btn-outline danger auto" data-act="close-all">✕</button></div>` : ''}
        ${aOpen ? `<div class="row mt-8"><button class="btn btn-outline accent" data-tab="admin">Статистика</button><button class="btn btn-outline danger auto" data-act="close-admin">✕</button></div>` : ''}
        ${auOpen ? `<div class="row mt-8"><button class="btn btn-outline accent" data-tab="auto">Авторешатель</button><button class="btn btn-outline danger auto" data-act="close-auto">✕</button></div>` : ''}
      </div>`;
    }

    $app.innerHTML = `${headerHtml('Настройки', 'Ключи доступа и офлайн-режим', true)}
      <div class="scroll-body">
        <div class="card">
          <div style="font-size:15px;font-weight:700">Ключ доступа</div>
          <div class="muted mt-8 mb-8">Введите секретный ключ, чтобы открыть скрытую вкладку.</div>
          <input id="inp-key" type="password" placeholder="Введите ключ...">
          <button class="btn btn-amber mt-12" data-act="unlock-key">Активировать ключ</button>
        </div>
        ${tabsCard}
        <div class="card alt">
          <div class="muted">Подсказка для iPhone: в Safari нажмите «Поделиться» → «На экран „Домой“», чтобы приложение открывалось на весь экран и работало без интернета.</div>
        </div>
      </div>
      ${tabsHtml('settings')}`;
  }

  // ==================== EVENTS ====================
  $app.addEventListener('click', async (e) => {
    const t = e.target.closest('[data-tab],[data-act],[data-start],[data-qidx],[data-seq],[data-single],[data-multi],[data-match-k],[data-exp],[data-retry-err],[data-del-rule],[data-edit-preset],[data-del-preset],[data-dossier]');
    if (!t) return;

    if (t.dataset.tab) { stopAutoRunner(); screen = t.dataset.tab; render(); bgSyncForScreen(screen); return; }
    if (t.dataset.start) { startVariant(Number(t.dataset.start)); return; }
    if (t.dataset.qidx !== undefined) { testIndex = Number(t.dataset.qidx); renderTest(); return; }
    if (t.dataset.delRule) { delUserRule(t.dataset.delRule); ghUploadShuffle(); renderMaster(); return; }
    if (t.dataset.delPreset) {
      const rk = t.dataset.delPreset;
      setJson(SK.PRESETS, getJson(SK.PRESETS, []).filter(p => p.remoteKey !== rk));
      ghDeletePreset(rk);
      toast('Пресет удалён');
      renderAuto();
      return;
    }
    if (t.dataset.editPreset) {
      const rk = t.dataset.editPreset;
      const p = getJson(SK.PRESETS, []).find(x => x.remoteKey === rk);
      if (p) {
        openModal('Изменить пресет', `
          <div class="muted mb-8">Участник: ${esc(p.targetUser)} • Вариант ${p.variantId}</div>
          <div class="muted mb-8">Целевой % (0–100):</div>
          <input id="ep-pct" type="number" min="0" max="100" value="${p.targetPercent}">
          <div class="muted mt-12 mb-8">Время решения (сек):</div>
          <input id="ep-sec" type="number" min="5" value="${p.durationSeconds}">
          <div class="row mt-12">
            <button class="btn btn-outline" data-act="close-modal">Отмена</button>
            <button class="btn btn-amber" data-act="apply-edit-preset" data-rk="${esc(rk)}">Сохранить</button>
          </div>`);
      }
      return;
    }
    if (t.dataset.dossier) { openUserDossier(t.dataset.dossier); return; }
    if (t.dataset.exp) {
      const id = t.dataset.exp;
      if (expandedAttemptIds.has(id)) expandedAttemptIds.delete(id); else expandedAttemptIds.add(id);
      render();
      return;
    }
    if (t.dataset.retryErr) {
      const r = getJson(SK.ATTEMPTS, []).find(x => x.remoteKey === t.dataset.retryErr);
      const v = r && TESTS.variants.find(x => x.id === r.variantId);
      if (r && v) {
        const wrongNums = new Set((r.details || []).filter(d => !d.correct).map(d => d.number));
        const qs = v.questions.filter(q => wrongNums.has(q.number));
        if (qs.length) startVariant(v.id, qs, true);
      }
      return;
    }
    if (t.dataset.seq && activeAttempt) {
      const q = testQuestions[testIndex];
      const k = String(q.number);
      const cur = String(activeAttempt.answers[k] || '');
      const d = t.dataset.seq;
      activeAttempt.answers[k] = cur.includes(d) ? cur.replace(d, '') : (cur + d);
      setJson(SK.ACTIVE, activeAttempt);
      renderTest();
      return;
    }
    if (t.dataset.single && activeAttempt) {
      const q = testQuestions[testIndex];
      activeAttempt.answers[String(q.number)] = t.dataset.single;
      setJson(SK.ACTIVE, activeAttempt);
      renderTest();
      return;
    }
    if (t.dataset.multi && activeAttempt) {
      const q = testQuestions[testIndex];
      const k = String(q.number);
      const cur = new Set(String(activeAttempt.answers[k] || '').split('').filter(Boolean));
      const d = t.dataset.multi;
      if (cur.has(d)) cur.delete(d); else cur.add(d);
      activeAttempt.answers[k] = Array.from(cur).sort().join('');
      setJson(SK.ACTIVE, activeAttempt);
      renderTest();
      return;
    }
    if (t.dataset.matchK && activeAttempt) {
      const q = testQuestions[testIndex];
      const k = String(q.number);
      const map = {};
      const mRe = /([А-ЯA-Z])\s*(\d)/gi;
      let m;
      const prev = String(activeAttempt.answers[k] || '');
      while ((m = mRe.exec(prev)) !== null) map[m[1].toUpperCase()] = m[2];
      map[t.dataset.matchK.toUpperCase()] = t.dataset.matchV;
      const order = q.leftKeys || ['А', 'Б', 'В'];
      activeAttempt.answers[k] = order.filter(lk => map[lk]).map(lk => `${lk}${map[lk]}`).join(' ');
      setJson(SK.ACTIVE, activeAttempt);
      renderTest();
      return;
    }

    const act = t.dataset.act;
    if (act === 'back') { stopAutoRunner(); screen = 'home'; render(); bgSyncForScreen('home'); }
    else if (act === 'exit-test') { stopAutoRunner(); setJson(SK.ACTIVE, activeAttempt); screen = 'home'; render(); }
    else if (act === 'discard-active') {
      stopAutoRunner();
      localStorage.removeItem(SK.ACTIVE);
      activeAttempt = null;
      lastRenderedQKey = null;
      toast('Незавершённый тест сброшен');
      renderHome();
    }
    else if (act === 'resume-test') {
      activeAttempt = getJson(SK.ACTIVE, null);
      const v = activeAttempt && TESTS.variants.find(x => x.id === activeAttempt.variantId);
      if (activeAttempt && v && v.questions && v.questions.length) {
        const baseQs = activeAttempt.retryNumbers
          ? v.questions.filter(q => activeAttempt.retryNumbers.includes(q.number))
          : v.questions;
        testQuestions = shouldShufQ(activeAttempt.userName)
          ? seededShuffle(baseQs, activeAttempt.startedAt + 31)
          : baseQs.slice();
        testIndex = 0;
        lastRenderedQKey = null;
        screen = 'test';
        render();
      } else {
        localStorage.removeItem(SK.ACTIVE);
        activeAttempt = null;
        toast('Не удалось восстановить тест');
        renderHome();
      }
    }
    else if (act === 'clear-ans' && activeAttempt) {
      activeAttempt.answers[String(testQuestions[testIndex].number)] = '';
      setJson(SK.ACTIVE, activeAttempt);
      renderTest();
    }
    else if (act === 'prev-q' && testIndex > 0) { testIndex--; renderTest(); }
    else if (act === 'next-q' && testIndex < testQuestions.length - 1) { testIndex++; renderTest(); }
    else if (act === 'finish-test') finishTest(false);
    else if (act === 'force-finish') finishTest(true);
    else if (act === 'close-modal') closeModal();
    else if (act === 'unlock-key') {
      const k = (document.getElementById('inp-key')?.value || '').trim();
      if (k === getMasterKey()) {
        set(SK.MASTER_OPEN, '1');
        toast('Открыто меню Zarnexis Master');
        screen = 'master'; render(); bgSyncForScreen('master');
      } else if (k === getAdminKey()) {
        set(SK.ADMIN_OPEN, '1');
        toast('Открыта вкладка Статистика');
        screen = 'admin'; render(); bgSyncForScreen('admin');
      } else if (k === getAutoKey()) {
        set(SK.AUTO_OPEN, '1');
        toast('Открыта вкладка Авторешатель');
        screen = 'auto'; render(); bgSyncForScreen('auto');
      } else {
        toast('Неверный ключ');
      }
    }
    else if (act === 'close-admin') { set(SK.ADMIN_OPEN, '0'); screen = 'home'; render(); }
    else if (act === 'close-auto') { set(SK.AUTO_OPEN, '0'); screen = 'home'; render(); }
    else if (act === 'close-all') {
      set(SK.MASTER_OPEN, '0'); set(SK.ADMIN_OPEN, '0'); set(SK.AUTO_OPEN, '0');
      screen = 'home'; render();
    }
    else if (act === 'save-rule') {
      const fio = (document.getElementById('rule-fio')?.value || '').trim();
      if (!fio) { toast('Введите ФИО'); return; }
      const qOn = !!document.getElementById('cb-uq')?.checked;
      const oOn = !!document.getElementById('cb-uo')?.checked;
      setUserRule(fio, qOn, oOn);
      ghUploadShuffle();
      toast(`Правило сохранено для: ${fio}`);
      renderMaster();
    }
    else if (act === 'edit-attempt-card') { openEditAttemptModal(t.dataset.rk || '', false); }
    else if (act === 'del-attempt-card') {
      if (!isMaster()) return;
      const rk = t.dataset.rk || '';
      setJson(SK.ATTEMPTS, getJson(SK.ATTEMPTS, []).filter(x => x.remoteKey !== rk));
      ghDeleteAttempt(rk);
      toast('Попытка удалена');
      renderAdmin();
    }
    else if (act === 'open-dates') { openDatesPicker(); }
    else if (act === 'clear-date-filter') { filterDate = ''; renderAdmin(); }
    else if (act === 'open-dossier') {
      if (filterUser) openUserDossier(filterUser);
      else openPickUserDossier();
    }
    else if (act === 'sync-now') {
      try {
        const msg = await ghSyncAttempts();
        await ghSyncShuffle();
        await ghSyncPresets();
        toast(msg);
        render();
      } catch (err) { toast('Ошибка GitHub: ' + err.message); }
    }
    else if (act === 'gh-cfg') {
      openModal('Настройка GitHub (Zarnexis)', `
        <div class="muted mb-8">Репозиторий (owner/repo):</div>
        <input id="m-gh-repo" type="text" value="${esc(getRepo())}">
        <div class="muted mt-12 mb-8">GitHub Token (хранится только на этом устройстве):</div>
        <input id="m-gh-tok" type="password" placeholder="${getToken() ? 'Токен уже задан (введите новый, чтобы заменить)' : 'github_pat_...'}">
        <div class="row mt-12">
          <button class="btn btn-outline" data-act="close-modal">Отмена</button>
          <button class="btn btn-amber" data-act="save-gh">Сохранить</button>
        </div>`);
    }
    else if (act === 'auto-instant') {
      const name = (document.getElementById('auto-user')?.value || '').trim() || 'Участник';
      const rawVid = Number(document.getElementById('auto-var')?.value || 1);
      const vId = rawVid === 0 ? 1 : rawVid;
      const pct = Math.max(0, Math.min(100, Number(document.getElementById('auto-pct')?.value || 100)));
      const sec = Math.max(5, Number(document.getElementById('auto-sec')?.value || 120));
      const forced = (document.getElementById('auto-forced')?.value || '').trim();
      const v = TESTS.variants.find(x => x.id === vId);
      if (!v) return;
      const { answers, reasons } = buildAutoPlan(v.questions, pct, forced);
      const g = gradeAttempt({ answers, reasons }, v);
      const now = Date.now();
      const rec = {
        remoteKey: `${now}_${Math.floor(Math.random() * 99999)}`,
        userName: name, variantId: v.id, variantTitle: v.title,
        startedAt: now - sec * 1000, finishedAt: now, completedAt: now, durationSeconds: sec,
        score: g.score, maxScore: g.maxScore, percent: g.percent,
        status: 'COMPLETED', deviceId: getDeviceId(), isAutoSolved: false,
        answers, reasons, details: g.details,
      };
      const all = getJson(SK.ATTEMPTS, []);
      all.unshift(rec);
      setJson(SK.ATTEMPTS, all);
      ghUploadAttempt(rec);
      toast(`Готово: ${name} — ${rec.percent}% (${rec.score}/${rec.maxScore})`);
    }
    else if (act === 'save-preset') {
      const user = (document.getElementById('auto-user')?.value || '').trim() || '*';
      const vId = Number(document.getElementById('auto-var')?.value || 1);
      const pct = Math.max(0, Math.min(100, Number(document.getElementById('auto-pct')?.value || 100)));
      const sec = Math.max(5, Number(document.getElementById('auto-sec')?.value || 120));
      const forced = (document.getElementById('auto-forced')?.value || '').trim();
      const preset = {
        remoteKey: `preset_${Date.now()}_${Math.floor(Math.random() * 9999)}`,
        targetUser: user,
        variantId: vId,
        targetPercent: pct,
        durationSeconds: sec,
        forcedCorrectNumbers: forced,
        active: true,
      };
      preset._pending = true;
      const list = getJson(SK.PRESETS, []);
      list.unshift(preset);
      setJson(SK.PRESETS, list);
      ghUploadPreset(preset).then(ok => {
        if (ok) {
          const cur = getJson(SK.PRESETS, []);
          const it = cur.find(x => x.remoteKey === preset.remoteKey);
          if (it) { delete it._pending; setJson(SK.PRESETS, cur); }
        }
      });
      toast(`Пресет сохранён: ${pct}%, ${sec} сек`);
      renderAuto();
    }
  });

  $app.addEventListener('input', (e) => {
    if (e.target.id === 'inp-fio') set(SK.USER, e.target.value);
    else if (e.target.id === 'inp-open' && activeAttempt) {
      activeAttempt.answers[String(testQuestions[testIndex].number)] = e.target.value;
      setJson(SK.ACTIVE, activeAttempt);
    }
    else if (e.target.id === 'inp-reason' && activeAttempt) {
      activeAttempt.reasons[String(testQuestions[testIndex].number)] = e.target.value;
      setJson(SK.ACTIVE, activeAttempt);
    }
    else if (e.target.id === 'adm-search') {
      const pos = e.target.selectionStart || e.target.value.length;
      adminSearch = e.target.value;
      renderAdmin();
      const el = document.getElementById('adm-search');
      if (el) { el.focus(); try { el.setSelectionRange(pos, pos); } catch {} }
    }
  });

  $app.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.id === 'inp-key') {
      const btn = $app.querySelector('[data-act="unlock-key"]');
      if (btn) btn.click();
    }
  });

  $app.addEventListener('change', (e) => {
    if (e.target.id === 'my-var-filter') { myFilterVar = Number(e.target.value); renderResults(); }
    else if (e.target.id === 'adm-var') { filterVar = Number(e.target.value); renderAdmin(); }
    else if (e.target.id === 'adm-user') { filterUser = e.target.value; renderAdmin(); }
    else if (e.target.id === 'cb-gq') { set(SK.SHUF_Q, e.target.checked ? '1' : '0'); ghUploadShuffle(); }
    else if (e.target.id === 'cb-go') { set(SK.SHUF_OPT, e.target.checked ? '1' : '0'); ghUploadShuffle(); }
    else if (e.target.id === 'rule-pick-user') {
      const picked = e.target.value;
      if (picked) {
        const inp = document.getElementById('rule-fio');
        if (inp) inp.value = picked;
        const existing = getUserRules().find(r => normKey(r.name) === normKey(picked));
        const cbq = document.getElementById('cb-uq');
        const cbo = document.getElementById('cb-uo');
        if (cbq) cbq.checked = existing ? !!existing.q : true;
        if (cbo) cbo.checked = existing ? !!existing.opt : true;
      }
    }
  });

  $modal.addEventListener('click', (e) => {
    if (e.target.classList.contains('modal-bg')) { closeModal(); return; }
    const t = e.target.closest('[data-act]');
    if (!t) return;
    if (t.dataset.act === 'close-modal') closeModal();
    else if (t.dataset.act === 'pick-dossier') { openUserDossier(t.dataset.uname || ''); }
    else if (t.dataset.act === 'open-date-day') { openDateBreakdown(t.dataset.dk || '', false); }
    else if (t.dataset.act === 'apply-date-filter') { filterDate = t.dataset.dk || ''; closeModal(); renderAdmin(); }
    else if (t.dataset.act === 'date-sel-all') {
      const all = getJson(SK.ATTEMPTS, []).filter(r => fmtDay(r.finishedAt || r.completedAt || r.startedAt) === dateModalKey);
      dateModalChecked = new Set(all.map(r => r.userName));
      openDateBreakdown(dateModalKey, true);
    }
    else if (t.dataset.act === 'edit-attempt') { openEditAttemptModal(t.dataset.rk || '', t.dataset.ret === '1'); }
    else if (t.dataset.act === 'del-attempt') {
      if (!isMaster()) return;
      const rk = t.dataset.rk || '';
      const uname = t.dataset.uname || '';
      const next = getJson(SK.ATTEMPTS, []).filter(x => x.remoteKey !== rk);
      setJson(SK.ATTEMPTS, next);
      ghDeleteAttempt(rk);
      toast('Попытка удалена');
      renderAdmin();
      if (next.some(x => normKey(x.userName) === normKey(uname))) openUserDossier(uname);
      else closeModal();
    }
    else if (t.dataset.act === 'save-edit-attempt') {
      if (!isMaster()) return;
      const rk = t.dataset.rk || '';
      const retD = t.dataset.ret === '1';
      const all = getJson(SK.ATTEMPTS, []);
      const r = all.find(x => x.remoteKey === rk);
      if (r) {
        const newFio = (document.getElementById('ea-fio')?.value || '').trim();
        if (!newFio) { toast('Введите ФИО'); return; }
        const newVar = Number(document.getElementById('ea-var')?.value || r.variantId);
        const oldPct = r.percent, oldSc = r.score;
        let newPct = Math.max(0, Math.min(100, Number(document.getElementById('ea-pct')?.value ?? oldPct)));
        let newSc = Math.max(0, Math.min(r.maxScore || 25, Number(document.getElementById('ea-sc')?.value ?? oldSc)));
        if (newPct !== oldPct && newSc === oldSc) newSc = Math.round(newPct * (r.maxScore || 25) / 100);
        else if (newSc !== oldSc && newPct === oldPct && r.maxScore) newPct = Math.round(newSc * 100 / r.maxScore);
        const newDur = Math.max(0, Number(document.getElementById('ea-dur')?.value ?? r.durationSeconds));
        const dStr = (document.getElementById('ea-date')?.value || '').trim();
        const m = /^(\d{2})\.(\d{2})\.(\d{4})\s+(\d{2}):(\d{2})$/.exec(dStr);
        if (m) {
          const ts = new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]), Number(m[4]), Number(m[5])).getTime();
          if (!isNaN(ts)) { r.finishedAt = ts; r.completedAt = ts; r.startedAt = Math.max(0, ts - newDur * 1000); }
        }
        r.userName = newFio;
        r.variantId = newVar;
        r.variantTitle = `Вариант ${newVar}`;
        r.percent = newPct;
        r.score = newSc;
        r.durationSeconds = newDur;
        r._sha = '';
        setJson(SK.ATTEMPTS, all);
        ghUploadAttempt(r);
        toast('Попытка обновлена');
        closeModal();
        renderAdmin();
        if (retD) openUserDossier(newFio);
      }
    }
    else if (t.dataset.act === 'open-rename-user') { openRenameUserModal(t.dataset.uname || ''); }
    else if (t.dataset.act === 'apply-rename-user') {
      if (!isMaster()) return;
      const oldN = t.dataset.old || '';
      const newN = (document.getElementById('ru-name')?.value || '').trim();
      if (!newN || newN === oldN) { closeModal(); return; }
      const all = getJson(SK.ATTEMPTS, []);
      for (const r of all) {
        if (normKey(r.userName) === normKey(oldN)) {
          r.userName = newN;
          r._sha = '';
          ghUploadAttempt(r);
        }
      }
      setJson(SK.ATTEMPTS, all);
      if (normKey(filterUser) === normKey(oldN)) filterUser = newN;
      closeModal();
      toast(`Переименовано: ${oldN} → ${newN}`);
      renderAdmin();
    }
    else if (t.dataset.act === 'confirm-del-user') {
      if (!isMaster()) return;
      const uname = t.dataset.uname || '';
      openModal(`Удалить пользователя?`, `
        <div class="muted">Будут удалены ВСЕ попытки «${esc(uname)}» на этом устройстве и на GitHub, а также его личное правило перемешивания.</div>
        <div class="row mt-12">
          <button class="btn btn-outline" data-act="close-modal">Отмена</button>
          <button class="btn btn-outline danger" data-act="exec-del-user" data-uname="${esc(uname)}">Удалить всё</button>
        </div>`);
    }
    else if (t.dataset.act === 'exec-del-user') {
      if (!isMaster()) return;
      const uname = t.dataset.uname || '';
      const all = getJson(SK.ATTEMPTS, []);
      const toDel = all.filter(x => normKey(x.userName) === normKey(uname));
      const keep = all.filter(x => normKey(x.userName) !== normKey(uname));
      setJson(SK.ATTEMPTS, keep);
      toDel.forEach(r => ghDeleteAttempt(r.remoteKey));
      delUserRule(uname);
      ghUploadShuffle();
      if (normKey(filterUser) === normKey(uname)) filterUser = '';
      closeModal();
      toast(`Пользователь удалён: ${uname}`);
      renderAdmin();
    }
    else if (t.dataset.act === 'date-sel-none') {
      dateModalChecked = new Set();
      openDateBreakdown(dateModalKey, true);
    }
    else if (t.dataset.act === 'filter-dossier-user') {
      filterUser = t.dataset.uname || '';
      closeModal();
      renderAdmin();
    }
    else if (t.dataset.act === 'force-finish') finishTest(true);
    else if (t.dataset.act === 'apply-edit-preset') {
      const rk = t.dataset.rk;
      const list = getJson(SK.PRESETS, []);
      const p = list.find(x => x.remoteKey === rk);
      if (p) {
        p.targetPercent = Math.max(0, Math.min(100, Number(document.getElementById('ep-pct')?.value || p.targetPercent)));
        p.durationSeconds = Math.max(5, Number(document.getElementById('ep-sec')?.value || p.durationSeconds));
        setJson(SK.PRESETS, list);
        ghUploadPreset(p);
        toast(`Обновлено: ${p.targetPercent}%, ${p.durationSeconds} сек`);
      }
      closeModal();
      renderAuto();
    }
    else if (t.dataset.act === 'save-gh') {
      const r = (document.getElementById('m-gh-repo')?.value || '').trim();
      const tk = (document.getElementById('m-gh-tok')?.value || '').trim();
      if (r) set(SK.GH_REPO, r);
      if (tk) set(SK.GH_TOKEN, tk);
      closeModal();
      toast('GitHub сохранён');
      ghSyncAttempts().then(m => { toast(m); render(); }).catch(() => {});
    }
  });

  $modal.addEventListener('change', (e) => {
    const u = e.target && e.target.dataset && e.target.dataset.dateCb;
    if (u !== undefined) {
      if (e.target.checked) dateModalChecked.add(u);
      else dateModalChecked.delete(u);
      openDateBreakdown(dateModalKey, true);
    }
  });

  // ==================== BOOT ====================
  async function boot() {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
    try {
      const res = await fetch('./tests.json');
      TESTS = await res.json();
    } catch {
      toast('Не удалось загрузить tests.json');
    }
    render();
    if (isCloudReady()) {
      ghSyncShuffle().then(ok => { if (ok && screen === 'home') renderHome(); });
      ghSyncPresets();
      ghSyncAttempts().then(() => { if (screen === 'results' || screen === 'admin' || screen === 'master') render(); }).catch(() => {});
    }
  }
  boot();
})();
