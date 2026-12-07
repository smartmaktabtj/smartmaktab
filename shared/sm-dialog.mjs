// Centered, accessible in-app dialog modals (replaces native browser prompt/confirm/alert so site URL never leaks).

import { smIcon } from './sm-icons.mjs';

let stylesInjected = false;
let dialogSequence = 0;

function ensureStyles() {
  if (stylesInjected || typeof document === 'undefined') return;
  stylesInjected = true;
  const st = document.createElement('style');
  st.id = 'sm-dialog-styles';
  st.textContent = `
.sm-dlg-backdrop {
  position: fixed;
  inset: 0;
  z-index: 100500;
  display: grid;
  place-items: center;
  padding: 18px;
  background: rgba(12, 26, 20, 0.56);
  backdrop-filter: blur(5px);
  font-family: 'Inter', system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
}
.sm-dlg-card {
  width: min(440px, calc(100vw - 32px));
  background: #ffffff;
  color: #152e24;
  border-radius: 16px;
  border: 1px solid #c7ddd0;
  box-shadow: 0 24px 64px rgba(12, 32, 24, 0.28), 0 4px 14px rgba(12, 32, 24, 0.08);
  padding: 20px 22px 18px;
  display: grid;
  gap: 12px;
  animation: smDlgIn 0.16s cubic-bezier(.2,.75,.2,1);
}
@keyframes smDlgIn {
  from { opacity: 0; transform: translateY(6px) scale(0.98); }
  to { opacity: 1; transform: translateY(0) scale(1); }
}
.sm-dlg-card.night {
  background: #192822;
  color: #edf6f0;
  border-color: #324c40;
  box-shadow: 0 24px 64px rgba(0, 0, 0, 0.5);
}
.sm-dlg-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.sm-dlg-title {
  margin: 0;
  font-size: 1.02rem;
  font-weight: 750;
  line-height: 1.3;
  letter-spacing: -0.01em;
  color: inherit;
}
.sm-dlg-x {
  width: 32px;
  height: 32px;
  border-radius: 9px;
  border: 1px solid transparent;
  background: transparent;
  color: #537063;
  line-height: 1;
  cursor: pointer;
  display: inline-grid;
  place-items: center;
  transition: background-color 0.14s, color 0.14s;
}
.sm-dlg-x:hover { background: rgba(15, 98, 72, 0.1); color: inherit; }
.sm-dlg-card.night .sm-dlg-x { color: #9eb9ab; }
.sm-dlg-card.night .sm-dlg-x:hover { background: rgba(124, 224, 174, 0.14); color: #edf6f0; }
.sm-dlg-msg {
  margin: 0;
  font-size: 0.91rem;
  line-height: 1.5;
  color: #385448;
  white-space: pre-line;
}
.sm-dlg-card.night .sm-dlg-msg { color: #c4d8ce; }
.sm-dlg-field {
  display: grid;
  gap: 6px;
}
.sm-dlg-field label {
  font-size: 0.83rem;
  font-weight: 650;
  color: #466356;
}
.sm-dlg-card.night .sm-dlg-field label { color: #a8c2b5; }
.sm-dlg-input {
  width: 100%;
  box-sizing: border-box;
  border: 1px solid #9ec0ae;
  border-radius: 10px;
  padding: 10px 12px;
  font-size: 0.94rem;
  color: #152e24;
  background: #f6faf7;
  outline: none;
  transition: border-color 0.15s, box-shadow 0.15s, background-color 0.15s;
}
.sm-dlg-input:focus {
  border-color: #0f6248;
  background: #ffffff;
  box-shadow: 0 0 0 3px rgba(15, 98, 72, 0.16);
}
.sm-dlg-card.night .sm-dlg-input {
  background: #131f1a;
  color: #edf6f0;
  border-color: #446355;
}
.sm-dlg-card.night .sm-dlg-input:focus {
  border-color: #7ce0ae;
  box-shadow: 0 0 0 3px rgba(124, 224, 174, 0.18);
}
.sm-dlg-err {
  margin: 0;
  font-size: 0.81rem;
  font-weight: 600;
  color: #dc2626;
  min-height: 1em;
}
.sm-dlg-card.night .sm-dlg-err { color: #fca5a5; }
.sm-dlg-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  flex-wrap: wrap;
  margin-top: 4px;
}
.sm-dlg-btn {
  min-height: 38px;
  padding: 7px 16px;
  border-radius: 10px;
  font-size: 0.88rem;
  font-weight: 700;
  cursor: pointer;
  border: 1px solid #c7ddd0;
  background: #ffffff;
  color: #152e24;
  box-shadow: 0 1px 2px rgba(15, 46, 34, 0.05);
  transition: background-color 0.14s, border-color 0.14s, transform 0.12s;
}
.sm-dlg-btn:hover { background: #eef6f1; border-color: #9dc2af; }
.sm-dlg-btn:active { transform: translateY(1px); }
.sm-dlg-card.night .sm-dlg-btn {
  background: #21352c;
  border-color: #3a594b;
  color: #d7f2e3;
}
.sm-dlg-card.night .sm-dlg-btn:hover { background: #294237; border-color: #547e6a; }
.sm-dlg-btn.primary {
  background: #0f6248;
  border-color: #0f6248;
  color: #ffffff;
  box-shadow: inset 0 1px 0 rgba(255,255,255,0.18), 0 2px 6px rgba(15,98,72,0.24);
}
.sm-dlg-btn.primary:hover { background: #0b4e39; border-color: #0b4e39; }
.sm-dlg-card.night .sm-dlg-btn.primary {
  background: #7ce0ae;
  border-color: #7ce0ae;
  color: #0e251b;
}
.sm-dlg-card.night .sm-dlg-btn.primary:hover { background: #96ecc0; border-color: #96ecc0; }
.sm-dlg-btn.danger {
  background: #dc2626;
  border-color: #dc2626;
  color: #ffffff;
  box-shadow: inset 0 1px 0 rgba(255,255,255,0.18), 0 2px 6px rgba(220,38,38,0.22);
}
.sm-dlg-btn.danger:hover { background: #b91c1c; border-color: #b91c1c; }
.sm-dlg-btn:focus-visible,.sm-dlg-x:focus-visible,.sm-dlg-input:focus-visible { outline: 2px solid #25855a; outline-offset: 2px; }
.sm-dlg-card.night .sm-dlg-btn.danger {
  background: #dc2626;
  border-color: #dc2626;
  color: #ffffff;
}
html.sm-native-android .sm-dlg-backdrop { place-items: end center; padding: 0; }
html.sm-native-android .sm-dlg-card { width: 100%; max-height: 90dvh; overflow: auto; border-radius: 22px 22px 0 0; padding: 22px 18px calc(18px + env(safe-area-inset-bottom,0px)); }
html.sm-native-android .sm-dlg-btn { min-height: 48px; flex: 1 1 120px; }
html.sm-native-android .sm-dlg-x { width: 44px; height: 44px; }
html.sm-native-android .sm-dlg-input { min-height: 48px; font-size: 16px; }
@media print {
  .sm-dlg-backdrop { display: none !important; }
}
`;
  document.head.appendChild(st);
}

