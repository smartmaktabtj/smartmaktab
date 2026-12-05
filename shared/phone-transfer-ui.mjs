// The screen on the phone for a transfer that came from a computer.
//
// Three states, said plainly, because a person has to be able to tell them apart:
//   * the file is refused (wrong code, not intact, not for this account) — nothing is kept;
//   * the file is accepted and the documents wait in the queue — nothing is sent yet;
//   * the documents are sent, and here is the answer file to carry back to the computer.
//
// The sending goes through the same server method the cabinet already uses
// (`sync_local_document_push`), with the account's own session. Nothing here invents a new
// endpoint, and nothing here reports success without the server's answer: the Android side
// (`PcPhoneTransfer.java`) writes the queue and the receipts, and this file only asks it to.
import { getCloudConfig } from './cloud-config.mjs';
import { buildPhoneAnswer, checkPhoneAnswer, normalizeAccessCode, readEnvelope } from './pc-to-phone.mjs';

const bridge = () => globalThis.SmartMaktabPhoneTransfer || globalThis.SmartMaktabNative?.phoneTransfer || null;

export function canReceivePhoneTransfer() {
  return Boolean(bridge());
}

// The account this phone is signed in as. The screen never asks a person to type it: it is read
// from the session, so a file for another account cannot be "made to fit" by typing.
function currentSession(storage) {
  const read = key => {
    try {
      return JSON.parse(storage?.getItem?.(key) || 'null');
    } catch {
      return null;
    }
  };
  const session = read('smartmaktab.cloud.session.v1');
  const profile = read('smartmaktab.profile.v1');
  const userId = session?.user?.id || session?.userId || profile?.userId || null;
  const organizationId = session?.organizationId || profile?.organizationId || null;
  const cabinetId = session?.cabinetId || profile?.cabinetId || null;
  if (!userId || !organizationId || !cabinetId) return null;
  return { userId, organizationId, cabinetId };
}

function texts(lang) {
  if (lang === 'ru') {
    return {
      title: 'Файл с компьютера',
      codeLabel: 'Код с экрана компьютера',
      check: 'Открыть',
      sendButton: 'Отправить в облако',
      sending: 'Отправка в облако…',
      accepted: 'Файл открыт. Документов в очереди: ',
      nothingYet: 'Пока ничего не отправлено.',
      sent: 'Отправлено и подтверждено: ',
      conflict: 'Спорные документы (обе версии сохранены): ',
      waiting: 'Осталось в очереди: ',
      answer: 'Сохранить ответ для компьютера',
      answerSaved: 'Ответ сохранён. Верните его на компьютер.',
      refused: 'Файл не принят: ',
      noSession: 'Сначала войдите в аккаунт на телефоне.',
      reasons: {
        empty: 'файл пуст',
        not_json: 'это не файл передачи',
        unknown_format: 'неизвестный формат файла',
        unknown_version: 'старая версия формата',
        unsupported_cipher: 'неподдерживаемое шифрование',
        weak_kdf: 'файл требует слишком слабого ключа — отклонён',
        invalid_scope: 'в файле нет понятного аккаунта',
        scope_mismatch: 'файл для другого аккаунта, школы или должности',
        invalid_code: 'код введён неверно',
        damaged: 'файл повреждён',
        cannot_open: 'код не подходит или файл изменён',
        too_many_attempts: 'слишком много неверных кодов — файл заблокирован',
        no_documents: 'в файле нет документов',
        invalid_document: 'документ в файле испорчен',
        invalid_hash: 'у документа нет правильной подписи текста',
        too_large: 'файл слишком большой',
        document_too_large: 'документ слишком большой',
        too_many_documents: 'в файле слишком много документов',
        duplicate_document_id: 'в файле два документа с одним номером',
        conflict_pending: 'на телефоне уже есть неразрешённый спор по этому документу — сначала сохраните ответ для компьютера',
        no_account: 'на телефоне не выбран аккаунт',
      },
      sendFailed: 'Отправить не удалось, документы остались в очереди: ',
    };
  }
  return {
    title: 'Файл аз компютер',
    codeLabel: 'Рамз аз экрани компютер',
    check: 'Кушодан',
    sendButton: 'Ба абр фиристодан',
    sending: 'Фиристодан ба абр…',
    accepted: 'Файл кушода шуд. Ҳуҷҷатҳо дар навбат: ',
    nothingYet: 'Ҳоло ҳеҷ чиз фиристода нашуд.',
    sent: 'Фиристода ва тасдиқ шуд: ',
    conflict: 'Ҳуҷҷатҳои баҳснок (ҳар ду нусха нигоҳ дошта шуд): ',
    waiting: 'Дар навбат монд: ',
    answer: 'Ҷавобро барои компютер нигоҳ доштан',
    answerSaved: 'Ҷавоб нигоҳ дошта шуд. Онро ба компютер баргардонед.',
    refused: 'Файл қабул нашуд: ',
    noSession: 'Аввал дар телефон ба аккаунт дароед.',
    reasons: {
      empty: 'файл холӣ аст',
      not_json: 'ин файли интиқол нест',
      unknown_format: 'формати файл номаълум аст',
      unknown_version: 'нусхаи кӯҳнаи формат',
      unsupported_cipher: 'рамзгузории дастгиринашаванда',
      weak_kdf: 'файл калиди хеле заиф талаб мекунад — рад шуд',
      invalid_scope: 'дар файл аккаунти фаҳмо нест',
      scope_mismatch: 'файл барои аккаунт, мактаб ё вазифаи дигар аст',
      invalid_code: 'рамз нодуруст навишта шуд',
      damaged: 'файл вайрон шудааст',
      cannot_open: 'рамз мувофиқ нест ё файл тағйир ёфтааст',
      too_many_attempts: 'рамзҳои нодуруст хеле зиёданд — файл баста шуд',
      no_documents: 'дар файл ҳуҷҷат нест',
      invalid_document: 'ҳуҷҷати дар файл буда вайрон аст',
      invalid_hash: 'ҳуҷҷат имзои дурусти матн надорад',
      too_large: 'файл хеле калон аст',
      document_too_large: 'ҳуҷҷат хеле калон аст',
      too_many_documents: 'дар файл ҳуҷҷатҳо хеле зиёданд',
      duplicate_document_id: 'дар файл ду ҳуҷҷат бо як рақам ҳастанд',
      conflict_pending: 'дар телефон аллакай баҳси ҳалнашудаи ин ҳуҷҷат ҳаст — аввал ҷавобро барои компютер нигоҳ доред',
      no_account: 'дар телефон аккаунт интихоб нашудааст',
    },
    sendFailed: 'Фиристодан нашуд, ҳуҷҷатҳо дар навбат монданд: ',
  };
}

