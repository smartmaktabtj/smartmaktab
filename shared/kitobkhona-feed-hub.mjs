import { smIcon } from './sm-icons.mjs';
import { openKitobkhonaBookModal, resolveKitobkhonaBaseUrl, isHttpRuntime } from './aliya-school-assistant.mjs';

const isRu = () => document.documentElement.lang === 'ru';
const txt = (tg, ru) => (isRu() ? ru : tg);

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, ch => (
    ch === '&' ? '&amp;' : ch === '<' ? '&lt;' : ch === '>' ? '&gt;' : ch === '"' ? '&quot;' : '&#39;'
  ));
}

function ensureNewsModalStyles() {
  if (document.getElementById('smInappNewsBrowserStyles')) return;
  const st = document.createElement('style');
  st.id = 'smInappNewsBrowserStyles';
  st.textContent = `
    .sm-inapp-news-modal {
      position: fixed;
      inset: 0;
      z-index: 2147483500;
      background: #0D1B2A;
      color: #F0EAD6;
      display: flex;
      flex-direction: column;
      font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
    }
    .sm-inapp-news-bar {
      flex: 0 0 auto;
      min-height: 48px;
      padding: 6px 12px;
      background: linear-gradient(180deg, #13253B, #0D1B2A);
      border-bottom: 1px solid rgba(201, 168, 76, 0.28);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }
    .sm-inapp-news-title {
      min-width: 0;
      flex: 1 1 auto;
      display: flex;
      align-items: center;
      gap: 8px;
      font-size: 0.9rem;
      font-weight: 750;
      color: #F0EAD6;
    }
    .sm-inapp-news-title span {
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .sm-inapp-news-dot {
      width: 9px;
      height: 9px;
      border-radius: 50%;
      background: #E8C96D;
      flex: 0 0 9px;
      box-shadow: 0 0 10px rgba(232, 201, 109, 0.65);
    }
    .sm-inapp-news-actions {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      flex: 0 0 auto;
    }
    .sm-inapp-news-btn {
      min-width: 36px;
      height: 36px;
      padding: 0 11px;
      border-radius: 10px;
      border: 1px solid rgba(232, 201, 109, 0.34);
      background: rgba(232, 201, 109, 0.1);
      color: #E8C96D;
      font: inherit;
      font-size: 0.85rem;
      font-weight: 750;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 5px;
      transition: background 0.15s ease, border-color 0.15s ease, transform 0.12s ease;
    }
    .sm-inapp-news-btn:hover {
      background: rgba(232, 201, 109, 0.2);
      border-color: rgba(232, 201, 109, 0.6);
    }
    .sm-inapp-news-btn:active {
      transform: scale(0.96);
    }
    .sm-inapp-news-wrap {
      position: relative;
      flex: 1 1 0;
      min-height: 0;
      width: 100%;
      overflow: hidden;
      background: #ffffff;
    }
    .sm-inapp-news-progress {
      position: absolute;
      top: 0;
      left: 0;
      right: 0;
      height: 3px;
      z-index: 4;
      background: rgba(13, 27, 42, 0.22);
      overflow: hidden;
    }
    .sm-inapp-news-progress-fill {
      width: 42%;
      height: 100%;
      background: linear-gradient(90deg, #1fa463, #E8C96D, #d01f2f);
      animation: smNewsBarSlide 1.15s ease-in-out infinite;
    }
    @keyframes smNewsBarSlide {
      0% { transform: translateX(-100%); }
      100% { transform: translateX(250%); }
    }
    .sm-inapp-news-frame {
      width: 100%;
      height: 100%;
      border: 0;
      display: block;
      background: #ffffff;
      transform-origin: 0 0;
    }
    .sm-inapp-news-offline {
      position: absolute;
      inset: 0;
      z-index: 5;
      background: #0D1B2A;
      color: #F0EAD6;
      display: none;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 12px;
      padding: 24px;
      text-align: center;
    }
    .sm-inapp-news-offline.is-visible {
      display: flex;
    }
    .sm-inapp-news-offline img {
      max-width: min(320px, 84vw);
      max-height: 190px;
      border-radius: 14px;
      border: 1px solid rgba(232, 201, 109, 0.35);
      object-fit: cover;
    }
    .sm-inapp-news-offline p {
      max-width: 420px;
      margin: 0;
      font-size: 0.86rem;
      line-height: 1.5;
      color: #A8B8CC;
    }
  `;
  document.head.append(st);
}

