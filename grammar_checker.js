/* ============================================================================
 * VSTEP SPEAKING PART 02 — GRAMMAR & FRAMEWORK CHECKER (B1 & B2)
 * Dùng chung Gemini AI Proxy (Apps Script) action: `check_speaking_part2_grammar`
 * Chấm theo khung chuẩn 5 bước Speaking Part 02 của Miss Nguyệt (không đếm từ)
 * Lưu nháp & kết quả sửa lỗi theo Tên + Mã lớp của học viên trong localStorage
 * ============================================================================ */
(function (global) {
  'use strict';

  if (global.VstepGrammarChecker) return;

  var DEFAULT_PROXY_URL = 'https://script.google.com/macros/s/AKfycbz05RozUEV9USrYCzOPRxyqAfPv7QAhb1ubBKv0x4xlgEdjqFhSnbbBXAFdZmhYfo-k/exec';
  var STORAGE_PREFIX = 'vstep_sp2_grammar_v1::';
  var COOLDOWN_MS = 5000;
  var REQUEST_TIMEOUT_MS = 30000;
  var MAX_ENTRIES_PER_STUDENT = 250;
  var MAX_ANSWER_LEN = 3500;

  var cooldowns = {};
  var draftTimers = {};
  var boxSeq = 0;

  function detectLevel() {
    var cfg = global.VSTEP_SPEAKING_GRADER_CONFIG;
    if (cfg && String(cfg.targetLevel).toUpperCase() === 'B2') return 'B2';
    var title = (global.document && global.document.title) || '';
    var path = (global.location && global.location.pathname) || '';
    return /B2\s*LEVEL|b2level/i.test(title + ' ' + path) ? 'B2' : 'B1';
  }

  function getProxyUrl() {
    return global.VSTEP_GRAMMAR_PROXY_URL || DEFAULT_PROXY_URL;
  }

  function stripHtml(s) {
    return String(s || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  }

  function escHtml(s) {
    return String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function slugify(s) {
    return String(s || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .replace(/Đ/g, 'd')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 64);
  }

  function getIdentity() {
    var id = (typeof global.getPart2StudentIdentity === 'function')
      ? global.getPart2StudentIdentity()
      : null;
    var name = (id && id.name) || (global.state && global.state.student && global.state.student.name) || '';
    var classCode = (id && id.classCode) || (global.state && global.state.student && global.state.student.classCode) || '';
    name = String(name || '').trim();
    classCode = String(classCode || '').trim().toUpperCase();
    var isGuest = !name || slugify(name) === 'khach' || slugify(name) === 'guest';
    return {
      name: isGuest ? '' : name,
      classCode: isGuest ? '' : classCode,
      isGuest: isGuest
    };
  }

  function makeStorageKey(level, identity) {
    var lvl = String(level || detectLevel()).toUpperCase() === 'B2' ? 'B2' : 'B1';
    if (!identity || identity.isGuest) {
      return STORAGE_PREFIX + lvl + '::guest__guest';
    }
    var cls = slugify(identity.classCode) || 'noclass';
    var nm = slugify(identity.name) || 'guest';
    return STORAGE_PREFIX + lvl + '::' + cls + '__' + nm;
  }

  function loadStudentStore(identity) {
    var key = makeStorageKey(detectLevel(), identity || getIdentity());
    try {
      var raw = global.localStorage && global.localStorage.getItem(key);
      var parsed = raw ? JSON.parse(raw) : null;
      return (parsed && typeof parsed === 'object' && parsed.items && typeof parsed.items === 'object')
        ? parsed
        : { studentName: (identity && identity.name) || '', studentClass: (identity && identity.classCode) || '', items: {} };
    } catch (e) {
      return { studentName: '', studentClass: '', items: {} };
    }
  }

  function saveStudentStore(store, identity) {
    var id = identity || getIdentity();
    var key = makeStorageKey(detectLevel(), id);
    try {
      store.studentName = id.name || '';
      store.studentClass = id.classCode || '';
      store.updatedAt = Date.now();
      var keys = Object.keys(store.items || {});
      if (keys.length > MAX_ENTRIES_PER_STUDENT) {
        keys.sort(function (a, b) {
          return ((store.items[a] && store.items[a].updatedAt) || 0) - ((store.items[b] && store.items[b].updatedAt) || 0);
        });
        keys.slice(0, keys.length - MAX_ENTRIES_PER_STUDENT).forEach(function (k) {
          delete store.items[k];
        });
      }
      if (global.localStorage) {
        global.localStorage.setItem(key, JSON.stringify(store));
      }
    } catch (e) {
      console.warn('[GrammarChecker] save failed:', e);
    }
  }

  function getEntry(entryId) {
    if (!entryId) return null;
    var store = loadStudentStore();
    return store.items[entryId] || null;
  }

  function saveEntry(entryId, patch) {
    if (!entryId) return;
    var id = getIdentity();
    var store = loadStudentStore(id);
    var prev = store.items[entryId] || {};
    var next = Object.assign({}, prev, patch, { updatedAt: Date.now() });
    if (!String(next.text || '').trim() && !next.result) {
      delete store.items[entryId];
    } else {
      store.items[entryId] = next;
    }
    saveStudentStore(store, id);
  }

  function buildPayload(opts) {
    var lvl = String(opts.level || detectLevel()).toUpperCase() === 'B2' ? 'B2' : 'B1';
    var options = Array.isArray(opts.options)
      ? opts.options.slice(0, 3).map(function (o) { return stripHtml(o).slice(0, 150); }).filter(Boolean)
      : [];
    return {
      action: 'check_speaking_part2_grammar',
      level: lvl,
      situation: stripHtml(opts.situation || opts.question || '').slice(0, 1000),
      options: options,
      context: stripHtml(opts.context || '').slice(0, 200),
      userAnswer: String(opts.userAnswer || '').trim().slice(0, MAX_ANSWER_LEN)
    };
  }

  function injectStyles() {
    if (!global.document || global.document.getElementById('p2-gc-styles')) return;
    var style = global.document.createElement('style');
    style.id = 'p2-gc-styles';
    style.textContent = [
      '.p2-gc-box{border:1.5px solid rgba(13,148,136,0.42);border-radius:14px;overflow:hidden;margin:0.9rem 0 0.75rem;background:var(--bg-card,#fff);box-shadow:0 4px 6px -1px rgba(13,148,136,0.08);text-align:left;}',
      '.p2-gc-header{background:rgba(13,148,136,0.09);color:#0f766e;padding:0.8rem 1.1rem;display:flex;align-items:center;justify-content:space-between;gap:0.75rem;cursor:pointer;user-select:none;flex-wrap:wrap;}',
      'body.dark-theme .p2-gc-header,body.dark-mode .p2-gc-header,[data-theme="dark"] .p2-gc-header{color:#5eead4;background:rgba(13,148,136,0.18);}',
      '.p2-gc-title{font-weight:800;font-size:0.93rem;display:inline-flex;align-items:center;gap:0.5rem;}',
      '.p2-gc-head-right{display:inline-flex;align-items:center;gap:0.5rem;}',
      '.p2-gc-pill{font-size:0.74rem;font-weight:700;padding:0.18rem 0.6rem;border-radius:999px;background:rgba(13,148,136,0.15);color:#0f766e;}',
      '.p2-gc-pill.good{background:rgba(16,185,129,0.16);color:#047857;}',
      '.p2-gc-pill.warn{background:rgba(245,158,11,0.18);color:#b45309;}',
      '.p2-gc-pill.saved{background:rgba(59,130,246,0.14);color:#1d4ed8;}',
      'body.dark-theme .p2-gc-pill.good,body.dark-mode .p2-gc-pill.good,[data-theme="dark"] .p2-gc-pill.good{color:#6ee7b7;}',
      'body.dark-theme .p2-gc-pill.warn,body.dark-mode .p2-gc-pill.warn,[data-theme="dark"] .p2-gc-pill.warn{color:#fcd34d;}',
      'body.dark-theme .p2-gc-pill.saved,body.dark-mode .p2-gc-pill.saved,[data-theme="dark"] .p2-gc-pill.saved{color:#93c5fd;}',
      '.p2-gc-body{display:none;padding:1.05rem 1.15rem;border-top:1px solid rgba(13,148,136,0.2);background:rgba(13,148,136,0.02);}',
      '.p2-gc-box.open .p2-gc-body{display:block;}',
      '.p2-gc-box.open .p2-gc-chev{transform:rotate(180deg);}',
      '.p2-gc-chev{transition:transform 0.2s ease;}',
      '.p2-gc-meta{display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:0.4rem;margin-bottom:0.55rem;font-size:0.8rem;color:var(--text-muted,#64748b);}',
      '.p2-gc-framework-hint{font-size:0.78rem;font-weight:600;color:#0f766e;}',
      'body.dark-theme .p2-gc-framework-hint,body.dark-mode .p2-gc-framework-hint,[data-theme="dark"] .p2-gc-framework-hint{color:#5eead4;}',
      '.p2-gc-textarea{width:100%;box-sizing:border-box;min-height:130px;padding:0.8rem 0.95rem;border-radius:10px;border:1.5px solid var(--border,#cbd5e1);background:var(--bg-card,#fff);color:var(--text-main,#1e293b);font-family:inherit;font-size:0.95rem;line-height:1.65;resize:vertical;transition:border-color 0.15s,box-shadow 0.15s;}',
      '.p2-gc-textarea:focus{outline:none;border-color:#0d9488;box-shadow:0 0 0 3px rgba(13,148,136,0.16);}',
      '.p2-gc-actions{display:flex;align-items:center;gap:0.55rem;flex-wrap:wrap;margin-top:0.7rem;}',
      '.p2-gc-btn{border:none;border-radius:9px;padding:0.55rem 1rem;font-family:inherit;font-size:0.87rem;font-weight:700;cursor:pointer;display:inline-flex;align-items:center;gap:0.4rem;transition:opacity 0.15s,transform 0.1s;}',
      '.p2-gc-btn:active{transform:scale(0.98);}',
      '.p2-gc-btn:disabled{opacity:0.6;cursor:not-allowed;}',
      '.p2-gc-btn-check{background:linear-gradient(135deg,#0d9488,#0f766e);color:#fff;box-shadow:0 3px 10px rgba(13,148,136,0.28);}',
      '.p2-gc-btn-speak{background:rgba(67,97,238,0.12);color:#3b5bdb;border:1px solid rgba(67,97,238,0.25);}',
      '.p2-gc-btn-clear{background:transparent;color:var(--text-muted,#64748b);border:1px solid var(--border,#cbd5e1);margin-left:auto;}',
      'body.dark-theme .p2-gc-btn-speak,body.dark-mode .p2-gc-btn-speak,[data-theme="dark"] .p2-gc-btn-speak{color:#93c5fd;}',
      '.p2-gc-status{font-size:0.8rem;color:var(--text-muted,#64748b);margin-top:0.45rem;min-height:1.1em;}',
      '.p2-gc-result{margin-top:0.9rem;border-radius:12px;padding:0.95rem 1.05rem;border:1.5px solid var(--border,#cbd5e1);background:var(--bg-card,#fff);}',
      '.p2-gc-result.good{border-color:rgba(16,185,129,0.5);background:rgba(16,185,129,0.06);}',
      '.p2-gc-result.warn{border-color:rgba(245,158,11,0.55);background:rgba(245,158,11,0.06);}',
      '.p2-gc-result.err{border-color:rgba(239,68,68,0.5);background:rgba(239,68,68,0.06);}',
      '.p2-gc-res-head{display:flex;align-items:center;gap:0.5rem;font-weight:800;font-size:0.95rem;margin-bottom:0.45rem;flex-wrap:wrap;}',
      '.p2-gc-level-badge{margin-left:auto;font-size:0.78rem;font-weight:800;padding:0.2rem 0.65rem;border-radius:999px;display:inline-flex;align-items:center;gap:0.32rem;}',
      '.p2-gc-level-badge.lvl-low{background:rgba(239,68,68,0.14);color:#b91c1c;}',
      '.p2-gc-level-badge.lvl-a2{background:rgba(245,158,11,0.18);color:#b45309;}',
      '.p2-gc-level-badge.lvl-b1{background:rgba(37,99,235,0.14);color:#1d4ed8;}',
      '.p2-gc-level-badge.lvl-b2{background:rgba(16,185,129,0.16);color:#047857;}',
      'body.dark-theme .p2-gc-level-badge.lvl-low,body.dark-mode .p2-gc-level-badge.lvl-low,[data-theme="dark"] .p2-gc-level-badge.lvl-low{color:#fca5a5;}',
      'body.dark-theme .p2-gc-level-badge.lvl-a2,body.dark-mode .p2-gc-level-badge.lvl-a2,[data-theme="dark"] .p2-gc-level-badge.lvl-a2{color:#fcd34d;}',
      'body.dark-theme .p2-gc-level-badge.lvl-b1,body.dark-mode .p2-gc-level-badge.lvl-b1,[data-theme="dark"] .p2-gc-level-badge.lvl-b1{color:#93c5fd;}',
      'body.dark-theme .p2-gc-level-badge.lvl-b2,body.dark-mode .p2-gc-level-badge.lvl-b2,[data-theme="dark"] .p2-gc-level-badge.lvl-b2{color:#6ee7b7;}',
      '.p2-gc-level-note{font-size:0.84rem;color:var(--text-muted,#64748b);line-height:1.45;margin:-0.1rem 0 0.55rem;}',
      '.p2-gc-res-head.good{color:#047857;}',
      '.p2-gc-res-head.warn{color:#b45309;}',
      '.p2-gc-res-head.err{color:#b91c1c;}',
      'body.dark-theme .p2-gc-res-head.good,body.dark-mode .p2-gc-res-head.good,[data-theme="dark"] .p2-gc-res-head.good{color:#6ee7b7;}',
      'body.dark-theme .p2-gc-res-head.warn,body.dark-mode .p2-gc-res-head.warn,[data-theme="dark"] .p2-gc-res-head.warn{color:#fcd34d;}',
      'body.dark-theme .p2-gc-res-head.err,body.dark-mode .p2-gc-res-head.err,[data-theme="dark"] .p2-gc-res-head.err{color:#fca5a5;}',
      '.p2-gc-fw-row{display:flex;flex-wrap:wrap;gap:0.4rem;margin:0.35rem 0 0.65rem;}',
      '.p2-gc-fw-chip{font-size:0.76rem;font-weight:700;padding:0.2rem 0.58rem;border-radius:999px;display:inline-flex;align-items:center;gap:0.3rem;}',
      '.p2-gc-fw-chip.ok{background:rgba(16,185,129,0.14);color:#047857;}',
      '.p2-gc-fw-chip.miss{background:rgba(245,158,11,0.18);color:#b45309;}',
      'body.dark-theme .p2-gc-fw-chip.ok,body.dark-mode .p2-gc-fw-chip.ok,[data-theme="dark"] .p2-gc-fw-chip.ok{color:#6ee7b7;}',
      'body.dark-theme .p2-gc-fw-chip.miss,body.dark-mode .p2-gc-fw-chip.miss,[data-theme="dark"] .p2-gc-fw-chip.miss{color:#fcd34d;}',
      '.p2-gc-feedback{font-size:0.92rem;color:var(--text-main,#1e293b);line-height:1.55;margin-bottom:0.55rem;}',
      '.p2-gc-errors{margin:0.45rem 0 0.7rem;padding:0;list-style:none;display:flex;flex-direction:column;gap:0.4rem;}',
      '.p2-gc-errors li{font-size:0.87rem;line-height:1.5;padding:0.45rem 0.7rem;border-radius:8px;background:rgba(245,158,11,0.08);border-left:3px solid #f59e0b;color:var(--text-main,#1e293b);}',
      '.p2-gc-wrong{color:#dc2626;text-decoration:line-through;font-weight:700;}',
      '.p2-gc-fix{color:#059669;font-weight:800;}',
      'body.dark-theme .p2-gc-wrong,body.dark-mode .p2-gc-wrong,[data-theme="dark"] .p2-gc-wrong{color:#fca5a5;}',
      'body.dark-theme .p2-gc-fix,body.dark-mode .p2-gc-fix,[data-theme="dark"] .p2-gc-fix{color:#6ee7b7;}',
      '.p2-gc-corrected{margin-top:0.55rem;padding:0.8rem 0.95rem;border-radius:10px;background:rgba(13,148,136,0.08);border:1px dashed rgba(13,148,136,0.45);}',
      '.p2-gc-corrected-label{font-size:0.78rem;font-weight:800;color:#0f766e;text-transform:uppercase;letter-spacing:0.3px;margin-bottom:0.3rem;}',
      'body.dark-theme .p2-gc-corrected-label,body.dark-mode .p2-gc-corrected-label,[data-theme="dark"] .p2-gc-corrected-label{color:#5eead4;}',
      '.p2-gc-corrected-text{font-size:0.95rem;font-weight:600;color:var(--text-main,#1e293b);line-height:1.65;margin-bottom:0.55rem;}',
      '@media (max-width:600px){.p2-gc-btn-clear{margin-left:0;}.p2-gc-header{padding:0.75rem 0.9rem;}.p2-gc-body{padding:0.9rem;}}'
    ].join('\n');
    global.document.head.appendChild(style);
  }

  function renderFrameworkHtml(fw) {
    if (!fw || typeof fw !== 'object') return '';
    var steps = [
      { key: 'intro', label: '1. Mở bài' },
      { key: 'reason1', label: '2. Lý do 1' },
      { key: 'reason2', label: '3. Lý do 2' },
      { key: 'rejectOthers', label: '4. Loại 2 lựa chọn' },
      { key: 'conclusion', label: '5. Kết bài' }
    ];
    return '<div class="p2-gc-fw-row">' + steps.map(function (st) {
      var ok = !!fw[st.key];
      return '<span class="p2-gc-fw-chip ' + (ok ? 'ok' : 'miss') + '">' +
        '<i class="fa-solid ' + (ok ? 'fa-check' : 'fa-triangle-exclamation') + '"></i> ' + st.label +
      '</span>';
    }).join('') + '</div>';
  }

  function getLevelBadgeClass(estLevel) {
    var s = String(estLevel || '').trim().toUpperCase();
    if (s === 'B2') return 'lvl-b2';
    if (s === 'B1') return 'lvl-b1';
    if (s === 'A2') return 'lvl-a2';
    return 'lvl-low';
  }

  function renderResultHtml(result) {
    if (!result) return '';
    var isGood = !!result.isGood;
    var cls = isGood ? 'good' : 'warn';
    var icon = isGood ? 'fa-circle-check' : 'fa-wand-magic-sparkles';
    var label = result.scoreLabel || (isGood ? 'Chuẩn khung & ngữ pháp!' : 'Cần chỉnh vài chỗ');
    var estLevel = String(result.estimatedLevel || '').trim();
    var levelBadgeHtml = estLevel
      ? '<span class="p2-gc-level-badge ' + getLevelBadgeClass(estLevel) + '"><i class="fa-solid fa-chart-simple"></i> Ước lượng: ' + escHtml(estLevel) + '</span>'
      : '';
    var levelNoteHtml = estLevel
      ? '<div class="p2-gc-level-note">' +
          (result.levelReason ? '<strong>Đánh giá bậc:</strong> ' + escHtml(result.levelReason) + ' ' : '') +
          '<span>(chỉ ước lượng ngữ pháp, từ vựng &amp; bố cục — chưa chấm phát âm/độ trôi chảy)</span>' +
        '</div>'
      : '';
    var errors = Array.isArray(result.errors) ? result.errors.filter(function (e) { return e && (e.wrong || e.fix || e.reason); }) : [];

    var errListHtml = errors.length
      ? '<ul class="p2-gc-errors">' + errors.map(function (e) {
          return '<li>' +
            (e.wrong ? '<span class="p2-gc-wrong">' + escHtml(e.wrong) + '</span> → ' : '') +
            (e.fix ? '<span class="p2-gc-fix">' + escHtml(e.fix) + '</span>' : '') +
            (e.reason ? ' <span style="color:var(--text-muted,#64748b);">— ' + escHtml(e.reason) + '</span>' : '') +
          '</li>';
        }).join('') + '</ul>'
      : '';

    var correctedHtml = result.corrected
      ? '<div class="p2-gc-corrected">' +
          '<div class="p2-gc-corrected-label"><i class="fa-solid fa-sparkles"></i> Câu gợi ý chuẩn khung &amp; tự nhiên (' + escHtml(result.level || detectLevel()) + ')</div>' +
          '<div class="p2-gc-corrected-text">' + escHtml(result.corrected) + '</div>' +
          '<button type="button" class="p2-gc-btn p2-gc-btn-speak" data-gc-action="speak-corrected"><i class="fa-solid fa-volume-high"></i> Nghe câu sửa</button>' +
        '</div>'
      : '';

    return '<div class="p2-gc-result ' + cls + '">' +
      '<div class="p2-gc-res-head ' + cls + '"><i class="fa-solid ' + icon + '"></i> ' + escHtml(label) + levelBadgeHtml + '</div>' +
      levelNoteHtml +
      renderFrameworkHtml(result.framework) +
      (result.feedback ? '<div class="p2-gc-feedback">' + escHtml(result.feedback) + '</div>' : '') +
      errListHtml +
      correctedHtml +
    '</div>';
  }

  function renderPillHtml(entry) {
    if (!entry) return '';
    if (entry.result) {
      return entry.result.isGood
        ? '<span class="p2-gc-pill good"><i class="fa-solid fa-check"></i> Chuẩn rồi</span>'
        : '<span class="p2-gc-pill warn"><i class="fa-solid fa-pen"></i> Đã sửa</span>';
    }
    if (entry.text && String(entry.text).trim()) {
      return '<span class="p2-gc-pill saved"><i class="fa-regular fa-floppy-disk"></i> Đã lưu</span>';
    }
    return '';
  }

  function formatOwnerLabel(identity) {
    if (!identity || identity.isGuest) {
      return '<i class="fa-solid fa-circle-info"></i> Đăng nhập tên &amp; mã lớp để lưu bài riêng';
    }
    return '<i class="fa-solid fa-user-check"></i> Đang lưu cho: <strong>' + escHtml(identity.name) + '</strong>' +
      (identity.classCode ? ' (' + escHtml(identity.classCode) + ')' : '');
  }

  function renderBox(opts) {
    if (!opts || !opts.id) return '';
    injectStyles();
    var entryId = String(opts.id);
    var situation = stripHtml(opts.situation || opts.question || '');
    var options = Array.isArray(opts.options) ? opts.options.map(stripHtml).filter(Boolean).slice(0, 3) : [];
    var context = stripHtml(opts.context || '');
    var level = detectLevel();
    var identity = getIdentity();
    var entry = getEntry(entryId);
    var text = (entry && entry.text) || '';
    var result = (entry && entry.result) || null;
    var domId = 'p2-gc-' + slugify(entryId).slice(0, 40) + '-' + (++boxSeq);
    var placeholder = 'Gõ câu trả lời tiếng Anh của bạn tại đây (có thể viết tắt tự nhiên như I\'m, don\'t, it\'s...)';

    return (
      '<div class="p2-gc-box' + (opts.open ? ' open' : '') + '" id="' + escHtml(domId) + '"' +
      ' data-gc-id="' + escHtml(entryId) + '"' +
      ' data-gc-situation="' + escHtml(situation) + '"' +
      ' data-gc-options="' + escHtml(JSON.stringify(options)) + '"' +
      ' data-gc-context="' + escHtml(context) + '"' +
      ' data-gc-level="' + escHtml(level) + '">' +
        '<div class="p2-gc-header" data-gc-action="toggle">' +
          '<span class="p2-gc-title"><i class="fa-solid fa-spell-check"></i> ✍️ NHẬP ĐÁP ÁN CỦA BẠN ĐỂ KIỂM TRA NGỮ PHÁP</span>' +
          '<span class="p2-gc-head-right">' +
            '<span class="p2-gc-pill-slot">' + renderPillHtml(entry) + '</span>' +
            '<i class="fa-solid fa-chevron-down p2-gc-chev"></i>' +
          '</span>' +
        '</div>' +
        '<div class="p2-gc-body">' +
          '<div class="p2-gc-meta">' +
            '<span class="p2-gc-owner">' + formatOwnerLabel(identity) + '</span>' +
            '<span class="p2-gc-framework-hint"><i class="fa-solid fa-list-check"></i> Khung chuẩn: Mở bài · 2 lý do chọn · Loại 2 lựa chọn · Kết bài</span>' +
          '</div>' +
          '<textarea class="p2-gc-textarea" maxlength="' + MAX_ANSWER_LEN + '" placeholder="' + escHtml(placeholder) + '">' + escHtml(text) + '</textarea>' +
          '<div class="p2-gc-actions">' +
            '<button type="button" class="p2-gc-btn p2-gc-btn-check" data-gc-action="check"><i class="fa-solid fa-wand-magic-sparkles"></i> Kiểm tra ngữ pháp</button>' +
            '<button type="button" class="p2-gc-btn p2-gc-btn-speak" data-gc-action="speak-mine"><i class="fa-solid fa-volume-high"></i> Nghe câu của bạn</button>' +
            '<button type="button" class="p2-gc-btn p2-gc-btn-clear" data-gc-action="clear"><i class="fa-regular fa-trash-can"></i> Xóa</button>' +
          '</div>' +
          '<div class="p2-gc-status"></div>' +
          '<div class="p2-gc-result-slot">' + renderResultHtml(result) + '</div>' +
        '</div>' +
      '</div>'
    );
  }

  function hydrateBox(box) {
    if (!box) return;
    var entryId = box.getAttribute('data-gc-id');
    var identity = getIdentity();
    var entry = getEntry(entryId);
    var ta = box.querySelector('.p2-gc-textarea');
    var owner = box.querySelector('.p2-gc-owner');
    var pill = box.querySelector('.p2-gc-pill-slot');
    var resSlot = box.querySelector('.p2-gc-result-slot');
    if (ta) ta.value = (entry && entry.text) || '';
    if (owner) owner.innerHTML = formatOwnerLabel(identity);
    if (pill) pill.innerHTML = renderPillHtml(entry);
    if (resSlot) resSlot.innerHTML = renderResultHtml(entry && entry.result);
  }

  function mountAllCards() {
    if (!global.document) return 0;
    injectStyles();
    var sections = global.document.querySelectorAll('section.tab-pane[id^="group-"]');
    var mounted = 0;
    for (var s = 0; s < sections.length; s++) {
      var sec = sections[s];
      var groupId = sec.id || ('group-' + (s + 1));
      var bannerH2 = sec.querySelector('.group-banner h2');
      var groupTitle = bannerH2 ? stripHtml(bannerH2.textContent) : groupId;
      var cards = sec.querySelectorAll('.practice-situation-card');
      for (var i = 0; i < cards.length; i++) {
        var card = cards[i];
        if (card.querySelector('.p2-gc-box')) continue;
        var sampleBox = card.querySelector('.sit-sample-box');
        var promptEl = card.querySelector('.sit-prompt-text');
        if (!sampleBox || !promptEl) continue;

        var numStr = String(i + 1);
        if (numStr.length < 2) numStr = '0' + numStr;
        var entryId = card.getAttribute('data-sit-id') || (groupId + '-' + numStr);

        var emNodes = promptEl.querySelectorAll('em');
        var options = [];
        for (var j = 0; j < emNodes.length; j++) {
          var optTxt = stripHtml(emNodes[j].textContent);
          if (optTxt) options.push(optTxt);
        }

        var temp = global.document.createElement('div');
        temp.innerHTML = renderBox({
          id: entryId,
          situation: stripHtml(promptEl.textContent),
          options: options,
          context: groupTitle + ' — Đề số ' + numStr
        });
        if (temp.firstChild) {
          sampleBox.parentNode.insertBefore(temp.firstChild, sampleBox);
          mounted++;
        }
      }
    }
    return mounted;
  }

  function refreshAll() {
    if (!global.document) return;
    mountAllCards();
    var boxes = global.document.querySelectorAll('.p2-gc-box');
    for (var i = 0; i < boxes.length; i++) hydrateBox(boxes[i]);
  }

  function speakSafe(text) {
    var clean = String(text || '').trim();
    if (!clean) return;
    if (typeof global.speakText === 'function') {
      global.speakText(clean);
    } else if (global.speechSynthesis) {
      try {
        var u = new SpeechSynthesisUtterance(clean);
        u.lang = 'en-US';
        global.speechSynthesis.cancel();
        global.speechSynthesis.speak(u);
      } catch (e) {}
    }
  }

  function parseOptionsAttr(raw) {
    try {
      var arr = JSON.parse(raw || '[]');
      return Array.isArray(arr) ? arr : [];
    } catch (e) {
      return [];
    }
  }

  function handleCheck(box, btn) {
    var entryId = box.getAttribute('data-gc-id');
    var situation = box.getAttribute('data-gc-situation') || '';
    var options = parseOptionsAttr(box.getAttribute('data-gc-options'));
    var context = box.getAttribute('data-gc-context') || '';
    var level = box.getAttribute('data-gc-level') || detectLevel();
    var ta = box.querySelector('.p2-gc-textarea');
    var statusEl = box.querySelector('.p2-gc-status');
    var resSlot = box.querySelector('.p2-gc-result-slot');
    var pill = box.querySelector('.p2-gc-pill-slot');
    var text = ta ? ta.value.trim() : '';

    if (!text) {
      if (statusEl) statusEl.innerHTML = '<span style="color:#d97706;">⚠️ Bạn hãy gõ câu trả lời tiếng Anh trước khi bấm kiểm tra nhé.</span>';
      if (ta) ta.focus();
      return;
    }

    var saved = getEntry(entryId);
    if (saved && saved.result && String(saved.checkedText || '').trim() === text) {
      if (resSlot) resSlot.innerHTML = renderResultHtml(saved.result);
      if (pill) pill.innerHTML = renderPillHtml(saved);
      if (statusEl) statusEl.textContent = 'Đang hiển thị kết quả đã kiểm tra trước đó. Sửa bài nếu bạn muốn chấm lại.';
      return;
    }

    var now = Date.now();
    var last = cooldowns[entryId] || 0;
    if (now - last < COOLDOWN_MS) {
      var waitSec = Math.ceil((COOLDOWN_MS - (now - last)) / 1000);
      if (statusEl) statusEl.textContent = 'Vui lòng chờ ' + waitSec + ' giây rồi thử lại nhé.';
      return;
    }

    cooldowns[entryId] = now;
    saveEntry(entryId, { text: text, situation: situation });
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Đang kiểm tra...';
    }
    if (statusEl) statusEl.textContent = 'Trợ lý AI đang kiểm tra ngữ pháp và đối chiếu khung chuẩn Part 02...';

    var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timeoutId = controller ? setTimeout(function () { controller.abort(); }, REQUEST_TIMEOUT_MS) : null;

    var fetchOpts = {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(buildPayload({ level: level, situation: situation, options: options, context: context, userAnswer: text }))
    };
    if (controller) fetchOpts.signal = controller.signal;

    fetch(getProxyUrl(), fetchOpts)
      .then(function (r) { return r.json(); })
      .then(function (data) {
        if (!data || !data.ok) {
          var errMsg = (data && data.error) || 'Không nhận được phản hồi hợp lệ.';
          if (/unknown action/i.test(errMsg)) {
            errMsg = 'Proxy Google Apps Script riêng cho Part 2 chưa cập nhật action (check_speaking_part2_grammar). Giáo viên cần dán bản mới của gemini_part2_proxy.gs và Deploy New version.';
          }
          throw new Error(errMsg);
        }
        var result = {
          level: data.level || level,
          estimatedLevel: data.estimatedLevel || '',
          levelReason: data.levelReason || '',
          isGood: !!data.isGood,
          scoreLabel: data.scoreLabel || (data.isGood ? 'Chuẩn khung & ngữ pháp!' : 'Cần chỉnh vài chỗ'),
          feedback: data.feedback || '',
          framework: data.framework || null,
          errors: Array.isArray(data.errors) ? data.errors : [],
          corrected: data.corrected || '',
          checkedAt: Date.now()
        };
        saveEntry(entryId, { text: text, checkedText: text, situation: situation, result: result });
        if (resSlot) resSlot.innerHTML = renderResultHtml(result);
        if (pill) pill.innerHTML = renderPillHtml({ text: text, result: result });
        if (statusEl) statusEl.innerHTML = '<span style="color:#059669;">✅ Đã kiểm tra và tự động lưu theo tài khoản của bạn.</span>';
      })
      .catch(function (err) {
        cooldowns[entryId] = 0;
        var msg = (err && err.name === 'AbortError')
          ? 'Kết nối quá thời gian chờ. Bạn thử bấm Kiểm tra lại nhé.'
          : ((err && err.message) || 'Không thể kết nối máy chủ chấm ngữ pháp.');
        if (resSlot) {
          resSlot.innerHTML = '<div class="p2-gc-result err"><div class="p2-gc-res-head err"><i class="fa-solid fa-triangle-exclamation"></i> Chưa kiểm tra được</div><div class="p2-gc-feedback">' + escHtml(msg) + '</div></div>';
        }
        if (statusEl) statusEl.textContent = '';
      })
      .finally(function () {
        if (timeoutId) clearTimeout(timeoutId);
        if (btn) {
          btn.disabled = false;
          btn.innerHTML = '<i class="fa-solid fa-wand-magic-sparkles"></i> Kiểm tra ngữ pháp';
        }
      });
  }

  function bindGlobalEvents() {
    if (!global.document || global.__VSTEP_P2_GC_BOUND__) return;
    global.__VSTEP_P2_GC_BOUND__ = true;

    global.document.addEventListener('click', function (e) {
      var box = e.target && e.target.closest ? e.target.closest('.p2-gc-box') : null;
      if (!box) return;
      e.stopPropagation();

      var actionEl = e.target.closest('[data-gc-action]');
      if (!actionEl) return;
      var action = actionEl.getAttribute('data-gc-action');

      if (action === 'toggle') {
        box.classList.toggle('open');
        if (box.classList.contains('open')) hydrateBox(box);
      } else if (action === 'check') {
        handleCheck(box, actionEl);
      } else if (action === 'speak-mine') {
        var ta = box.querySelector('.p2-gc-textarea');
        speakSafe(ta ? ta.value : '');
      } else if (action === 'speak-corrected') {
        var ct = box.querySelector('.p2-gc-corrected-text');
        speakSafe(ct ? ct.textContent : '');
      } else if (action === 'clear') {
        var entryId = box.getAttribute('data-gc-id');
        var ta2 = box.querySelector('.p2-gc-textarea');
        if (ta2) ta2.value = '';
        saveEntry(entryId, { text: '', checkedText: '', result: null });
        hydrateBox(box);
        var st = box.querySelector('.p2-gc-status');
        if (st) st.textContent = 'Đã xóa nháp.';
      }
    });

    global.document.addEventListener('input', function (e) {
      var ta = e.target;
      if (!ta || !ta.classList || !ta.classList.contains('p2-gc-textarea')) return;
      var box = ta.closest('.p2-gc-box');
      if (!box) return;
      var entryId = box.getAttribute('data-gc-id');

      clearTimeout(draftTimers[entryId]);
      draftTimers[entryId] = setTimeout(function () {
        var prev = getEntry(entryId) || {};
        var trimmed = ta.value.trim();
        var nextResult = trimmed ? prev.result : null;
        saveEntry(entryId, { text: ta.value, situation: box.getAttribute('data-gc-situation') || '', result: trimmed ? nextResult : null });
        var pill = box.querySelector('.p2-gc-pill-slot');
        if (pill) pill.innerHTML = renderPillHtml({ text: ta.value, result: trimmed ? nextResult : null });
        var owner = box.querySelector('.p2-gc-owner');
        if (owner) owner.innerHTML = formatOwnerLabel(getIdentity());
        var st = box.querySelector('.p2-gc-status');
        if (st && trimmed) st.textContent = 'Đã tự động lưu nháp.';
      }, 300);
    });
  }

  bindGlobalEvents();

  if (global.document) {
    if (global.document.readyState === 'loading') {
      global.document.addEventListener('DOMContentLoaded', mountAllCards);
    } else {
      mountAllCards();
    }
  }

  global.VstepGrammarChecker = {
    renderBox: renderBox,
    mountAllCards: mountAllCards,
    refreshAll: refreshAll,
    getIdentity: getIdentity,
    _internal: {
      makeStorageKey: makeStorageKey,
      slugify: slugify,
      escHtml: escHtml,
      stripHtml: stripHtml,
      buildPayload: buildPayload,
      renderFrameworkHtml: renderFrameworkHtml,
      renderResultHtml: renderResultHtml
    }
  };
})(typeof window !== 'undefined' ? window : globalThis);