// What the Android side needs to send: the address and the publishable key of the project, and
// the session token. Only the token is a secret, and it stays in the native side.
function transportConfig(storage) {
  const cfg = getCloudConfig(storage);
  const session = (() => {
    try {
      return JSON.parse(storage?.getItem?.('smartmaktab.cloud.session.v1') || 'null');
    } catch {
      return null;
    }
  })();
  const accessToken = session?.access_token || session?.accessToken || null;
  if (!cfg?.url || !cfg?.anonKey || !accessToken) return null;
  return { url: cfg.url, publishableKey: cfg.anonKey, accessToken };
}

export function mountPhoneTransferScreen({ document: doc = globalThis.document, storage = globalThis.localStorage, lang = 'tg', host = null } = {}) {
  if (!doc) return null;
  const t = texts(lang);
  const native = bridge();
  const session = currentSession(storage);
  if (!doc.getElementById('smPhoneTransferCss')) {
    const style = doc.createElement('style');
    style.id = 'smPhoneTransferCss';
    style.textContent = `
.sm-phone-transfer{max-width:520px;margin:16px auto;padding:16px 18px;border:1px solid #c8ddd1;border-radius:14px;background:#fff;color:#152e24;font:14px/1.45 system-ui,sans-serif}
.sm-phone-transfer h3{margin:0 0 10px;font-size:16px}
.sm-phone-transfer-code-label{display:block;font-size:12px;color:#4b6358;margin-bottom:4px}
.sm-phone-transfer-code{width:100%;box-sizing:border-box;font:600 20px/1.3 ui-monospace,Consolas,monospace;letter-spacing:.12em;text-align:center;padding:10px;border:1px solid #9dbfb2;border-radius:10px;text-transform:uppercase}
.sm-phone-transfer-actions{display:flex;gap:8px;flex-wrap:wrap;margin:10px 0}
.sm-phone-transfer-actions button{flex:1 1 140px;padding:10px 12px;border-radius:10px;border:1px solid #0f6248;background:#0f6248;color:#fff;font-weight:600;cursor:pointer}
.sm-phone-transfer-actions button[hidden]{display:none}
.sm-phone-transfer-actions button:disabled{opacity:.6;cursor:progress}
.sm-phone-transfer-note{margin:0;color:#354a41;min-height:1.4em}`;
    (doc.head || doc.documentElement).appendChild(style);
  }
  const root = doc.createElement('section');
  root.className = 'sm-phone-transfer';
  root.id = 'smPhoneTransfer';
  root.innerHTML = `
    <h3>${escapeText(t.title)}</h3>
    <label class="sm-phone-transfer-code-label" for="smPhoneTransferCode">${escapeText(t.codeLabel)}</label>
    <input id="smPhoneTransferCode" class="sm-phone-transfer-code" inputmode="text" autocomplete="off" spellcheck="false" maxlength="13" />
    <div class="sm-phone-transfer-actions">
      <button type="button" id="smPhoneTransferCheck">${escapeText(t.check)}</button>
      <button type="button" id="smPhoneTransferSend" hidden>${escapeText(t.sendButton)}</button>
      <button type="button" id="smPhoneTransferAnswer" hidden>${escapeText(t.answer)}</button>
    </div>
    <p class="sm-phone-transfer-note" id="smPhoneTransferNote" role="status"></p>
  `;
  (host || doc.body).appendChild(root);
  const codeInput = root.querySelector('#smPhoneTransferCode');
  const checkButton = root.querySelector('#smPhoneTransferCheck');
  const sendButton = root.querySelector('#smPhoneTransferSend');
  const answerButton = root.querySelector('#smPhoneTransferAnswer');
  const note = root.querySelector('#smPhoneTransferNote');
  let opened = null;
  let lastTransferId = '';
  let answerText = null;
  const wrongAttempts = new Map();

  const say = text => { note.textContent = text; };
  const reason = code => t.reasons[code] || code || '';
  const adoptAnswer = (rawAnswer, fallback) => {
    if (rawAnswer && typeof rawAnswer === 'object') {
      const text = JSON.stringify(rawAnswer);
      const checked = checkPhoneAnswer(text, { scope: session });
      if (checked.ok && (checked.answer.accepted.length > 0 || (Array.isArray(checked.answer.refused) && checked.answer.refused.length > 0))) {
        answerText = text;
        answerButton.hidden = false;
        if (checked.transferId) lastTransferId = checked.transferId;
        return true;
      }
    }
    if (fallback) {
      const built = buildPhoneAnswer(fallback);
      if (built.ok) {
        answerText = built.json;
        answerButton.hidden = false;
        return true;
      }
    }
    return false;
  };

  if (native && session && typeof native.pendingStatus === 'function') {
    try {
      const pendingState = JSON.parse(native.pendingStatus(JSON.stringify(session)));
      if (pendingState?.ok) {
        if (pendingState.transferId) lastTransferId = String(pendingState.transferId);
        if ((pendingState.pending ?? 0) > 0) {
          sendButton.hidden = false;
          say(`${t.waiting}${pendingState.pending}`);
        }
        adoptAnswer(pendingState.answer, null);
      }
    } catch {}
  }

  // One action per button, so the test can drive the screen exactly as a person does.
  async function runCheck() {
    if (!native) {
      say(t.refused + (t.reasons.unsupported_cipher || ''));
      return { ok: false, reason: 'unavailable' };
    }
    if (!session) {
      say(t.noSession);
      return { ok: false, reason: 'no_session' };
    }
    const code = normalizeAccessCode(codeInput.value);
    if (!code) {
      say(t.refused + reason('invalid_code'));
      return { ok: false, reason: 'invalid_code' };
    }
    let raw;
    try {
      raw = await native.pickTransferFile();
    } catch (error) {
      say(t.refused + String(error?.message || error).slice(0, 120));
      return { ok: false, reason: 'unreadable' };
    }
    if (!raw) return { ok: false, reason: 'cancelled' };
    let headerTransferId = '';
    try {
      headerTransferId = String(JSON.parse(raw)?.header?.transferId || '');
    } catch {}
    if (headerTransferId && (wrongAttempts.get(headerTransferId) || 0) >= 5) {
      say(t.refused + reason('too_many_attempts'));
      return { ok: false, reason: 'too_many_attempts' };
    }
    // The phone opens the file with its own code path; the browser check here is a second pair of
    // eyes with the same rules, so a file that the interface shows as accepted really opens.
    let checked = null;
    try {
      checked = await readEnvelope(raw, { scope: session, code });
    } catch {
      checked = null;
    }
    if (checked && !checked.ok) {
      if (checked.reason === 'cannot_open' && headerTransferId) {
        wrongAttempts.set(headerTransferId, (wrongAttempts.get(headerTransferId) || 0) + 1);
      }
      say(t.refused + reason(checked.reason));
      return { ok: false, reason: checked.reason };
    }
    let accepted;
    try {
      accepted = JSON.parse(await native.acceptTransferFile(raw, code, JSON.stringify(session)));
    } catch (error) {
      say(t.refused + String(error?.message || error).slice(0, 120));
      return { ok: false, reason: 'error' };
    }
    if (!accepted || accepted.ok !== true) {
      if (accepted?.reason === 'cannot_open' && headerTransferId) {
        wrongAttempts.set(headerTransferId, (wrongAttempts.get(headerTransferId) || 0) + 1);
      }
      say(t.refused + reason(accepted?.reason));
      return { ok: false, reason: accepted?.reason || 'refused' };
    }
    if (headerTransferId) wrongAttempts.delete(headerTransferId);
    opened = accepted;
    if (accepted.transferId) lastTransferId = String(accepted.transferId);
    say(`${t.accepted}${accepted.queued ?? accepted.documents ?? 0}`);
    sendButton.hidden = false;
    answerButton.hidden = true;
    codeInput.value = '';
    return accepted;
  }

  async function runSend() {
    if (!native || !session) return { ok: false, reason: 'no_session' };
    say(t.sending);
    sendButton.disabled = true;
    try {
      const config = transportConfig(storage);
      const result = JSON.parse(await native.sendPending(JSON.stringify(session), JSON.stringify(config || {})));
      const sentText = `${t.sent}${result.sent ?? 0}`;
      const parts = [sentText];
      if (result.conflicts) parts.push(`${t.conflict}${result.conflicts}`);
      if (result.remaining) parts.push(`${t.waiting}${result.remaining}`);
      if (result.failed && result.lastError) parts.push(`${t.sendFailed}${result.lastError}`);
      say(parts.join(' · '));
      const transferId = opened?.transferId || result.transferId || lastTransferId || '';
      if (transferId) lastTransferId = String(transferId);
      adoptAnswer(result.answer, ((result.sent ?? 0) > 0 || (result.conflicts ?? 0) > 0)
        ? {
            scope: session,
            transferId,
            accepted: result.receipts || [],
            refused: result.refusals || [],
          }
        : null);
      if ((result.remaining ?? 0) === 0 && ((result.sent ?? 0) > 0 || (result.conflicts ?? 0) > 0)) {
        sendButton.hidden = true;
      }
      return result;
    } catch (error) {
      say(`${t.sendFailed}${String(error?.message || error).slice(0, 120)}`);
      return { ok: false, reason: 'error' };
    } finally {
      sendButton.disabled = false;
    }
  }

  checkButton.addEventListener('click', () => { void runCheck(); });
  sendButton.addEventListener('click', () => { void runSend(); });

  async function runSaveAnswer() {
    if (!native || !answerText) return { ok: false, reason: 'nothing_to_save' };
    const safeId = (opened?.transferId || lastTransferId || 'transfer').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 24) || 'transfer';
    try {
      await native.saveAnswerFile(answerText, `smartmaktab-answer-${safeId}.json`);
      say(t.answerSaved);
      return { ok: true, answer: answerText };
    } catch (error) {
      say(String(error?.message || error).slice(0, 120));
      return { ok: false, reason: 'save_failed' };
    }
  }

  answerButton.addEventListener('click', () => {
    // The browser cannot save a file the way the phone can; the test reads the answer instead.
    if (!native) {
      say(t.answerSaved);
      return;
    }
    void runSaveAnswer();
  });

  return Object.freeze({
    element: root,
    // The same actions the buttons run, for a test that has already chosen the file.
    acceptFile(code) {
      codeInput.value = code;
      return runCheck();
    },
    send: runSend,
    saveAnswer: runSaveAnswer,
    get answer() { return answerText; },
    get note() { return note.textContent; },
    destroy() { root.remove(); },
  });
}

function escapeText(value) {
  return String(value).replace(/[&<>"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[char]));
}