export function openKitobkhonaNewsModal({ url, title = '', siteId = '' } = {}) {
  let safeUrl = '';
  try {
    const parsed = new URL(String(url || '').trim(), location.href);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    safeUrl = parsed.href;
  } catch {
    return false;
  }

  ensureNewsModalStyles();
  document.getElementById('smInappBrowserModal')?.remove();

  const modal = document.createElement('div');
  modal.id = 'smInappBrowserModal';
  modal.className = 'sm-inapp-news-modal no-print';
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');

  const displayTitle = String(title || txt('Ахбори расмӣ · Китобхона', 'Официальные новости · Китобхона')).trim();
  const siteShot = siteId ? `${resolveKitobkhonaBaseUrl()}/portal/assets/sites/${encodeURIComponent(siteId)}.jpg` : '';

  modal.innerHTML = `
    <div class="sm-inapp-news-bar">
      <div class="sm-inapp-news-title">
        <i class="sm-inapp-news-dot" aria-hidden="true"></i>
        <span>${esc(displayTitle)}</span>
      </div>
      <div class="sm-inapp-news-actions">
        <button type="button" class="sm-inapp-news-btn" data-sm-news-reload title="${esc(txt('Навсозӣ', 'Обновить'))}" aria-label="${esc(txt('Навсозӣ', 'Обновить'))}">⟳</button>
        <button type="button" class="sm-inapp-news-btn" data-sm-news-close title="${esc(txt('Пӯшидан', 'Закрыть'))}">✕ <span>${esc(txt('Пӯшидан', 'Закрыть'))}</span></button>
      </div>
    </div>
    <div class="sm-inapp-news-wrap" data-sm-news-wrap>
      <div class="sm-inapp-news-progress" data-sm-news-progress><div class="sm-inapp-news-progress-fill"></div></div>
      <iframe class="sm-inapp-news-frame" data-sm-news-frame sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals" title="${esc(displayTitle)}"></iframe>
      <div class="sm-inapp-news-offline" data-sm-news-offline>
        <strong>📡 ${esc(txt('Интернет дастрас нест', 'Нет подключения к интернету'))}</strong>
        ${siteShot ? `<img src="${esc(siteShot)}" alt="">` : ''}
        <div><b>${esc(displayTitle)}</b></div>
        <p>${esc(txt('Сомона дар дохили барнома пас аз барқарор шудани пайвасти интернет кушода мешавад.', 'Страница откроется внутри приложения после восстановления подключения к интернету.'))}</p>
        <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:center">
          <button type="button" class="sm-inapp-news-btn" data-sm-news-retry>🔄 ${esc(txt('Дубора кӯшиш', 'Повторить'))}</button>
          <button type="button" class="sm-inapp-news-btn" data-sm-news-close2>✕ ${esc(txt('Баромад', 'Закрыть'))}</button>
        </div>
      </div>
    </div>
  `;

  const frame = modal.querySelector('[data-sm-news-frame]');
  const progress = modal.querySelector('[data-sm-news-progress]');
  const offlinePanel = modal.querySelector('[data-sm-news-offline]');
  const wrap = modal.querySelector('[data-sm-news-wrap]');

  let closed = false;
  const closeModal = () => {
    if (closed) return;
    closed = true;
    document.removeEventListener('keydown', onEsc, true);
    window.removeEventListener('popstate', onPopState);
    try { if (frame) frame.src = 'about:blank'; } catch {}
    modal.remove();
  };
  const onEsc = (ev) => {
    if (ev.key === 'Escape') {
      ev.preventDefault();
      ev.stopPropagation();
      closeModal();
    }
  };
  const onPopState = () => {
    if (document.getElementById('smInappBrowserModal')) closeModal();
  };

  try { history.pushState({ smNewsModalOpen: true }, ''); } catch {}
  document.addEventListener('keydown', onEsc, true);
  window.addEventListener('popstate', onPopState);

  frame.addEventListener('load', () => {
    if (progress) progress.style.display = 'none';
  });

  const reloadFrame = () => {
    if (navigator.onLine === false) {
      offlinePanel?.classList.add('is-visible');
      if (progress) progress.style.display = 'none';
      return;
    }
    offlinePanel?.classList.remove('is-visible');
    if (progress) progress.style.display = 'block';
    frame.src = safeUrl;
  };

  modal.querySelector('[data-sm-news-reload]')?.addEventListener('click', reloadFrame);
  modal.querySelector('[data-sm-news-retry]')?.addEventListener('click', reloadFrame);
  modal.querySelector('[data-sm-news-close]')?.addEventListener('click', closeModal);
  modal.querySelector('[data-sm-news-close2]')?.addEventListener('click', closeModal);

  // Two-finger pinch zoom inside in-app news viewer
  let zoomScale = 1.0;
  let pinchDist = 0;
  wrap?.addEventListener('touchstart', e => {
    if (e.touches.length === 2) {
      pinchDist = Math.hypot(
        e.touches[0].clientX - e.touches[1].clientX,
        e.touches[0].clientY - e.touches[1].clientY,
      );
    }
  }, { passive: true });
  wrap?.addEventListener('touchmove', e => {
    if (e.touches.length === 2 && pinchDist > 0) {
      const dist = Math.hypot(
        e.touches[0].clientX - e.touches[1].clientX,
        e.touches[0].clientY - e.touches[1].clientY,
      );
      const factor = dist / pinchDist;
      if (Math.abs(factor - 1) > 0.04) {
        zoomScale = Math.max(0.65, Math.min(3.0, zoomScale * factor));
        frame.style.transform = `scale(${zoomScale})`;
        frame.style.width = `${100 / zoomScale}%`;
        frame.style.height = `${100 / zoomScale}%`;
        pinchDist = dist;
      }
    }
  }, { passive: true });

  document.body.append(modal);
  reloadFrame();
  return true;
}

