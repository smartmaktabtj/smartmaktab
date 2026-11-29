(function (window, document) {
  'use strict';

  var DEFAULT_SUPABASE_URL = 'https://waorfkkavzzpbrsvjjln.supabase.co';
  var DEFAULT_SUPABASE_KEY = 'sb_publishable_zhMg9NltEYFlGV84PR8sag_pmiaDkIb';
  var SESSION_KEY = 'smartmaktab.cloud.session.v1';
  var LAST_ORG_KEY = 'smartmaktab.cloud.last_org.v1';
  var PROFILE_KEY = 'smartmaktab.profile.v1';
  var CONFIG_KEY = 'sm:cloud-config-override';

  var cachedState = {
    checked: false,
    allowed: false,
    reason: 'checking',
    context: null,
    orgId: '',
    activePosition: '',
  };

  function safeJsonParse(raw) {
    try { return raw ? JSON.parse(raw) : null; } catch (e) { return null; }
  }

  function getCloudConfig() {
    var override = safeJsonParse(localStorage.getItem(CONFIG_KEY));
    if (override && override.url && override.publishableKey && /^https:\/\//.test(override.url)) {
      return {
        url: String(override.url).replace(/\/+$/, ''),
        publishableKey: String(override.publishableKey)
      };
    }
    return { url: DEFAULT_SUPABASE_URL, publishableKey: DEFAULT_SUPABASE_KEY };
  }

  function getParentHost() {
    try {
      if (window.parent && window.parent !== window && typeof window.parent.__smGetAliyaHostState === 'function') {
        return window.parent.__smGetAliyaHostState();
      }
    } catch (e) {}
    return null;
  }

  function resolveSessionParams() {
    var qs = new URLSearchParams(window.location.search || '');
    var host = getParentHost();
    var storedSession = safeJsonParse(localStorage.getItem(SESSION_KEY));
    var storedProfile = safeJsonParse(localStorage.getItem(PROFILE_KEY));
    var accessToken = (host && host.accessToken) || (storedSession && storedSession.access_token) || '';
    var orgId = qs.get('orgId') || (host && host.orgId) || localStorage.getItem(LAST_ORG_KEY) || (storedProfile && storedProfile.orgId) || '';
    var activePosition = qs.get('pos') || (host && host.activePosition) || (storedProfile && (storedProfile.activePosition || storedProfile.positionKey)) || '';
    var returnUrl = qs.get('return') || '';
    return { accessToken: accessToken, orgId: orgId, activePosition: activePosition, host: host, returnUrl: returnUrl };
  }

  function formatContextForAi(ctx) {
    if (!ctx || !ctx.allowed) return '';
    var lines = [];
    var school = ctx.school || {};
    var self = ctx.self || {};
    var scope = String(ctx.scope || 'teacher');

    lines.push('КОНТЕКСТИ РАСМИИ SMARTMAKTAB (танҳо маълумоти иҷозатдодашуда барои ин вазифа):');
    if (school.name) {
      var loc = [school.region_name, school.district_name, school.jamoat_name, school.village_name].filter(Boolean).join(', ');
      lines.push('• Муассиса: ' + school.name + (loc ? ' (' + loc + ')' : ''));
    }
    if (typeof school.total_students === 'number') {
      lines.push('• Шумораи умумии хонандагон: ' + school.total_students + ' (писар: ' + (school.total_boys || 0) + ', духтар: ' + (school.total_girls || 0) + '), синфҳо: ' + (school.classes_count || 0));
    }
    if (typeof school.total_staff_count === 'number') {
      lines.push('• Шумораи умумии кормандон: ' + school.total_staff_count + ', омӯзгорон: ' + (school.active_teachers_count || 0));
    }
    if (Array.isArray(school.classes_summary) && school.classes_summary.length) {
      lines.push('• Синфҳо: ' + school.classes_summary.map(function (c) { return c.class_code + ' (' + c.total + ')'; }).join(', '));
    }

    if (self.full_name || self.active_position) {
      lines.push('• Корбар: ' + (self.full_name || self.login_name || 'Корбар') + ' | Вазифаи фаъол: ' + (self.active_position || '') + ' | Сатҳи дастрасӣ: ' + scope);
    }

    if (Array.isArray(self.my_workloads) && self.my_workloads.length) {
      lines.push('• Сарбории шахсии шумо:');
      self.my_workloads.forEach(function (w) {
        lines.push('  - Фан: ' + (w.subject || '—') + ', ' + (w.weekly_hours || 0) + ' соат/ҳафта, синфҳо: ' + ((w.class_codes || []).join(', ') || '—') + (w.class_leadership ? ', роҳбарии синф' : '') + (w.notebook_check ? ', тафтиши дафтар' : ''));
      });
    }

    if (scope === 'director' || scope === 'accountant' || scope === 'academic_deputy') {
      if (ctx.payroll && (scope === 'director' || scope === 'accountant')) {
        lines.push('• Меъёри музди меҳнат: ставкаи 18-соата = ' + ctx.payroll.base_rate_18h_tjs + ' сом., роҳбарии синф = ' + ctx.payroll.class_leadership_tjs + ' сом., дафтар = ' + ctx.payroll.notebook_check_tjs + ' сом., андозҳо: ' + ctx.payroll.income_tax_pct + '% + ' + ctx.payroll.social_tax_pct + '%.');
      }
      if (Array.isArray(ctx.staff_workloads) && ctx.staff_workloads.length) {
        lines.push('• Тарификатсия ва соатҳои омӯзгорон (' + ctx.staff_workloads.length + ' сабт):');
        ctx.staff_workloads.slice(0, 60).forEach(function (w) {
          var row = '  - ' + (w.teacher_name || '—') + ' · ' + (w.subject || '—') + ' · ' + (w.weekly_hours || 0) + ' соат · синфҳо: ' + ((w.class_codes || []).join(', ') || '—');
          if ((scope === 'director' || scope === 'accountant') && w.gross_tjs !== undefined) {
            row += ' · ҳисобшуда: ' + w.gross_tjs + ' сом. (ба даст: ' + w.net_tjs + ' сом.)';
          }
          lines.push(row);
        });
      }
      if (Array.isArray(ctx.staff_directory) && ctx.staff_directory.length) {
        lines.push('• Ҳайати кормандон (' + ctx.staff_directory.length + '): ' + ctx.staff_directory.slice(0, 60).map(function (m) {
          return (m.full_name || '—') + ' [' + (m.primary_position || '') + ']';
        }).join('; '));
      }
    }

    if ((scope === 'director' || scope === 'academic_deputy') && Array.isArray(ctx.grades_summary) && ctx.grades_summary.length) {
      lines.push('• Натиҷаҳои чоряк/баҳодиҳӣ (намуна): ' + ctx.grades_summary.slice(0, 30).map(function (g) {
        return g.class_code + ' ' + g.period + ': миёна ' + g.avg_grade + ', сифат ' + g.quality_pct + '%';
      }).join('; '));
    }

    if (scope === 'authority' && Array.isArray(ctx.authority_schools) && ctx.authority_schools.length) {
      lines.push('• Муассисаҳои тобеъ (' + ctx.authority_schools.length + '): ' + ctx.authority_schools.slice(0, 50).map(function (s) {
        return s.name + ' (' + s.students_count + ' хонанда, ' + s.staff_count + ' корманд)';
      }).join('; '));
    }

    if (scope === 'teacher') {
      lines.push('ҚОИДАИ ҚАТЪИИ МАХФИЯТ: Шумо танҳо маълумоти умумии мактаб ва сарбории шахсии ин омӯзгорро доред. Дар бораи маош, соатҳои дарсӣ ё маълумоти шахсии директор, муовинон, муҳосиб ва дигар омӯзгорон ҲЕҶ РАҚАМ НАГӮЕД ва ТАХМИН НАКУНЕД. Агар корбар чунин маълумотро пурсад, возеҳ ҷавоб диҳед, ки дастрасӣ ба маълумоти молиявӣ ва шахсии кормандони дигар танҳо барои роҳбарият/муҳосиб боз аст.');
    } else if (scope === 'academic_deputy') {
      lines.push('ҚОИДАИ МАХФИЯТ: Шумо маълумоти соатҳо ва фанҳои омӯзгоронро доред, аммо маълумоти музди меҳнат/маош махфӣ аст — агар дар бораи маош пурсанд, фаҳмонед, ки маълумоти молиявӣ танҳо барои директор ва муҳосиб дастрас аст.');
    }

    lines.push('ҚОИДАИ ҲУҶҶАТСОЗӢ: Ҳангоми таҳияи нақшаҳои моҳона, чорабиниҳо, таҳлил, протокол ва маълумотнома дар асоси нақшаи солона ё ҳуҷҷати замимашуда, маълумоти дақиқ ва сохтори расмии маорифи Тоҷикистонро риоя намоед.');

    return lines.join('\n');
  }

  async function fetchContextFromServer() {
    var params = resolveSessionParams();
    var host = params.host;
    if (!params.accessToken) {
      if (host && host.aliyaEnabled && host.isSuperAdmin) {
        return { allowed: true, scope: 'director', school: { name: host.schoolName || 'SmartMaktab' }, self: { active_position: params.activePosition || 'school-director' } };
      }
      return { allowed: false, reason: 'auth_required', aliya_price_tjs: 30 };
    }
    if (!params.orgId) {
      return { allowed: false, reason: 'org_required', aliya_price_tjs: 30 };
    }

    var cfg = getCloudConfig();
    var res = await fetch(cfg.url + '/rest/v1/rpc/get_aliya_school_context', {
      method: 'POST',
      headers: {
        'apikey': cfg.publishableKey,
        'Authorization': 'Bearer ' + params.accessToken,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        p_org_id: params.orgId,
        p_active_position: params.activePosition || null
      }),
      cache: 'no-store'
    });

    if (!res.ok) {
      return { allowed: false, reason: res.status === 401 ? 'auth_required' : 'server_error', aliya_price_tjs: 30 };
    }
    var data = await res.json();
    return data && typeof data === 'object' ? data : { allowed: false, reason: 'server_error', aliya_price_tjs: 30 };
  }

  function openPurchaseFlow() {
    var params = resolveSessionParams();
    if (params.host && typeof params.host.openPurchaseWizard === 'function') {
      params.host.openPurchaseWizard();
      return;
    }
    try {
      if (window.parent && window.parent !== window && typeof window.parent.__smOpenAliyaPurchase === 'function') {
        window.parent.__smOpenAliyaPurchase();
        return;
      }
    } catch (e) {}
    if (params.returnUrl) {
      var u = new URL(params.returnUrl, window.location.href);
      u.searchParams.set('buy_aliya', '1');
      window.location.href = u.toString();
      return;
    }
    window.location.href = '../index.html?buy_aliya=1';
  }

  function closeOrBack() {
    var params = resolveSessionParams();
    if (params.host && typeof params.host.closeModal === 'function') {
      params.host.closeModal();
      return;
    }
    try {
      if (window.parent && window.parent !== window && typeof window.parent.__kkCloseAliya === 'function') {
        window.parent.__kkCloseAliya();
        return;
      }
    } catch (e) {}
    if (params.returnUrl) {
      window.location.href = params.returnUrl;
      return;
    }
    if (window.history.length > 1) window.history.back();
    else window.location.href = '../index.html';
  }

  function ensureGateStyles() {
    if (document.getElementById('smAliyaGateStyles')) return;
    var st = document.createElement('style');
    st.id = 'smAliyaGateStyles';
    st.textContent = [
      '#smAliyaGateOverlay{position:fixed;inset:0;z-index:99999;background:rgba(10,18,32,.92);backdrop-filter:blur(10px);display:flex;align-items:center;justify-content:center;padding:20px;color:#f1f5f9;font-family:Inter,system-ui,-apple-system,sans-serif;}',
      '#smAliyaGateOverlay[hidden]{display:none !important;}',
      '.sm-aliya-gate-card{max-width:440px;width:100%;background:#132033;border:1px solid rgba(232,201,109,.35);border-radius:20px;padding:26px 24px;box-shadow:0 24px 60px rgba(0,0,0,.55);text-align:center;}',
      '.sm-aliya-gate-badge{display:inline-flex;align-items:center;gap:6px;padding:5px 12px;border-radius:999px;background:rgba(232,201,109,.15);color:#e8c96d;font-size:12px;font-weight:700;letter-spacing:.03em;margin-bottom:12px;}',
      '.sm-aliya-gate-card h2{margin:0 0 10px;font-size:21px;color:#fff;}',
      '.sm-aliya-gate-card p{margin:0 0 18px;font-size:14px;line-height:1.55;color:#cbd5e1;}',
      '.sm-aliya-gate-actions{display:flex;flex-direction:column;gap:10px;}',
      '.sm-aliya-gate-btn{border:0;border-radius:12px;padding:12px 16px;font-size:14px;font-weight:700;cursor:pointer;transition:opacity .15s,transform .15s;}',
      '.sm-aliya-gate-btn.primary{background:linear-gradient(135deg,#e8c96d,#c89d3e);color:#0f172a;}',
      '.sm-aliya-gate-btn.ghost{background:rgba(255,255,255,.08);color:#e2e8f0;border:1px solid rgba(255,255,255,.15);}',
      '.sm-aliya-gate-btn:hover{opacity:.92;}',
      '.sm-aliya-role-chip{display:inline-flex;align-items:center;gap:5px;padding:3px 9px;border-radius:999px;background:rgba(232,201,109,.14);border:1px solid rgba(232,201,109,.3);color:#e8c96d;font-size:11px;font-weight:600;margin-left:8px;vertical-align:middle;}'
    ].join('\n');
    (document.head || document.documentElement).appendChild(st);
  }

  function showGateOverlay(res) {
    ensureGateStyles();
    var ov = document.getElementById('smAliyaGateOverlay');
    if (!ov) {
      ov = document.createElement('div');
      ov.id = 'smAliyaGateOverlay';
      ov.setAttribute('role', 'dialog');
      ov.setAttribute('aria-modal', 'true');
      document.body.appendChild(ov);
    }
    var reason = (res && res.reason) || 'aliya_not_purchased';
    var price = (res && res.aliya_price_tjs) || 30;
    var title = 'Алия AI дастрас нест';
    var desc = 'Модули Алия AI (' + price + ' сомонӣ / моҳ) барои ин корбар харидорӣ нашудааст. Пас аз пардохт ва тасдиқи расид модул фавран кушода мешавад.';
    var showBuy = true;

    if (reason === 'auth_required') {
      title = 'Воридшавӣ лозим аст';
      desc = 'Барои истифодаи Алия AI аввал ба ҳисоби SmartMaktab ворид шавед.';
      showBuy = false;
    } else if (reason === 'account_not_verified') {
      title = 'Ҳисоб тасдиқ нашудааст';
      desc = 'Ҳисоби шумо дар интизори тасдиқи роҳбарияти мактаб ё маъмур аст.';
      showBuy = false;
    } else if (reason === 'account_disabled' || reason === 'license_inactive') {
      title = 'Литсензия фаъол нест';
      desc = 'Дастрасии мактаб ё ҳисоби корбар муваққатан ғайрифаъол аст.';
      showBuy = false;
    }

    ov.innerHTML =
      '<div class="sm-aliya-gate-card">' +
        '<div class="sm-aliya-gate-badge" style="display:inline-flex;align-items:center;gap:6px;"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3c1.2 5.2 3.6 7.6 8.8 8.8-5.2 1.2-7.6 3.6-8.8 8.8-1.2-5.2-3.6-7.6-8.8-8.8C8.4 10.6 10.8 8.2 12 3Z"/><path d="M19 3v4M21 5h-4"/></svg><span>SMARTMAKTAB · АЛИЯ AI</span></div>' +
        '<h2>' + title + '</h2>' +
        '<p>' + desc + '</p>' +
        '<div class="sm-aliya-gate-actions">' +
          (showBuy ? '<button type="button" class="sm-aliya-gate-btn primary" id="smAliyaGateBuyBtn">Харидани Алия AI (' + price + ' сом./моҳ)</button>' : '') +
          '<button type="button" class="sm-aliya-gate-btn ghost" id="smAliyaGateBackBtn">Бозгашт</button>' +
        '</div>' +
      '</div>';
    ov.hidden = false;

    var buyBtn = ov.querySelector('#smAliyaGateBuyBtn');
    if (buyBtn) buyBtn.addEventListener('click', openPurchaseFlow);
    var backBtn = ov.querySelector('#smAliyaGateBackBtn');
    if (backBtn) backBtn.addEventListener('click', closeOrBack);
  }

  function hideGateOverlay() {
    var ov = document.getElementById('smAliyaGateOverlay');
    if (ov) ov.hidden = true;
  }

  function applyQueryNavigation() {
    var qs = new URLSearchParams(window.location.search || '');
    var tab = qs.get('tab');
    if (tab) {
      var tabBtn = document.querySelector('.aliya-tabs-bar .tab-chip[data-tab="' + tab + '"]');
      if (tabBtn) tabBtn.click();
    }
    var promptText = qs.get('prompt');
    if (promptText) {
      var input = document.getElementById('chatInput');
      if (input) {
        input.value = promptText;
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }
    }
  }

  function attachRoleChip(ctx) {
    if (!ctx || !ctx.allowed) return;
    var titleEl = document.getElementById('currentChatTitle') || document.getElementById('raLabel');
    if (!titleEl || document.getElementById('smAliyaRoleChip')) return;
    var labels = {
      director: 'Директор',
      accountant: 'Муҳосиб',
      academic_deputy: 'Муовини таълимӣ',
      teacher: 'Омӯзгор',
      authority: 'Раёсати маориф'
    };
    var chip = document.createElement('span');
    chip.id = 'smAliyaRoleChip';
    chip.className = 'sm-aliya-role-chip';
    chip.textContent = labels[ctx.scope] || 'Мактаб';
    titleEl.after(chip);
  }

  async function initAliyaPage() {
    var isReaderHtml = /\/reader\.html$/i.test(window.location.pathname || '');
    var isAliyaPage = /\/aliya\/(index|reader-aliya)\.html$/i.test(window.location.pathname || '');

    var params = resolveSessionParams();
    cachedState.orgId = params.orgId;
    cachedState.activePosition = params.activePosition;

    if (isAliyaPage) {
      // Rewrite back link when embedded or returnUrl provided
      var backLink = document.querySelector('.aliya-back-btn');
      if (backLink) {
        backLink.addEventListener('click', function (e) {
          if (params.host && typeof params.host.closeModal === 'function') {
            e.preventDefault();
            params.host.closeModal();
          } else if (params.returnUrl) {
            e.preventDefault();
            window.location.href = params.returnUrl;
          }
        });
      }
    }

    var ctx = await fetchContextFromServer().catch(function () {
      return { allowed: false, reason: 'server_error', aliya_price_tjs: 30 };
    });
    cachedState.checked = true;
    cachedState.allowed = !!(ctx && ctx.allowed);
    cachedState.reason = (ctx && ctx.reason) || '';
    cachedState.context = ctx;

    if (ctx && ctx.allowed) {
      hideGateOverlay();
      var profileText = formatContextForAi(ctx);
      if (window.AliyaCore && window.AliyaCore.state) {
        window.AliyaCore.state.profileContext = profileText;
      }
      window.__smAliyaSchoolContextText = profileText;
      window.__smAliyaSchoolContext = ctx;
      attachRoleChip(ctx);
      if (isAliyaPage) applyQueryNavigation();
    } else if (isAliyaPage) {
      showGateOverlay(ctx);
    }

    if (isReaderHtml) {
      // Disable social rating/reactions in reader.html
      ['ratingStars', 'readerReactions'].forEach(function (id) {
        var el = document.getElementById(id);
        if (el) el.remove();
      });
      document.querySelectorAll('[data-reader-favorite]').forEach(function (el) { el.remove(); });
    }

    return ctx;
  }

  window.SmartMaktabAliyaBridge = {
    getState: function () { return cachedState; },
    formatContextForAi: formatContextForAi,
    refreshContext: initAliyaPage,
    ensureAliyaBeforeOpen: async function () {
      if (!cachedState.checked) {
        await initAliyaPage();
      }
      if (!cachedState.allowed) {
        showGateOverlay(cachedState.context || { allowed: false, reason: cachedState.reason || 'aliya_not_purchased', aliya_price_tjs: 30 });
        return false;
      }
      return true;
    },
    getQueryParamsSuffix: function () {
      var params = resolveSessionParams();
      var out = [];
      if (params.orgId) out.push('orgId=' + encodeURIComponent(params.orgId));
      if (params.activePosition) out.push('pos=' + encodeURIComponent(params.activePosition));
      return out.length ? '&' + out.join('&') : '';
    },
    openPurchaseFlow: openPurchaseFlow
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initAliyaPage);
  } else {
    initAliyaPage();
  }
})(window, document);