function isNightTheme(explicitNight) {
  if (typeof explicitNight === 'boolean') return explicitNight;
  if (typeof document === 'undefined') return false;
  if (document.querySelector('.sm-we-backdrop.night')) return true;
  return document.documentElement.dataset.theme === 'dark';
}

function buildDialog({ title, message, night }) {
  ensureStyles();
  const prevFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const dialogId = `smDialog${++dialogSequence}`;
  const backdrop = document.createElement('div');
  backdrop.className = 'sm-dlg-backdrop';
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.setAttribute('aria-labelledby', `${dialogId}Title`);
  backdrop.tabIndex = -1;

  const card = document.createElement('div');
  card.className = `sm-dlg-card${isNightTheme(night) ? ' night' : ''}`;

  const head = document.createElement('div');
  head.className = 'sm-dlg-head';
  const h = document.createElement('h3');
  h.className = 'sm-dlg-title';
  h.id = `${dialogId}Title`;
  h.textContent = title || 'SmartMaktab';
  const closeX = document.createElement('button');
  closeX.type = 'button';
  closeX.className = 'sm-dlg-x';
  closeX.setAttribute('aria-label', 'Пӯшидан');
  closeX.innerHTML = smIcon('x', 16);
  head.append(h, closeX);
  card.appendChild(head);

  if (message) {
    const p = document.createElement('p');
    p.className = 'sm-dlg-msg';
    p.id = `${dialogId}Description`;
    p.textContent = String(message);
    card.appendChild(p);
    backdrop.setAttribute('aria-describedby', p.id);
  }

  const trapFocus = (event) => {
    if (event.key !== 'Tab') return;
    const focusable = [...card.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])')]
      .filter((element) => element.getClientRects().length > 0);
    if (!focusable.length) {
      event.preventDefault();
      backdrop.focus();
      return;
    }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && (document.activeElement === first || document.activeElement === backdrop)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };
  document.addEventListener('keydown', trapFocus, true);

  backdrop.appendChild(card);
  document.body.appendChild(backdrop);

  function cleanup() {
    document.removeEventListener('keydown', trapFocus, true);
    backdrop.remove();
    if (prevFocus && typeof prevFocus.focus === 'function') {
      try { prevFocus.focus(); } catch {}
    }
  }

  return { backdrop, card, closeX, cleanup };
}