let activeBridgeCtx = { orgId: '', activePosition: '', pdfReader: null };
let bridgeInstalled = false;

function ensurePortalMessageBridge() {
  if (bridgeInstalled || typeof window === 'undefined') return;
  bridgeInstalled = true;
  window.addEventListener('message', ev => {
    const data = ev?.data;
    if (!data || typeof data !== 'object') return;
    if (data.type === 'sm-kitobkhona-open-book') {
      const url = String(data.url || '').trim();
      if (!url) return;
      const book = {
        url,
        title: String(data.title || 'Китоб').trim(),
        cover: String(data.cover || '').trim(),
      };
      if (isHttpRuntime()) {
        openKitobkhonaBookModal(book, {
          orgId: activeBridgeCtx.orgId || '',
          activePosition: activeBridgeCtx.activePosition || '',
        });
      } else if (activeBridgeCtx.pdfReader) {
        activeBridgeCtx.pdfReader.open(book, {});
      }
    } else if (data.type === 'sm-kitobkhona-open-news') {
      const url = String(data.url || '').trim();
      if (!url) return;
      openKitobkhonaNewsModal({
        url,
        title: String(data.title || '').trim(),
        siteId: String(data.siteId || '').trim(),
      });
    }
  });
}

export function mountKitobkhonaHub({ container, orgId = '', activePosition = '', pdfReader = null }) {
  if (!container) return null;

  activeBridgeCtx = { orgId, activePosition, pdfReader };
  ensurePortalMessageBridge();

  const root = document.createElement('div');
  root.className = 'sm-kitobkhona-hub sm-kitobkhona-portal-shell no-print';
  root.id = 'smKitobkhonaHub';

  if (isHttpRuntime()) {
    const portalUrl = `${resolveKitobkhonaBaseUrl()}/portal/index.html`;
    const iframe = document.createElement('iframe');
    iframe.id = 'smKitobkhonaPortalFrame';
    iframe.className = 'sm-kitobkhona-portal-frame';
    iframe.title = txt('Китобхона', 'Китобхона');
    iframe.src = portalUrl;
    iframe.setAttribute('allow', 'autoplay; clipboard-write');
    root.append(iframe);
  } else {
    // Lightweight portable-file fallback (file:// / srcdoc shell)
    const fallback = document.createElement('div');
    fallback.className = 'sm-kitobkhona-offline-placeholder';
    fallback.innerHTML = `
      <div style="display:flex;align-items:center;gap:8px;font-weight:800;font-size:.96rem">
        ${smIcon('bookOpen', 18)}
        <span>Китобхона · Манбаи дониш</span>
      </div>
      <p class="small" style="margin:6px 0 0">
        ${esc(txt('Дар реҷаи веб ва барномаи SmartMaktab ҳамаи бахшҳои «Китобхона», «Хабарҳои Президент», «Ахбори расмӣ» ва озмунҳо фаъоланд.', 'В веб-версии и приложении SmartMaktab доступны все разделы «Китобхона», «Новости Президента», «Официальные новости» и конкурсы.'))}
      </p>
    `;
    root.append(fallback);
  }

  container.replaceChildren(root);
  return { root };
}
