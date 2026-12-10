/* SmartMaktab <-> Kitobkhona Portal Bridge
   1. Hides standalone Kitobkhona navigation/splash/foreign profile/notifications.
   2. Routes every book open to SmartMaktab's integrated reader modal (openKitobkhonaBookModal).
   3. Routes every news article & official portal open to SmartMaktab's full-screen in-app news viewer. */
(function () {
  'use strict';

  var GOV_DOMAINS = [
    { id: 'president', domain: 'president.tj', name: 'Президенти ҶТ' },
    { id: 'khovar', domain: 'khovar.tj', name: 'АМИТ «Ховар»' },
    { id: 'maorif', domain: 'maorif.tj', name: 'Вазорати маориф ва илм' },
    { id: 'kmt', domain: 'kmt.tj', name: 'Китобхонаи миллӣ' },
    { id: 'mmk', domain: 'mmk.tj', name: 'Маҷлиси миллӣ' },
    { id: 'ntc', domain: 'ntc.tj', name: 'Маркази миллии тестӣ' },
    { id: 'mfa', domain: 'mfa.tj', name: 'Вазорати корҳои хориҷӣ' },
    { id: 'nlt', domain: 'nlt.tj', name: 'Маркази миллии қонунгузорӣ' },
    { id: 'dushanbe', domain: 'dushanbe.tj', name: 'Мақомоти ш. Душанбе' },
    { id: 'khatlon', domain: 'khatlon.tj', name: 'Мақомоти вилояти Хатлон' }
  ];

  function injectPortalStyles() {
    if (document.getElementById('smKitobkhonaPortalCss')) return;
    var st = document.createElement('style');
    st.id = 'smKitobkhonaPortalCss';
    st.textContent = [
      '#startupSplash, .nav-bottom, #topProfileBtn, #notifBtn, #kkUpdateBtn, #offlineBooksHomeSection,',
      '.kk-side, #kkhDesktopNav, #kkhDesktopNavToggle, #mobileNavigation, .mobile-menu-backdrop, .mobile-menu-trigger,',
      'header.new-top-bar-v3, .state-symbols-v3, #symbolModal, #weatherModal, #announcementBannerTop,',
      '.rating-badge, .stars-v3, .bm-v3, .bookmark-badge,',
      '#detailDownloadBtn, #detailShareBtn, #detailBookmarkBtn, #detailCompletedBtn,',
      '#actionFavBtn, #actionReadDoneBtn, #actionShareBtn, #bookRatingBox,',
      '#kk-update-banner, .kk-update-toast { display: none !important; }',
      '.book-foot-v3 { justify-content: flex-end !important; }',
      '.bk-more.is-pinned, .pin-v3.active { color: #8af0b4 !important; border-color: rgba(46,204,113,.5) !important; background: rgba(46,204,113,.16) !important; }',
      '.phone-wrapper { max-width: 100% !important; width: 100% !important; border: none !important; border-radius: 0 !important; box-shadow: none !important; margin: 0 !important; }',
      '.app-container, .page, .topbar { max-width: 100% !important; width: 100% !important; }',
      'main.main-content, .content-wrapper { padding-top: 8px !important; padding-bottom: 18px !important; }',
      '.home-jumpbar {',
      '  display: grid !important;',
      '  grid-template-columns: repeat(2, minmax(0, 1fr)) !important;',
      '  gap: 6px !important;',
      '  margin: 0 0 9px !important;',
      '}',
      // Keep the supplied two-by-two navigation even in a wide cabinet frame.
      'html:has(.home-jumpbar), body:has(.home-jumpbar), .phone-wrapper:has(.home-jumpbar) { background: #132330 !important; }',
      'main.main-content { padding: 12px !important; }',
      '.hero-v3 { border: 1px solid #2c4251 !important; border-radius: 14px !important; height: 172px !important; min-height: 172px !important; margin-bottom: 10px !important; }',
      '.hero-v3-inner { height: 100% !important; }',
      '.home-jumpbar button {',
      '  min-height: 36px !important;',
      '  padding: 6px 8px !important;',
      '  font-size: 11.5px !important;',
      '  font-weight: 700 !important;',
      '  white-space: nowrap !important;',
      '  overflow: hidden !important;',
      '  text-overflow: ellipsis !important;',
      '}',
      '.home-jumpbar button[data-home-catalog="1"] {',
      '  background: linear-gradient(135deg, rgba(232,201,109,.24), rgba(201,168,76,.1)) !important;',
      '  border-color: rgba(232,201,109,.55) !important;',
      '  color: #E8C96D !important;',
      '  font-weight: 800 !important;',
      '}',
      'body.light-theme .home-jumpbar button[data-home-catalog="1"] {',
      '  background: linear-gradient(135deg, rgba(37,99,78,.16), rgba(37,99,78,.06)) !important;',
      '  border-color: rgba(37,99,78,.45) !important;',
      '  color: #1b4d3e !important;',
      '}'
    ].join('\n');
    (document.head || document.documentElement).appendChild(st);
  }
  injectPortalStyles();
  function syncHostViewport(){
    try{document.documentElement.dataset.smHostDesktop=String(window.parent!==window && window.parent.innerWidth>960);}catch{document.documentElement.dataset.smHostDesktop='false';}
  }
  syncHostViewport();window.addEventListener('resize',syncHostViewport);
  var readable=document.createElement('style');readable.textContent=`
    html[data-sm-host-desktop="true"] .hero-quote-v3{font-size:16px!important;line-height:1.45!important;display:block!important;-webkit-line-clamp:unset!important;max-height:none!important;overflow:visible!important}
    html[data-sm-host-desktop="true"] .hero-v3-left{max-height:100%;overflow:auto;scrollbar-width:thin}
    html[data-sm-host-desktop="true"] .hero-kicker-v3{font-size:11px!important;line-height:1.4!important}
    html[data-sm-host-desktop="true"] :is(.prez-title,.ozmun-title-v3,.gov-slide-title,.gov-title-v3,.news-title,.news-title-v3){font-size:15px!important;line-height:1.45!important}
    html[data-sm-host-desktop="true"] :is(.prez-meta,.gov-slide-meta,.news-meta,.news-sub,.sec-link-v3){font-size:11px!important}
  `;document.head.append(readable);


  function safeDecodeOnce(val) {
    var s = String(val || '').trim();
    if (!s) return '';
    try { return decodeURIComponent(s); } catch (e) { return s; }
  }

  function normalizeBookTargetUrl(raw) {
    var u = String(raw || '').trim();
    if (!u) return '';
    if (/^(?:https?|file)%3A/i.test(u) || /^tavsiya%2F/i.test(u) || /^books%2F/i.test(u)) {
      u = safeDecodeOnce(u);
    }
    var tavMatch = u.match(/(?:^|\/)tavsiya\/pdf\/([^?#]+)$/i);
    if (tavMatch) {
      var fname = safeDecodeOnce(tavMatch[1]);
      return 'https://raw.githubusercontent.com/sharipovip/kitobkhona/main/tavsiya/pdf/' + encodeURIComponent(fname);
    }
    if (typeof window.canonicalBookUrl === 'function') {
      return window.canonicalBookUrl(u);
    }
    try { return new URL(u, location.href).href; } catch (e) { return u; }
  }

  function smOpenBook(rawUrl, rawName, rawCover) {
    var cleanUrl = normalizeBookTargetUrl(rawUrl);
    if (!cleanUrl) return false;
    var cleanTitle = safeDecodeOnce(rawName) || 'Китоб';
    var cleanCover = safeDecodeOnce(rawCover);
    if (cleanCover && !/^https?:\/\//i.test(cleanCover) && !/^data:/i.test(cleanCover)) {
      try { cleanCover = new URL(cleanCover, location.href).href; } catch (e) {}
    }
    if (window.parent && window.parent !== window) {
      window.parent.postMessage({
        type: 'sm-kitobkhona-open-book',
        url: cleanUrl,
        title: cleanTitle,
        cover: /^data:/i.test(cleanCover) ? '' : cleanCover
      }, '*');
      return true;
    }
    var params = new URLSearchParams();
    params.set('url', cleanUrl);
    params.set('name', cleanTitle);
    if (cleanCover && !/^data:/i.test(cleanCover)) params.set('cover', cleanCover);
    location.href = '../reader.html?' + params.toString();
    return true;
  }

  function resolveGovSite(url, explicitSiteId) {
    if (explicitSiteId) {
      var byId = GOV_DOMAINS.find(function (x) { return x.id === explicitSiteId; });
      if (byId) return byId;
    }
    try {
      var host = new URL(url, location.href).hostname.toLowerCase();
      return GOV_DOMAINS.find(function (x) {
        return host === x.domain || host.endsWith('.' + x.domain);
      }) || null;
    } catch (e) {
      return null;
    }
  }

  function smOpenNews(rawUrl, rawTitle, explicitSiteId) {
    var safeUrl = '';
    try {
      var parsed = new URL(String(rawUrl || '').trim(), location.href);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
      safeUrl = parsed.href;
    } catch (e) {
      return false;
    }
    var gov = resolveGovSite(safeUrl, explicitSiteId);
    if (gov) {
      safeUrl = safeUrl.replace(/^http:\/\//i, 'https://');
    }
    var siteId = explicitSiteId || (gov ? gov.id : '');
    var title = String(rawTitle || (gov ? gov.name : 'Ахбор')).trim();
    if (window.parent && window.parent !== window) {
      window.parent.postMessage({
        type: 'sm-kitobkhona-open-news',
        url: safeUrl,
        title: title,
        siteId: siteId
      }, '*');
      return true;
    }
    return false;
  }

  window.__smPortalOpenBook = smOpenBook;
  window.__smPortalOpenNews = smOpenNews;

  function parseReaderHrefAndOpen(href) {
    var str = String(href || '').trim();
    if (!str) return false;
    try {
      var parsed = new URL(str, location.href);
      if (!/\/reader\.html$/i.test(parsed.pathname)) return false;
      var bookUrl = parsed.searchParams.get('url') || '';
      var bookName = parsed.searchParams.get('name') || 'Китоб';
      var bookCover = parsed.searchParams.get('cover') || '';
      if (!bookUrl) return false;
      return smOpenBook(bookUrl, bookName, bookCover);
    } catch (e) {
      return false;
    }
  }

  function installOverrides() {
    injectPortalStyles();

    window.openReader = function (url, name, cover) {
      smOpenBook(url, name, cover || '');
    };
    window.openBook = function (url, title, cover) {
      if (!url) { location.href = 'kitobho.html'; return; }
      smOpenBook(url, title, cover || '');
    };

    var origMiniBrowser = window.openMiniBrowser;
    window.openMiniBrowser = function (initialUrl, initialTitle, siteId, keepInApp) {
      if (smOpenNews(initialUrl, initialTitle, siteId)) return;
      if (typeof origMiniBrowser === 'function') origMiniBrowser(initialUrl, initialTitle, siteId, true);
    };
    window.openGovernmentSite = function (url, title, siteId) {
      if (smOpenNews(url, title, siteId)) return;
      if (typeof origMiniBrowser === 'function') origMiniBrowser(url, title, siteId, true);
    };
    window.openExternalSite = function (url, title) {
      if (smOpenNews(url, title || 'Сомона', '')) return;
    };
    window.openContestLink = function (url, title) {
      if (smOpenNews(url, title || 'Озмун', '')) return;
    };
    if (typeof window.pbrOpen === 'function') {
      var origPbrOpen = window.pbrOpen;
      window.pbrOpen = function (url) {
        if (smOpenNews(url, 'Президенти ҶТ · president.tj', 'president')) return;
        origPbrOpen(url);
      };
    }

    // Intercept window.open for http(s) news/external links so nothing leaves the app
    if (!window.__smWinOpenPatched) {
      window.__smWinOpenPatched = true;
      var origWinOpen = window.open ? window.open.bind(window) : null;
      window.open = function (url, target, features) {
        var u = String(url || '').trim();
        if (/^https?:\/\//i.test(u)) {
          if (/\.pdf(?:[?#]|$)/i.test(u)) {
            smOpenBook(u, 'Китоб', '');
            return null;
          }
          if (smOpenNews(u, '', '')) return null;
        }
        return origWinOpen ? origWinOpen(url, target, features) : null;
      };
    }

    // Bind quick jumpbar buttons on index.html
    document.querySelectorAll('[data-home-jump]').forEach(function (button) {
      if (button.dataset.smJumpBound === '1') return;
      button.dataset.smJumpBound = '1';
      button.addEventListener('click', function () {
        var id = button.dataset.homeJump;
        var section = document.getElementById(id);
        if (section && section.getClientRects().length) {
          section.scrollIntoView({
            behavior: window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
            block: 'start'
          });
          return;
        }
        if (id === 'prezSection') location.href = 'president.html?cat=news';
        else if (id === 'pesvoSection') location.href = 'kitobho.html?cat=peshvoi_millat';
        else if (typeof window.toast === 'function') window.toast('Ахбор бор мешавад...');
      });
    });

    document.querySelectorAll('[data-home-catalog]').forEach(function (button) {
      if (button.dataset.smCatBound === '1') return;
      button.dataset.smCatBound = '1';
      button.addEventListener('click', function () {
        location.href = 'kitobho.html';
      });
    });
  }

  // Capture-phase click interceptor for <a href="reader.html?...">, [data-open-volume], and external <a target="_blank">
  document.addEventListener('click', function (ev) {
    var volBtn = ev.target && ev.target.closest ? ev.target.closest('[data-open-volume]') : null;
    if (volBtn) {
      var num = volBtn.getAttribute('data-open-volume');
      var sel = num ? document.querySelector('select[data-volume="' + num + '"]') : null;
      var opt = sel && sel.options ? sel.options[sel.selectedIndex] : null;
      var rHref = opt ? opt.getAttribute('data-reader-href') : '';
      if (rHref && parseReaderHrefAndOpen(rHref)) {
        ev.preventDefault();
        ev.stopPropagation();
        return;
      }
    }

    var a = ev.target && ev.target.closest ? ev.target.closest('a[href]') : null;
    if (!a) return;
    var rawHref = a.getAttribute('href') || '';
    if (!rawHref || rawHref.startsWith('#') || rawHref.startsWith('javascript:')) return;

    if (/^(?:\.\/)?reader\.html\b/i.test(rawHref) && parseReaderHrefAndOpen(rawHref)) {
      ev.preventDefault();
      ev.stopPropagation();
      return;
    }

    // Keep external http(s) links inside SmartMaktab's in-app viewer or reader
    if (/^https?:\/\//i.test(rawHref)) {
      if (/\.pdf(?:[?#]|$)/i.test(rawHref)) {
        ev.preventDefault();
        ev.stopPropagation();
        smOpenBook(rawHref, (a.textContent || '').trim() || 'Китоб', '');
        return;
      }
      if (smOpenNews(rawHref, (a.textContent || '').trim() || a.title || '', '')) {
        ev.preventDefault();
        ev.stopPropagation();
      }
    }
  }, true);

  window.smNotifyMyBooksChanged = function () {
    try {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage({ type: 'sm-kitobkhona-mybooks-changed' }, '*');
      }
    } catch (e) {}
  };

  window.addEventListener('message', function (ev) {
    if (!ev || !ev.data || ev.data.type !== 'sm-sync-mybooks') return;
    try {
      if (typeof window.syncMyBookButtons === 'function') window.syncMyBookButtons();
      if (typeof window.renderMyBooks === 'function') window.renderMyBooks();
    } catch (e) {}
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', installOverrides);
  } else {
    installOverrides();
  }
  window.addEventListener('load', installOverrides);
})();