export function smAlert({ title = 'SmartMaktab', message = '', okLabel = 'Хуб', night } = {}) {
  return new Promise((resolve) => {
    const { backdrop, card, closeX, cleanup } = buildDialog({ title, message, night });
    const actions = document.createElement('div');
    actions.className = 'sm-dlg-actions';
    const okBtn = document.createElement('button');
    okBtn.type = 'button';
    okBtn.className = 'sm-dlg-btn primary';
    okBtn.textContent = okLabel;
    actions.appendChild(okBtn);
    card.appendChild(actions);

    const onKey = (e) => {
      if (e.key === 'Escape' || e.key === 'Enter') {
        e.preventDefault();
        done();
      }
    };
    const done = () => {
      document.removeEventListener('keydown', onKey, true);
      cleanup();
      resolve();
    };

    document.addEventListener('keydown', onKey, true);
    okBtn.addEventListener('click', done);
    closeX.addEventListener('click', done);
    backdrop.addEventListener('click', (e) => { if (e.target === backdrop) done(); });
    requestAnimationFrame(() => okBtn.focus());
  });
}

export function smConfirm({
  title = 'Тасдиқ',
  message = '',
  confirmLabel = 'Тасдиқ',
  cancelLabel = 'Бекор',
  danger = false,
  night,
} = {}) {
  return new Promise((resolve) => {
    const { backdrop, card, closeX, cleanup } = buildDialog({ title, message, night });
    const actions = document.createElement('div');
    actions.className = 'sm-dlg-actions';

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'sm-dlg-btn';
    cancelBtn.textContent = cancelLabel;

    const okBtn = document.createElement('button');
    okBtn.type = 'button';
    okBtn.className = `sm-dlg-btn ${danger ? 'danger' : 'primary'}`;
    okBtn.textContent = confirmLabel;

    actions.append(cancelBtn, okBtn);
    card.appendChild(actions);

    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        done(false);
      }
    };
    const done = (val) => {
      document.removeEventListener('keydown', onKey, true);
      cleanup();
      resolve(Boolean(val));
    };

    document.addEventListener('keydown', onKey, true);
    cancelBtn.addEventListener('click', () => done(false));
    closeX.addEventListener('click', () => done(false));
    okBtn.addEventListener('click', () => done(true));
    backdrop.addEventListener('click', (e) => { if (e.target === backdrop) done(false); });
    requestAnimationFrame(() => (danger ? cancelBtn : okBtn).focus());
  });
}

export function smPrompt({
  title = 'Ворид кардан',
  message = '',
  label = '',
  defaultValue = '',
  placeholder = '',
  confirmLabel = 'Сабт',
  cancelLabel = 'Бекор',
  required = true,
  requiredError = 'Майдонро пур кунед.',
  maxLength = 120,
  night,
} = {}) {
  return new Promise((resolve) => {
    const { backdrop, card, closeX, cleanup } = buildDialog({ title, message, night });
    const field = document.createElement('div');
    field.className = 'sm-dlg-field';
    if (label) {
      const lbl = document.createElement('label');
      lbl.textContent = label;
      field.appendChild(lbl);
    }
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'sm-dlg-input';
    input.value = String(defaultValue || '');
    input.placeholder = String(placeholder || '');
    if (maxLength > 0) input.maxLength = maxLength;
    field.appendChild(input);

    input.id = `smDialogInput${dialogSequence}`;
    if (label) {
      input.setAttribute('aria-labelledby', `${input.id}Label`);
      field.querySelector('label').id = `${input.id}Label`;
    }
    if (required) input.setAttribute('aria-required', 'true');

    const err = document.createElement('p');
    err.className = 'sm-dlg-err';
    err.id = `smDialogError${dialogSequence}`;
    input.setAttribute('aria-describedby', err.id);
    err.setAttribute('role', 'status');
    err.setAttribute('aria-live', 'polite');
    card.append(field, err);

    const actions = document.createElement('div');
    actions.className = 'sm-dlg-actions';
    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'sm-dlg-btn';
    cancelBtn.textContent = cancelLabel;
    const okBtn = document.createElement('button');
    okBtn.type = 'button';
    okBtn.className = 'sm-dlg-btn primary';
    okBtn.textContent = confirmLabel;
    actions.append(cancelBtn, okBtn);
    card.appendChild(actions);

    const submit = () => {
      const val = input.value.trim();
      if (required && !val) {
        err.textContent = requiredError;
        input.focus();
        return;
      }
      done(val);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        done(null);
      }
    };
    const done = (val) => {
      document.removeEventListener('keydown', onKey, true);
      cleanup();
      resolve(val);
    };

    document.addEventListener('keydown', onKey, true);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        submit();
      }
    });
    input.addEventListener('input', () => { if (err.textContent) err.textContent = ''; });
    cancelBtn.addEventListener('click', () => done(null));
    closeX.addEventListener('click', () => done(null));
    okBtn.addEventListener('click', submit);
    backdrop.addEventListener('click', (e) => { if (e.target === backdrop) done(null); });
    requestAnimationFrame(() => {
      input.focus();
      input.select();
    });
  });
}
