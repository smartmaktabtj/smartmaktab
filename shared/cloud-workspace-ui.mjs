import { appRoot, clearActiveResume, openCabinetView, persistentStore, storeRestoredSnapshot, viewerContext, flushOfflineOwnershipWrites } from './cabinet-runtime.mjs';
import { createCloudClient } from './cloud-client.mjs';
import { getCloudConfig } from './cloud-config.mjs';
import { cacheVerifiedLicense, clearCachedLicense, detectDeviceKind, getOrCreateDeviceId, mountLicenseGate, readCachedLicenseForUser, evaluateLicenseState } from './license-guard.mjs';
import {
  DEFAULT_PAYMENT_TARIFF,
  compressReceiptImageFile,
  consumePendingSharedReceipt,
  parseReceiptText,
  runClientOcr,
  submitReceiptForVerification,
} from './ocr-receipt.mjs';
import {
  ALIYA_ADDON_PRICE_TJS,
  STORAGE_PACK_DRAFTS,
  STORAGE_PACK_FOLDERS,
  STORAGE_PACK_PRICE_TJS,
  POSITION_CATALOG,
  SUBSCRIPTION_PERIOD_PACKAGES,
  canPositionManageUsers,
  canPositionVerifySchoolStaff,
  computePositionTariffTotal,
  computeSubscriptionPackagePrice,
  formatPositionTitle,
  getCompatibleExtraPositions,
  getPositionsForOrg,
} from './position-catalog.mjs';
import { openWorkspaceView, closeWorkspaceView } from './workspace-view.mjs';
import { smIcon, setBtnLoading } from './sm-icons.mjs';
import { issueOfflineGrantAndBundle, readOfflinePairRequest, saveOfflineFile } from './offline-pairing.mjs';
import { nativeSave } from './native-shell.mjs';
import { bindOfflinePairingActions } from './offline-pairing-ui.mjs';
import { OFFLINE_GRANT_PUBLIC_KEY } from './offline-trust.mjs';

const LAST_ORG_KEY = 'smartmaktab.cloud.last_org.v1';

const providerLabels = {
  amonat: ['Амонатбонк', 'Амонатбанк'],
  dcity: ['Душанбе Сити', 'Душанбе Сити'],
  alif: ['Алиф', 'Алиф'],
  eskhata: ['Эсхата', 'Эсхата'],
  spitamen: ['Спитамен Бонк', 'Спитамен Банк'],
  manual: ['Дигар / дастӣ', 'Другой / вручную'],
};

const roleLabels = {
  school_admin: ['Маъмури муассиса', 'Администратор школы'],
  teacher: ['Омӯзгор / Мутахассис', 'Учитель / Специалист'],
  librarian: ['Китобдор', 'Библиотекарь'],
  district_observer: ['Нозири маориф', 'Инспектор маориф'],
  super_admin: ['Супер-админ', 'Супер-админ'],
};

const copy = {
  trigger: ['Система', 'Система'],
  subscriptionTrigger: ['Обуна', 'Подписка'],
  verifyTrigger: ['Верификатсия', 'Верификация'],
  heading: ['Пайваст ба система, верификатсия ва дастгоҳҳо', 'Подключение к системе, верификация и устройства'],
  headingPayment: ['Обуна ва пардохти тарофа', 'Подписка и оплата тарифа'],
  headingVerify: ['Верификатсияи ҳисоб', 'Верификация аккаунта'],
  note: [
    'Ҳамоҳангсозии маълумот бо пойгоҳи додаҳо, тасдиқи ҳисоб ва идоракунии дастгоҳҳо.',
    'Синхронизация с базой данных, верификация аккаунта и управление устройствами.',
  ],
  notePayment: [
    'Дар ин равзана вазифаҳои интихобшудаи шумо ва маблағи дақиқи тарофа нишон дода мешаванд. Чекро замима намуда тугмаи ирсолро пахш кунед.',
    'Здесь отображаются ваши уже выбранные должности и точная сумма оплаты. Прикрепите чек перевода и нажмите кнопку отправки.',
  ],
  email: ['Логин, телефон ё Email', 'Логин, телефон или Email'],
  password: ['Рамз', 'Пароль'],
  signIn: ['Ворид шудан', 'Войти'],
  signOut: ['Баромадан', 'Выйти'],
  close: ['Пӯшидан', 'Закрыть'],
  signedOut: ['Шумо дар реҷаи офлайн ҳастед.', 'Вы работаете в офлайн-режиме.'],
  signedIn: ['Пайваст ба система фаъол аст.', 'Подключение к системе активно.'],
  orgSelect: ['Муассисаи фаъол дар система', 'Активная организация в системе'],
  noOrg: ['Ягон муассиса ба ин ҳисоб вобаста нашудааст.', 'К этому аккаунту не привязана организация.'],
  checkLicense: ['Тафтиши иҷозатнома', 'Проверить лицензию'],
  licenseLine: ['Ҳолати иҷозатнома', 'Статус лицензии'],
  accessLine: ['Дастрасии шумо', 'Ваш доступ'],
  verifStatusLine: ['Ҳолати верификатсия', 'Статус верификации'],
  syncUp: ['Ҳамоҳангсозӣ бо система', 'Сохранить данные кабинета в систему'],
  syncDown: ['Навсозӣ аз система', 'Загрузить записи из системы'],
  restoreLocal: ['Санҷиши нусхаи пешина', 'Проверить старую копию'],
  restoreUnverified: ['Соҳиби маълумоти нусха тасдиқ нашудааст. Маълумоти ин дастгоҳ ва нусхаи абрӣ тағйир дода нашуданд.', 'Владелец данных копии не подтверждён. Данные на устройстве и облачная копия не изменены.'],
  restoredLocal: ['Маълумот аз система барқарор шуд.', 'Данные из системы восстановлены локально.'],
  restoredParked: ['Ин нусха аз ҳисоби дигар аст ё соҳибаш номаълум: маълумот ба ҳисоби шумо нисбат дода нашуд ва дар бахши «маълумоти бе соҳиб» нигоҳ дошта шуд.', 'Эта копия сделана другим аккаунтом или владелец неизвестен: данные не присвоены вашему аккаунту и сохранены в разделе «данные без владельца».'],
  restoreEmpty: ['Дар нусха маълумоти кабинет нест.', 'В копии нет данных кабинета.'],
  verifHeading: ['Верификатсияи ҳисоб (барои дастрасӣ ба пойгоҳи додаҳо)', 'Верификация аккаунта (для доступа к базе данных)'],
  verifExplainDirector: [
    'Маълумоти худро фиристед. Дархости шуморо шуъбаи маориф ё раёсат тасдиқ мекунад. То тасдиқ танҳо бо файлҳои маҳаллӣ кор кардан мумкин аст.',
    'Отправьте данные на проверку. Вашу заявку подтвердит отдел образования (Маориф / Раёсат). До подтверждения доступен только локальный режим без базы данных.',
  ],
  verifExplainStaff: [
    'Маълумоти худро фиристед. Дархости шуморо директори мактаб, муовинон ё коргузор тасдиқ мекунад. То тасдиқ танҳо бо файлҳои маҳаллӣ кор кардан мумкин аст.',
    'Отправьте данные на проверку. Вашу заявку подтвердит директор школы, завуч или делопроизводитель. До подтверждения доступен только локальный режим без базы данных.',
  ],
  verifFullName: ['Ному насаб (ФИО)', 'ФИО полностью'],
  verifBirthDate: ['Санаи таваллуд (рр.мм.сссс)', 'Дата рождения (дд.мм.гггг)'],
  verifPhone: ['Рақами телефон', 'Номер телефона'],
  verifPassport: ['Рақами шиноснома (паспорт)', 'Номер паспорта'],
  verifSubmit: ['Фиристодан барои верификатсия', 'Отправить на верификацию'],
  verifSent: ['Дархости верификатсия фиристода шуд.', 'Заявка на верификацию отправлена.'],
  verifPendingNote: [
    'Дархости шумо фиристода шуд ва дар ҳоли баррасӣ аст. Пас аз тасдиқ дастрасӣ ба пойгоҳи додаҳо кушода мешавад.',
    'Ваша заявка отправлена и находится на рассмотрении. После подтверждения откроется доступ к базе данных.',
  ],
  verifVerifiedNote: [
    '✓ Ҳисоби шумо тасдиқ шудааст. Дастрасӣ ба пойгоҳи додаҳо пурра кушода аст.',
    '✓ Ваш аккаунт верифицирован. Доступ к базе данных полностью открыт.',
  ],
  verifRejectedDirector: [
    'Дархости тасдиқи шумо рад ва нест карда шуд. Лутфан ба шуъбаи маориф занг занед ё шахсан муроҷиат кунед.',
    'Ваша заявка на верификацию была отклонена и удалена. Пожалуйста, позвоните в отдел образования (Маориф) или обратитесь лично.',
  ],
  verifRejectedStaff: [
    'Дархости тасдиқи шумо рад ва нест карда шуд. Лутфан ба директори мактаб занг занед ё шахсан муроҷиат кунед.',
    'Ваша заявка на верификацию была отклонена и удалена. Пожалуйста, позвоните директору школы или обратитесь лично.',
  ],
  verifInvalidBirthDate: [
    'Санаи таваллудро дар шакли рр.мм.сссс ворид кунед (масалан 15.05.1985).',
    'Введите дату рождения в формате дд.мм.гггг (например 15.05.1985).',
  ],
  verifReviewHeading: ['Дархостҳои интизори верификатсияи кормандон / директорон', 'Ожидающие заявки на верификацию аккаунтов'],
  verifApproveBtn: ['Тасдиқ кардан', 'Подтвердить'],
  verifRejectBtn: ['Рад ва нест кардан', 'Отклонить и удалить'],
  verifReviewEmpty: ['Дархости нави верификатсия нест.', 'Новых заявок на верификацию нет.'],
  receiptHeading: ['Тасдиқи пардохт ва интихоби давраи обуна', 'Оплата подписки и загрузка чека'],
  payPrimaryOnlyBox: [
    'Вазъи обуна дар ҳама утоқҳо нишон дода мешавад, аммо тугмаи пардохт танҳо дар утоқи вазифаи асосии шумо дастрас аст:',
    'Статус подписки отображается в каждом окне, но оплата доступна только в окне вашей основной должности:',
  ],
  payRequisites: ['Маълумот барои пардохт', 'Реквизиты для оплаты'],
  copyPhone: ['Нусхабардории рақам', 'Скопировать номер'],
  copiedPhone: ['Рақам нусхабардорӣ шуд:', 'Номер скопирован:'],
  primaryPosLbl: ['Вазифаи асосӣ барои обуна', 'Основная должность для подписки'],
  periodLbl: ['Муҳлати обуна (таърифи тахфиф)', 'Период подписки (со скидкой)'],
  extraPosLbl: ['Вазифаҳои иловагӣ (ихтиёрӣ)', 'Дополнительные должности (по желанию)'],
  receiptFile: ['Акси чек (PNG/JPG/PDF)', 'Файл чека (PNG/JPG/PDF)'],
  provider: ['Усули пардохт', 'Способ оплаты'],
  amount: ['Маблағ (сомонӣ)', 'Сумма (сомони)'],
  ocrText: ['Матни чек (OCR / дастӣ)', 'Текст чека (OCR / вручную)'],
  sendReceipt: ['Ирсоли чек барои тафтиш', 'Отправить чек на проверку'],
  receiptSent: ['Чек барои тасдиқ бо муваффақият ирсол шуд.', 'Чек успешно отправлен на проверку.'],
  receiptDup: ['Ин чек ё рақами амалиёт аллакай қаблан ирсол шудааст.', 'Этот чек или номер операции уже был отправлен ранее.'],
  savedCloud: ['Сабт ба система ирсол шуд.', 'Запись сохранена в систему.'],
  recordsEmpty: ['Сабтҳои система ёфт нашуданд.', 'Записи в системе не найдены.'],
  authError: ['Хатои воридшавӣ ё шабака.', 'Ошибка входа или сети.'],
  deviceBlockedMsg: [
    'Огоҳӣ: Лимити дастгоҳҳои ин намуд пур шудааст. Дастгоҳи кӯҳнаро дар зер ҷудо кунед ё ба роҳбари муассиса муроҷиат намоед.',
    'Внимание: достигнут лимит устройств данного типа. Отвяжите старое устройство ниже или обратитесь к руководителю.',
  ],
  posBlockedMsg: [
    'Огоҳӣ: Ин утоқ ба вазифаи пардохтшудаи шумо дохил намешавад.',
    'Внимание: этот кабинет не входит в ваш оплаченный тариф.',
  ],
  myDevicesHeading: ['Дастгоҳҳои ман (телефон ва компютер)', 'Мои устройства (телефон и компьютер)'],
  myDevicesEmpty: ['Ягон дастгоҳи фаъол сабт нашудааст.', 'Активных устройств не найдено.'],
  unlinkDeviceBtn: ['Ҷудо кардан', 'Отвязать'],
  currentDeviceTag: ['Ин дастгоҳ', 'Это устройство'],
  deviceUnlinked: ['Дастгоҳ ҷудо карда шуд.', 'Устройство отвязано.'],
  mobileKind: ['Мобайл', 'Мобильное'],
  desktopKind: ['Компютер', 'Компьютер'],
};

function detectDeviceLabel() {
  try {
    const ua = String(globalThis.navigator?.userAgent || '');
    if (/Android/i.test(ua)) return 'Android';
    if (/Windows/i.test(ua)) return 'Windows';
    if (/Mac OS|Macintosh/i.test(ua)) return 'macOS';
    if (/Linux/i.test(ua)) return 'Linux';
  } catch {}
  return 'Web';
}

function safeReadKey(store, key) {
  try { return store?.getItem?.(key) || ''; } catch { return ''; }
}

function safeWriteKey(store, key, val) {
  try {
    if (val) store?.setItem?.(key, val);
    else store?.removeItem?.(key);
  } catch {}
}

function formatBirthDateInput(raw) {
  const digits = String(raw || '').replace(/\D/g, '').slice(0, 8);
  if (digits.length <= 2) return digits;
  if (digits.length <= 4) return `${digits.slice(0, 2)}.${digits.slice(2)}`;
  return `${digits.slice(0, 2)}.${digits.slice(2, 4)}.${digits.slice(4)}`;
}

export function setupCloudWorkspace(article, group, school) {
  const tg = () => document.documentElement.lang !== 'ru';
  const langCode = () => (tg() ? 'tg' : 'ru');
  const t = k => copy[k][tg() ? 0 : 1];
  const make = (tag, cls) => { const x = document.createElement(tag); if (cls) x.className = cls; return x; };
  const cabinetId = article?.dataset?.cabinetId || '';

  const gateHost = make('div', 'no-print');
  gateHost.id = 'licenseGateBanner';
  gateHost.hidden = true;
  article.prepend(gateHost);

  const verifBannerHost = make('div', 'no-print');
  verifBannerHost.id = 'accountVerificationBanner';
  verifBannerHost.hidden = true;
  gateHost.after(verifBannerHost);

  const triggerWrap = make('div', 'control sm-cloud-split-triggers');
  const trigger = make('button', 'button alt');
  trigger.type = 'button';
  trigger.id = 'cloudSystemTriggerBtn';
  trigger.dataset.cloudPanelTrigger = '';
  const subTrigger = make('button', 'button');
  subTrigger.type = 'button';
  subTrigger.id = 'cloudSubscriptionTriggerBtn';
  subTrigger.dataset.subscriptionPanelTrigger = '';
  const verifyQuickBtn = make('button', 'button');
  verifyQuickBtn.type = 'button';
  verifyQuickBtn.id = 'accountVerifyTriggerBtn';
  verifyQuickBtn.hidden = true;
  triggerWrap.append(trigger, subTrigger, verifyQuickBtn);
  group.append(triggerWrap);

  const panel = make('section', 'section no-print');
  panel.id = 'cloudWorkspacePanel';
  panel.hidden = true;
  const docsAnchor = document.getElementById('workspaceDocs');
  if (docsAnchor?.after) docsAnchor.after(panel);
  else article.append(panel);

  const head = make('h2');
  head.tabIndex = -1;
  const note = make('p', 'small');
  const status = make('p', 'notice');
  status.setAttribute('role', 'status');

  const loginForm = make('form', 'school-fields');
  loginForm.autocomplete = 'off';
  const emailWrap = make('label', 'field');
  const emailLbl = make('span');
  const emailInput = make('input');
  emailInput.type = 'text';
  emailInput.required = true;
  emailWrap.append(emailLbl, emailInput);

  const passWrap = make('label', 'field');
  const passLbl = make('span');
  const passInput = make('input');
  passInput.type = 'password';
  passInput.required = true;
  passWrap.append(passLbl, passInput);

  const loginRow = make('div', 'control');
  const signInBtn = make('button', 'button');
  signInBtn.type = 'submit';
  const closeLoginBtn = make('button', 'button alt');
  closeLoginBtn.type = 'button';
  loginRow.append(signInBtn, closeLoginBtn);
  loginForm.append(emailWrap, passWrap, loginRow);

  const sessionBox = make('div');
  sessionBox.hidden = true;

  const orgWrap = make('label', 'field');
  const orgLbl = make('span');
  const orgSelect = make('select');
  orgWrap.append(orgLbl, orgSelect);

  const licLine = make('p', 'small');
  const scopeLine = make('p', 'small');
  const verifStatusLine = make('p', 'small');
  const actionRow = make('div', 'control');
  const checkLicBtn = make('button', 'button alt');
  checkLicBtn.type = 'button';
  const syncUpBtn = make('button', 'button alt');
  syncUpBtn.type = 'button';
  const syncDownBtn = make('button', 'button alt');
  syncDownBtn.type = 'button';
  const signOutBtn = make('button', 'button alt');
  signOutBtn.type = 'button';
  const closeSessionBtn = make('button', 'button alt');
  closeSessionBtn.type = 'button';
  actionRow.append(checkLicBtn, syncUpBtn, syncDownBtn, signOutBtn, closeSessionBtn);

  // Account Verification section
  const verifBox = make('section', 'section');
  verifBox.id = 'cloudVerificationBox';
  const verifTitle = make('h3');
  const verifInfo = make('p', 'notice');
  const verifForm = make('form', 'school-fields');
  verifForm.id = 'smAccountVerifyForm';
  verifForm.autocomplete = 'off';

  const vNameWrap = make('label', 'field');
  const vNameLbl = make('span');
  const vNameInp = make('input');
  vNameInp.type = 'text';
  vNameInp.id = 'smAccVerifFullName';
  vNameInp.required = true;
  vNameInp.maxLength = 160;
  vNameWrap.append(vNameLbl, vNameInp);

  const vBirthWrap = make('label', 'field');
  const vBirthLbl = make('span');
  const vBirthInp = make('input');
  vBirthInp.type = 'text';
  vBirthInp.id = 'smAccVerifBirthDate';
  vBirthInp.required = true;
  vBirthInp.maxLength = 10;
  vBirthInp.placeholder = '15.05.1985';
  vBirthInp.inputMode = 'numeric';
  vBirthWrap.append(vBirthLbl, vBirthInp);

  const vPhoneWrap = make('label', 'field');
  const vPhoneLbl = make('span');
  const vPhoneInp = make('input');
  vPhoneInp.type = 'text';
  vPhoneInp.id = 'smAccVerifPhone';
  vPhoneInp.required = true;
  vPhoneInp.maxLength = 40;
  vPhoneInp.placeholder = '+992 92 000 00 00';
  vPhoneWrap.append(vPhoneLbl, vPhoneInp);

  const vPassWrap = make('label', 'field');
  const vPassLbl = make('span');
  const vPassInp = make('input');
  vPassInp.type = 'text';
  vPassInp.id = 'smAccVerifPassport';
  vPassInp.required = true;
  vPassInp.maxLength = 40;
  vPassInp.placeholder = 'A1234567';
  vPassWrap.append(vPassLbl, vPassInp);

  const vSubmitBtn = make('button', 'button');
  vSubmitBtn.type = 'submit';
  vSubmitBtn.id = 'smAccVerifSubmitBtn';
  verifForm.append(vNameWrap, vBirthWrap, vPhoneWrap, vPassWrap, vSubmitBtn);
  verifBox.append(verifTitle, verifInfo, verifForm);

  // Verifier Review Queue section (for Maorif, Director, Deputies, Clerk, Super-admin)
  const reviewQueueBox = make('section', 'section');
  reviewQueueBox.id = 'cloudReviewVerifBox';
  reviewQueueBox.hidden = true;
  const reviewQueueTitle = make('h3');
  const reviewQueueList = make('div');
  reviewQueueBox.append(reviewQueueTitle, reviewQueueList);

  const devicesBox = make('section', 'section');
  devicesBox.id = 'cloudDevicesBox';
  devicesBox.hidden = true;
  const devicesTitle = make('h3');
  const devicesSummary = make('p', 'small');
  const devicesList = make('ul', 'sm-device-list');
  devicesList.id = 'cloudDevicesList';
  devicesBox.append(devicesTitle, devicesSummary, devicesList);

  const offlinePairingBox = make('section', 'section');
  offlinePairingBox.id = 'smOfflinePairingBox';
  const offlinePairingTitle = make('h3');
  const offlinePairingInfo = make('p', 'small');
  const offlinePairingFile = make('input');
  offlinePairingFile.type = 'file';
  offlinePairingFile.accept = '.json,application/json';
  offlinePairingFile.hidden = true;
  const offlinePairingFileLabel = make('label', 'field');
  const offlinePairingFileText = make('span');
  offlinePairingFileLabel.append(offlinePairingFileText, offlinePairingFile);
  const offlinePairingCode = make('input');
  offlinePairingCode.type = 'text'; offlinePairingCode.inputMode = 'text'; offlinePairingCode.autocomplete = 'off';
  offlinePairingCode.maxLength = 8; offlinePairingCode.pattern = '[A-Fa-f0-9]{8}';
  const offlinePairingCodeLabel = make('label', 'field');
  const offlinePairingCodeText = make('span');
  offlinePairingCodeLabel.append(offlinePairingCodeText, offlinePairingCode);
  const offlinePairingActions = make('div', 'control');
  const offlineCreateRequestBtn = make('button', 'button alt'); offlineCreateRequestBtn.type = 'button';
  const offlineChooseRequestBtn = make('button', 'button alt'); offlineChooseRequestBtn.type = 'button';
  const offlineIssueGrantBtn = make('button', 'button'); offlineIssueGrantBtn.type = 'button'; offlineIssueGrantBtn.disabled = true;
  const offlineImportGrantBtn = make('button', 'button alt'); offlineImportGrantBtn.type = 'button';
  const offlinePackageBtn = make('button', 'button alt'); offlinePackageBtn.type = 'button';
  const offlinePairingStatus = make('p', 'notice'); offlinePairingStatus.setAttribute('role', 'status');
  offlinePairingActions.append(offlinePackageBtn, offlineCreateRequestBtn, offlineChooseRequestBtn, offlineIssueGrantBtn, offlineImportGrantBtn);
  offlinePairingBox.append(offlinePairingTitle, offlinePairingInfo, offlinePairingFileLabel, offlinePairingCodeLabel, offlinePairingActions, offlinePairingStatus);
  offlinePairingBox.hidden = true;

  const cloudList = make('ul');

  const payNoticeBox = make('p', 'notice');
  payNoticeBox.id = 'cloudPayPrimaryOnlyNotice';
  payNoticeBox.hidden = true;

  const underpaidBalanceCard = make('div', 'sm-underpaid-card school-field-wide');
  underpaidBalanceCard.id = 'smUnderpaidBalanceCard';
  underpaidBalanceCard.setAttribute('role', 'alert');
  underpaidBalanceCard.hidden = true;

  const receiptForm = make('form', 'school-fields');
  receiptForm.id = 'cloudReceiptForm';
  const recTitle = make('h3', 'school-field-wide');
  recTitle.style.margin = '0 0 4px';

  const obunaSummaryCard = make('div', 'sm-obuna-card school-field-wide');
  obunaSummaryCard.id = 'smObunaSummaryCard';

  // 1. Locked User Positions (Read-Only Summary — no arbitrary position picking during payment)
  const lockedPosBlock = make('div');
  const lockedPosLbl = make('span', 'sm-obuna-block-lbl');
  const lockedPosList = make('div', 'sm-obuna-pos-list');
  lockedPosList.id = 'smObunaLockedPosList';
  lockedPosBlock.append(lockedPosLbl, lockedPosList);

  // 2. Subscription Period + Cumulative Time-Stacking Note
  const periodWrap = make('label', 'field');
  periodWrap.style.margin = '0';
  const periodLbl = make('span', 'sm-obuna-block-lbl');
  const periodSelect = make('select');
  periodSelect.id = 'cloudSubscriptionMonths';
  const stackHintBox = make('div', 'sm-obuna-stack-hint');
  stackHintBox.id = 'smObunaStackHint';
  stackHintBox.hidden = true;
  periodWrap.append(periodLbl, periodSelect, stackHintBox);

  // 3. Optional Aliya Checkbox + Compact Pro Document Pack
  const addonsBlock = make('div');
  addonsBlock.style.cssText = 'display:grid;gap:8px;';
  const addonsLbl = make('span', 'sm-obuna-block-lbl');
  const aliyaLabel = make('label', 'sm-obuna-addon-row');
  const aliyaLeft = make('span');
  aliyaLeft.style.cssText = 'display:inline-flex;align-items:center;gap:9px;';
  const aliyaToggle = make('input');
  aliyaToggle.type = 'checkbox';
  aliyaToggle.id = 'cloudAliyaAddonToggle';
  aliyaToggle.style.cssText = 'width:18px;height:18px;flex-shrink:0;cursor:pointer;';
  const aliyaTxt = make('span');
  aliyaLeft.append(aliyaToggle, aliyaTxt);
  const aliyaOptBadge = make('small');
  aliyaOptBadge.style.cssText = 'opacity:.75;font-weight:700;white-space:nowrap;';
  aliyaLabel.append(aliyaLeft, aliyaOptBadge);

  const storagePackLabel = make('label', 'sm-obuna-addon-row');
  const storagePackTxt = make('span');
  const storagePackSelect = make('select');
  storagePackSelect.id = 'cloudStoragePackSelect';
  storagePackSelect.style.cssText = 'border:1px solid var(--line,#bcd3c5);border-radius:8px;padding:4px 8px;background:var(--paper,#fff);color:var(--ink,#0f172a);';
  for (let i = 0; i <= 5; i += 1) {
    storagePackSelect.append(new Option(i === 0 ? '0' : `+${i} (+${i * STORAGE_PACK_FOLDERS}/${i * STORAGE_PACK_DRAFTS} · +${i * STORAGE_PACK_PRICE_TJS} TJS)`, String(i)));
  }
  storagePackLabel.append(storagePackTxt, storagePackSelect);
  addonsBlock.append(addonsLbl, aliyaLabel, storagePackLabel);

  // 4. Total Price Summary Bar
  const totalBar = make('div', 'sm-obuna-total-bar');
  totalBar.id = 'smObunaTotalBar';
  const tariffCalcLine = make('div');
  tariffCalcLine.style.cssText = 'font-size:13px;font-weight:650;line-height:1.4;';
  const totalAmountBadge = make('div', 'sm-obuna-total-amount');
  totalAmountBadge.id = 'smObunaTotalAmount';
  totalBar.append(tariffCalcLine, totalAmountBadge);

  // 5. Payment Requisites (907972295)
  const reqBox = make('div', 'notice');
  reqBox.style.cssText = 'border:1px solid #fecaca;background:#fef2f2;color:#991b1b;padding:12px 14px;border-radius:11px;display:grid;gap:7px;margin:0;';
  const reqTitle = make('strong');
  reqTitle.style.color = '#991b1b';
  const reqDetail = make('p', 'small');
  reqDetail.style.cssText = 'color:#991b1b;font-size:13px;font-weight:500;margin:0;';
  const copyPhoneBtn = make('button', 'button alt');
  copyPhoneBtn.type = 'button';
  copyPhoneBtn.style.justifySelf = 'start';
  reqBox.append(reqTitle, reqDetail, copyPhoneBtn);

  obunaSummaryCard.append(lockedPosBlock, periodWrap, addonsBlock, totalBar, reqBox);

  // 6. Receipt File Upload & Submit Button Right Below
  const uploadBox = make('div', 'sm-obuna-upload-box school-field-wide');
  uploadBox.id = 'smObunaUploadBox';
  const fileWrap = make('label', 'field');
  fileWrap.style.margin = '0';
  const fileLbl = make('span');
  fileLbl.style.fontWeight = '700';
  const fileInput = make('input');
  fileInput.type = 'file';
  fileInput.accept = 'image/*,application/pdf';
  const scanSummaryLine = make('small', 'small');
  scanSummaryLine.id = 'smReceiptScanSummary';
  scanSummaryLine.hidden = true;
  const receiptPreviewBox = make('div', 'sm-receipt-preview-box');
  receiptPreviewBox.id = 'smReceiptPreviewBox';
  receiptPreviewBox.hidden = true;
  const receiptPreviewImg = make('img');
  receiptPreviewImg.id = 'smReceiptPreviewImg';
  receiptPreviewImg.alt = 'Receipt preview';
  receiptPreviewImg.style.cssText = 'width:68px;height:88px;object-fit:cover;border-radius:8px;border:1px solid var(--line,#cbd5e1);background:#fff;flex-shrink:0;';
  const receiptPreviewMeta = make('div', 'small');
  receiptPreviewMeta.style.cssText = 'font-weight:600;line-height:1.4;';
  receiptPreviewBox.append(receiptPreviewImg, receiptPreviewMeta);
  fileWrap.append(fileLbl, fileInput, scanSummaryLine, receiptPreviewBox);

  const overpayWarnBox = make('div', 'notice sm-overpay-warn');
  overpayWarnBox.id = 'smOverpayWarn';
  overpayWarnBox.setAttribute('role', 'alert');
  overpayWarnBox.hidden = true;

  const submitActionRow = make('div', 'control');
  submitActionRow.style.marginTop = '2px';
  const sendReceiptBtn = make('button', 'button');
  sendReceiptBtn.type = 'submit';
  sendReceiptBtn.id = 'cloudSubmitReceiptBtn';
  const closePaymentBtn = make('button', 'button alt');
  closePaymentBtn.type = 'button';
  closePaymentBtn.id = 'cloudClosePaymentBtn';
  submitActionRow.append(sendReceiptBtn, closePaymentBtn);
  uploadBox.append(fileWrap, overpayWarnBox, submitActionRow);

  const receiptResultCard = make('div', 'notice school-field-wide sm-receipt-result-card');
  receiptResultCard.id = 'cloudReceiptResultCard';
  receiptResultCard.setAttribute('role', 'status');
  receiptResultCard.setAttribute('aria-live', 'polite');
  receiptResultCard.hidden = true;

  const myReceiptsBox = make('section', 'school-fields sm-my-receipts-box');
  myReceiptsBox.id = 'cloudMyReceiptsBox';
  myReceiptsBox.hidden = true;
  const myReceiptsTitle = make('h4');
  myReceiptsTitle.style.cssText = 'margin:0;font-size:14.5px;display:flex;align-items:center;gap:6px;';
  const myReceiptsList = make('ul', 'list');
  myReceiptsList.id = 'cloudMyReceiptsList';
  myReceiptsList.style.cssText = 'margin:0;padding:0;list-style:none;display:grid;gap:8px;';
  myReceiptsBox.append(myReceiptsTitle, myReceiptsList);

  const provWrap = make('label', 'field');
  const provLbl = make('span');
  const provSelect = make('select');
  for (const code of ['amonat', 'dcity', 'alif', 'eskhata', 'spitamen', 'manual']) {
    provSelect.append(new Option(code, code));
  }
  provWrap.append(provLbl, provSelect);

  const amtWrap = make('label', 'field');
  const amtLbl = make('span');
  const amtInput = make('input');
  amtInput.type = 'number';
  amtInput.step = '0.01';
  amtInput.min = '0';
  amtInput.value = String(DEFAULT_PAYMENT_TARIFF.priceTjs);
  amtWrap.append(amtLbl, amtInput);

  const ocrWrap = make('label', 'field school-field-wide');
  const ocrLbl = make('span');
  const ocrInput = make('textarea');
  ocrInput.rows = 3;
  const ocrParsedLine = make('small', 'small');
  ocrWrap.append(ocrLbl, ocrInput, ocrParsedLine);

  provWrap.hidden = true;
  amtWrap.hidden = true;
  ocrWrap.hidden = true;

  receiptForm.append(
    recTitle,
    obunaSummaryCard,
    uploadBox,
    provWrap,
    amtWrap,
    ocrWrap,
  );

  const systemContentBox = make('div');
  systemContentBox.id = 'cloudSystemContentBox';
  systemContentBox.append(
    orgWrap,
    licLine,
    scopeLine,
    verifStatusLine,
    actionRow,
    devicesBox,
    offlinePairingBox,
    verifBox,
    reviewQueueBox,
    cloudList,
  );

  const paymentContentBox = make('div');
  paymentContentBox.id = 'cloudPaymentContentBox';
  const secondaryNoticeCloseBtn = make('button', 'button alt');
  secondaryNoticeCloseBtn.type = 'button';
  secondaryNoticeCloseBtn.hidden = true;
  paymentContentBox.append(
    underpaidBalanceCard,
    payNoticeBox,
    secondaryNoticeCloseBtn,
    receiptResultCard,
    receiptForm,
    myReceiptsBox,
  );

  sessionBox.append(
    systemContentBox,
    paymentContentBox,
  );
  panel.append(head, note, status, loginForm, sessionBox);

  const client = createCloudClient({
    config: getCloudConfig(persistentStore),
    storage: persistentStore,
    storageKey: 'smartmaktab.cloud.session.v1',
  });
  let ctx = null;
  let selectedOrgId = safeReadKey(persistentStore, LAST_ORG_KEY);
  let statusMessage = t('signedOut');
  let verificationSubmitting = false;
  let roleTariffs = [...POSITION_CATALOG];
  let activePlan = {
    code: DEFAULT_PAYMENT_TARIFF.code,
    price_tjs: DEFAULT_PAYMENT_TARIFF.priceTjs,
    duration_days: DEFAULT_PAYMENT_TARIFF.durationDays,
    recipient_phone: DEFAULT_PAYMENT_TARIFF.recipientPhone,
    recipient_account: DEFAULT_PAYMENT_TARIFF.recipientAccount,
  };
  let receiptBytes = null;
  let receiptBase64 = '';
  let receiptPreviewDataUrl = '';
  let myPaymentRows = [];
  let lastLicenseRes = null;
  let receiptBannerTimer = null;
  let cloudNotifTimer = null;
  let expiryTimer = null;
  let receiptConfidence = null;
  let manualAmountOverride = false;
  let pendingVerifQueue = [];
  let myDeviceSessions = [];
  let offlinePairRequest = null;
  let offlinePairingBusy = false;
  let lastDeviceStats = { maxTotal: 2, maxPerKind: 1, activeTotal: 1, activeMobile: 0, activeDesktop: 0 };
  let panelFocusMode = 'system';
  const pairingActions=bindOfflinePairingActions({
    fileInput:offlinePairingFile,codeInput:offlinePairingCode,chooseButton:offlineChooseRequestBtn,issueButton:offlineIssueGrantBtn,
    createButton:offlineCreateRequestBtn,importButton:offlineImportGrantBtn,statusNode:offlinePairingStatus,
    getPairRequest:()=>offlinePairRequest,
    setPairRequest:value=>{offlinePairRequest=value;},
    onStateChange:()=>{offlineIssueGrantBtn.disabled=!offlinePairRequest||offlinePairingCode.value.trim().toUpperCase()!==offlinePairRequest.confirmationCode||offlinePairingBusy;},
    getContext:()=>{
      const member=activeOrg();
      const positions=[member?.primary_position,...(Array.isArray(member?.extra_positions)?member.extra_positions:[])].filter(Boolean);
      return {accessToken:client.session?.access_token||'',organizationId:selectedOrgId,cabinetId,
        memberAllowed:Boolean(['school','education_authority'].includes(member?.kind)&&member.account_active===true&&member.verification_status==='verified'&&positions.includes(cabinetId)),
        issue:async({request,confirmationCode})=>{await flushOfflineOwnershipWrites();return issueOfflineGrantAndBundle({pairRequest:request,confirmationCode,accessToken:client.session?.access_token,
          organizationId:selectedOrgId,cabinetId,entries:persistentStore.entries?.()||[],config:getCloudConfig(persistentStore),grantPublicKey:OFFLINE_GRANT_PUBLIC_KEY});},
        nativeSave,saveFile:saveOfflineFile};
    },
  });
  offlineCreateRequestBtn.hidden=!pairingActions.isWindows;
  offlineImportGrantBtn.hidden=!pairingActions.isWindows;
  offlinePairingFileLabel.hidden=pairingActions.isWindows;
  offlinePairingCodeLabel.hidden=pairingActions.isWindows;
  offlineChooseRequestBtn.hidden=pairingActions.isWindows;
  offlineIssueGrantBtn.hidden=pairingActions.isWindows;
  offlinePackageBtn.hidden=!(globalThis.SmartMaktabWindows?.stageOfflinePackage || globalThis.SmartMaktabAndroid?.postMessage);
  globalThis.window?.addEventListener?.('sm:android-download-progress',event=>{
    if(event.detail?.kind!=='offline')return;
    const state=event.detail.state,detail=event.detail.detail||'',ru=document.documentElement.lang==='ru';
    if(state==='running'||state==='preparing')offlinePairingStatus.textContent=detail||(ru?`Загрузка: ${event.detail.percent||0}%`:`Боргирӣ: ${event.detail.percent||0}%`);
    else if(state==='prepared')offlinePairingStatus.textContent=ru?'Подписанный пакет сохранён в приватном хранилище телефона; при синхронизации «телефон → ПК» его можно отправить по QR.':'Бастаи имзошуда дар хотираи хусусии телефон нигоҳ дошта шуд; ҳангоми ҳамоҳангсозии телефон → ПК онро бо QR фиристодан мумкин аст.';
    else if(state==='ready')offlinePairingStatus.textContent=ru?'Загрузка завершена; выберите папку для ZIP и SIG.':'Боргирӣ анҷом ёфт; ҷузвдонро барои ZIP ва SIG интихоб кунед.';
    else if(state==='failed'||state==='cancelled')offlinePairingStatus.textContent=ru?'Загрузка офлайн-пакета не завершена.':'Боргирии бастаи офлайн анҷом наёфт.';
  });
  offlinePackageBtn.addEventListener('click',async()=>{
    offlinePackageBtn.disabled=true;
    try{
      if(globalThis.SmartMaktabWindows?.stageOfflinePackage){
        const result=await globalThis.SmartMaktabWindows.stageOfflinePackage();
        const ru=document.documentElement.lang==='ru',version=result?.version||'';
        const messages=ru?{
          selected:`Подписанный пакет ${version} проверен и выбран для использования.`,
          staged:`Подписанный пакет ${version} проверен и помещён в staging; он не активирован автоматически.`,
          preview:`Подписанный пакет ${version} проверен; открыт автономный предпросмотр, приложение не активировано.`,
          preview_failed:'Пакет проверен, но автономный предпросмотр не открылся.',
          cancelled:'Приём отменён.',
          invalid:'Пакет или его подпись не прошли проверку.',
        }:{
          selected:`Бастаи имзошудаи ${version} санҷида ва барои истифода интихоб шуд.`,
          staged:`Бастаи имзошудаи ${version} санҷида ва марҳилабандӣ шуд; он худкор фаъол карда нашуд.`,
          preview:`Бастаи имзошудаи ${version} санҷида шуд; пешнамоиши офлайн кушода шуд, барнома фаъол карда нашуд.`,
          preview_failed:'Баста санҷида шуд, аммо пешнамоиши офлайн кушода нашуд.',
          cancelled:'Қабул бекор карда шуд.',
          invalid:'Баста ё имзои он санҷида нашуд.',
        };
        offlinePairingStatus.textContent=messages[result?.status]||messages.invalid;
      }else{
        const android=globalThis.SmartMaktabAndroid;
        const lang=document.documentElement.lang==='ru'?'ru':'tg';
        offlinePairingStatus.textContent=lang==='tg'?'Боргирии бастаи имзошуда оғоз шуд; фоиз дар огоҳиномаи Android нишон дода мешавад.':'Загрузка подписанного пакета началась; процент отображается в уведомлении Android.';
        android.postMessage(JSON.stringify({action:'downloadOfflineWindowsForSync',lang}));
      }
    }catch{offlinePairingStatus.textContent='Амалиёти бастаи офлайн иҷро нашуд.';}
    finally{offlinePackageBtn.disabled=false;}
  });

  function activeOrg() {
    return (ctx?.memberships || []).find(m => m.organization_id === selectedOrgId) || null;
  }

  function scheduleLicenseBoundaries(record) {
    if (expiryTimer) clearTimeout(expiryTimer);
    if (!record?.strict_personal) return;
    const expires = Date.parse(record.expires_at || '');
    if (!Number.isFinite(expires)) return;
    const remaining = expires - Date.now();
    if (remaining <= 0) return;
    const untilReminder = remaining - 86_400_000;
    const delay = untilReminder > 0 ? untilReminder : remaining;
    expiryTimer = setTimeout(() => {
      renderLabels();
      scheduleLicenseBoundaries(record);
    }, Math.min(delay + 10, 2147483647));
  }

  function isCurrentCabinetPrimary() {
    const m = activeOrg();
    if (!m || !m.primary_position || !cabinetId) return true;
    return cabinetId === m.primary_position;
  }

  function isPersonalPaymentLock() {
    const r = readCachedLicenseForUser(selectedOrgId, client.session?.user?.id, persistentStore, Date.now(), Boolean(client.session?.access_token && selectedOrgId));
    const s = evaluateLicenseState(r, Date.now(), cabinetId);
    return Boolean(r?.strict_personal && !s.allowed && ['trial_expired', 'grace_expired', 'invalid_license', 'test_locked'].includes(s.reason));
  }

  function isAccountVerified() {
    if (ctx?.is_super_admin) return true;
    const m = activeOrg();
    if (!m) return true;
    return m.verification_status === 'verified';
  }

  function canReviewVerifications() {
    if (ctx?.is_super_admin) return true;
    const m = activeOrg();
    if (!m) return false;
    if (m.kind === 'education_authority') return m.verification_status === 'verified' || m.role === 'district_observer';
    return m.verification_status === 'verified' && canPositionVerifySchoolStaff(m.primary_position);
  }

  function canManageUsers() {
    if (ctx?.is_super_admin) return true;
    const m = activeOrg();
    if (!m || m.verification_status !== 'verified') return false;
    return canPositionManageUsers(m.primary_position)
      || (Array.isArray(m.extra_positions) && m.extra_positions.some(canPositionManageUsers))
      || m.role === 'school_admin' || m.role === 'director' || m.role === 'maorif' || m.role === 'authority_viewer';
  }

  function syncLocalProfileCloudState() {
    try {
      const m = activeOrg();
      const raw = safeReadKey(persistentStore, 'smartmaktab.profile.v1');
      const prof = raw ? (JSON.parse(raw) || {}) : {};
      if (client.session?.access_token && m) {
        prof.userId = client.session.user?.id || '';
        prof.organizationId = selectedOrgId || prof.organizationId || '';
        prof.organizationName = m.organization_name || prof.organizationName || '';
        prof.verificationStatus = ctx?.is_super_admin ? 'verified' : (m.verification_status || 'unverified');
        prof.primaryPosition = m.primary_position || prof.primaryPosition || '';
        prof.aliyaEnabled = Boolean(ctx?.is_super_admin || m.aliya_enabled);
        prof.isSuperAdmin = Boolean(ctx?.is_super_admin);
        prof.canReviewVerifications = canReviewVerifications();
        prof.canManageUsers = canManageUsers();
        if (ctx?.profile?.full_name && !prof.fullName) prof.fullName = ctx.profile.full_name;
      } else if (viewerContext?.personal === true && viewerContext.userId && viewerContext.organizationId) {
        prof.userId = viewerContext.userId;
        prof.organizationId = viewerContext.organizationId;
        prof.verificationStatus = 'verified';
      } else if (globalThis.navigator?.onLine === false && prof.userId) {
        // Keep the existing local userId/organizationId intact while offline so local
        // documents and scope-bound storage remain accessible without internet.
      } else {
        delete prof.userId;
        delete prof.verificationStatus;
        delete prof.aliyaEnabled;
        delete prof.isSuperAdmin;
        delete prof.canReviewVerifications;
        delete prof.canManageUsers;
      }
      safeWriteKey(persistentStore, 'smartmaktab.profile.v1', JSON.stringify(prof));
    } catch {}
  }

  function emitCloudContextChange() {
    syncLocalProfileCloudState();
    try {
      const m = activeOrg();
      document.dispatchEvent(new CustomEvent('sm:cloud-context-changed', {
        detail: {
          signedIn: Boolean(client.session?.access_token),
          orgId: selectedOrgId,
          verificationStatus: ctx?.is_super_admin ? 'verified' : (m?.verification_status || 'unverified'),
          verified: isAccountVerified(),
          aliyaEnabled: Boolean(ctx?.is_super_admin || m?.aliya_enabled),
          isPrimaryPosition: isCurrentCabinetPrimary(),
          canReviewVerifications: canReviewVerifications(),
          canManageUsers: canManageUsers(),
          primaryPosition: m?.primary_position || null,
          pendingQueueCount: pendingVerifQueue.length,
        },
      }));
    } catch {}
  }

  function openCloudToVerification() {
    panelFocusMode = 'verify';
    panel.hidden = false;
    renderLabels();
    openWorkspaceView(panel.id, verifyQuickBtn.hidden ? trigger : verifyQuickBtn);
    try { verifBox.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch {}
  }

  async function performFullSignOut() {
    const prevOrg = selectedOrgId;
    clearActiveResume();
    try { await client.signOut(); } catch {}
    clearCachedLicense(prevOrg, persistentStore);
    safeWriteKey(persistentStore, LAST_ORG_KEY, '');
    persistentStore.removeItem('smartmaktab.demo.workspace.v1');
    persistentStore.removeItem('smartmaktab.profile.v1');
    const dest = new URL('index.html', appRoot);
    dest.searchParams.set('setup', '1');
    dest.searchParams.set('lang', 'tg');
    openCabinetView(dest);
  }

  function refreshGate() {
    if (viewerContext?.personal === true) {
      const expiry = Date.parse(viewerContext.expiresAt || '');
      const allowed = Number.isFinite(expiry) && Date.now() < expiry && viewerContext.cabinetId === cabinetId;
      gateHost.hidden = allowed;
      if (allowed) { delete article.dataset.smLocked; article.dataset.smOfflineAuthorized = '1'; }
      else { article.dataset.smLocked = '1'; delete article.dataset.smOfflineAuthorized; gateHost.textContent = tg() ? 'Иҷозати офлайн ба охир расид. Барои санҷиши пардохт ба интернет пайваст шавед.' : 'Срок офлайн-доступа истёк. Подключитесь к интернету для проверки оплаты.'; }
      return { allowed, reason: allowed ? 'offline_personal_authorization' : 'offline_authorization_expired' };
    }
    const m = activeOrg();
    const isPrimary = isCurrentCabinetPrimary();
    const state = mountLicenseGate(gateHost, {
      orgId: selectedOrgId,
      userId: client.session?.user?.id || '',
      requireVerified: Boolean(client.session?.access_token && selectedOrgId),
      cabinetId,
      storage: persistentStore,
      isPrimaryPosition: isPrimary,
      primaryPosition: m?.primary_position || null,
      onVerifyOnline: checkLicenseOnline,
      onLoadDevices: client.session?.access_token && selectedOrgId
        ? () => client.getMyDeviceSessions(selectedOrgId)
        : undefined,
      onRevokeDevice: client.session?.access_token && selectedOrgId
        ? async (deviceId, orgId) => {
          await client.revokeMyDeviceSession({ p_org_id: orgId || selectedOrgId, p_device_id: deviceId });
          statusMessage = t('deviceUnlinked');
          await loadMyDevices();
        }
        : undefined,
      onSignOut: performFullSignOut,
      onOpenPayment: () => { openSubscriptionPanel(); },
    });

    const signedIn = Boolean(client.session?.access_token && m);
    const verified = isAccountVerified();
    const blockedByLic = !state.allowed;
    const blockedByVerif = signedIn && !verified;
    if (blockedByLic && panelFocusMode !== 'payment' && panel.classList.contains('sm-screen-current')) closeWorkspaceView(panel.id);
    if (blockedByLic) article.dataset.smLocked = '1';
    else delete article.dataset.smLocked;
    const settingsBtn = document.getElementById('workspaceSettingsToggle');
    const switchBtn = document.getElementById('workspaceSwitch');
    if (settingsBtn) settingsBtn.disabled = blockedByLic;
    if (switchBtn) switchBtn.disabled = blockedByLic;
    syncUpBtn.disabled = blockedByLic || blockedByVerif;
    syncDownBtn.disabled = blockedByLic || blockedByVerif;

    verifBannerHost.replaceChildren();
    verifBannerHost.hidden = !blockedByVerif;
    verifyQuickBtn.hidden = !(blockedByVerif || pendingVerifQueue.length > 0);
    verifyQuickBtn.textContent = pendingVerifQueue.length > 0 && !blockedByVerif
      ? `${t('verifyTrigger')} (${pendingVerifQueue.length})`
      : t('verifyTrigger');
    if (blockedByVerif) {
      if (!document.getElementById('smVerifWaveStyle')) {
        const st = document.createElement('style');
        st.id = 'smVerifWaveStyle';
        st.textContent = `
          @keyframes smVerifWave {
            0% { box-shadow: 0 0 0 0 rgba(220, 38, 38, 0.45); }
            70% { box-shadow: 0 0 0 10px rgba(220, 38, 38, 0); }
            100% { box-shadow: 0 0 0 0 rgba(220, 38, 38, 0); }
          }
          .sm-verif-wave-btn {
            width: 100%;
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 10px;
            padding: 10px 14px;
            border-radius: 10px;
            border: 1px solid #dc2626;
            background: linear-gradient(135deg, #dc2626, #b91c1c);
            color: #fff;
            font-size: 13px;
            font-weight: 600;
            text-align: left;
            cursor: pointer;
            animation: smVerifWave 2s infinite;
            transition: transform 0.15s ease, filter 0.15s ease;
          }
          .sm-verif-wave-btn:hover { filter: brightness(1.06); }
          .sm-verif-wave-btn:active { transform: scale(0.99); }
          .sm-verif-wave-btn .sm-verif-pill {
            background: rgba(255,255,255,0.2);
            padding: 3px 10px;
            border-radius: 999px;
            font-size: 12px;
            font-weight: 700;
            white-space: nowrap;
            flex-shrink: 0;
          }
        `;
        document.head.append(st);
      }
      const wrap = make('div', 'sm-verif-banner');
      const btn = make('button', 'sm-verif-wave-btn');
      btn.type = 'button';
      const vStat = m.verification_status || 'unverified';
      const labelSpan = make('span');
      labelSpan.style.cssText = 'line-height:1.35;display:inline-flex;align-items:center;gap:6px;';
      const lblMsg = vStat === 'rejected'
        ? t('verifRejectedStaff').split('.')[0]
        : (vStat === 'pending' ? t('verifPendingNote').split('.')[0] : t('verifyTrigger'));
      labelSpan.innerHTML = smIcon('alertTriangle', 16);
      const lblTxt = make('span');
      lblTxt.textContent = lblMsg;
      labelSpan.append(lblTxt);
      const pill = make('span', 'sm-verif-pill');
      pill.textContent = t('verifyTrigger') + ' →';
      btn.append(labelSpan, pill);
      btn.addEventListener('click', openCloudToVerification);
      wrap.append(btn);
      verifBannerHost.append(wrap);
    }

    return state;
  }

  function resolveLockedPositions() {
    const m = activeOrg();
    let localProf = null;
    let localWs = null;
    try { localProf = JSON.parse(safeReadKey(persistentStore, 'smartmaktab.profile.v1') || 'null'); } catch {}
    try { localWs = JSON.parse(safeReadKey(persistentStore, 'smartmaktab.demo.workspace.v1') || 'null'); } catch {}

    const primary = String(
      m?.primary_position
      || localWs?.primary
      || localProf?.primaryPosition
      || cabinetId
      || 'school-teacher',
    ).trim();

    let rawExtras = [];
    if (m) {
      rawExtras = Array.isArray(m.extra_positions) ? m.extra_positions : [];
    } else if (Array.isArray(localProf?.extraPositions)) {
      rawExtras = localProf.extraPositions;
    } else if (localWs?.schools && typeof localWs.schools === 'object') {
      rawExtras = Object.keys(localWs.schools);
    }
    const extras = [...new Set(rawExtras.map(x => String(x || '').trim()).filter(x => x && x !== primary))];
    return { primary, extras };
  }

  function getActiveUnderpaidState() {
    const rows = (Array.isArray(myPaymentRows) ? myPaymentRows : []).filter(r => r.status === 'underpaid');
    if (!rows.length) return null;
    const paidTotal = rows.reduce((s, r) => s + (Number(r.amount_declared) || 0), 0);
    const expectedAmt = Math.max(0, ...rows.map(r => Number(r.expected_amount || 0)));
    const explicitShortfall = Math.max(0, ...rows.map(r => Number(r.shortfall_amount || 0)));
    const shortfall = expectedAmt > paidTotal
      ? Number((expectedAmt - paidTotal).toFixed(2))
      : Number(explicitShortfall.toFixed(2));
    const targetIso = rows[0]?.target_expires_at || '';
    return {
      rows,
      paidTotal: Number(paidTotal.toFixed(2)),
      expectedAmt: Number(expectedAmt.toFixed(2)),
      shortfall,
      targetIso,
    };
  }

  function lookupTariffRow(posCode) {
    return roleTariffs.find(r => (r.position_code || r.id) === posCode)
      || POSITION_CATALOG.find(p => p.id === posCode)
      || null;
  }

  function rebuildPeriodSelector() {
    const prevVal = periodSelect.value || '1';
    periodSelect.replaceChildren(...SUBSCRIPTION_PERIOD_PACKAGES.map(pkg => {
      const discTxt = pkg.discountPct > 0
        ? (tg() ? ` (-${pkg.discountPct}% тахфиф)` : ` (-${pkg.discountPct}% скидка)`)
        : '';
      const label = `${pkg.months} ${tg() ? 'моҳ' : 'мес.'} (${pkg.days} ${tg() ? 'рӯз' : 'дн.'})${discTxt}`;
      return new Option(label, String(pkg.months));
    }));
    periodSelect.value = SUBSCRIPTION_PERIOD_PACKAGES.some(p => String(p.months) === prevVal) ? prevVal : '1';
  }

  function rebuildPositionSelectors() {
    const lang = langCode();
    const { primary, extras } = resolveLockedPositions();
    rebuildPeriodSelector();

    const pills = [];
    const primRow = lookupTariffRow(primary);
    const primPrice = Number(primRow?.base_price_tjs ?? primRow?.defaultBasePrice ?? 10);
    const primPill = make('span', 'sm-obuna-pos-pill is-primary');
    primPill.innerHTML = `${smIcon('briefcase', 14)}<span>${formatPositionTitle(primary, lang, roleTariffs)}</span><small>· ${primPrice} TJS/${tg() ? 'моҳ' : 'мес'}</small>`;
    pills.push(primPill);

    for (const code of extras) {
      const exRow = lookupTariffRow(code);
      const exPrice = Number(exRow?.extra_price_tjs ?? exRow?.defaultExtraPrice ?? exRow?.base_price_tjs ?? 10);
      const exPill = make('span', 'sm-obuna-pos-pill');
      exPill.innerHTML = `<span>+ ${formatPositionTitle(code, lang, roleTariffs)}</span><small>· +${exPrice} TJS/${tg() ? 'моҳ' : 'мес'}</small>`;
      pills.push(exPill);
    }
    lockedPosList.replaceChildren(...pills);
    updateTariffSummary();
  }

  function updateTariffSummary() {
    const { primary, extras } = resolveLockedPositions();
    const includeAliya = Boolean(aliyaToggle.checked);
    const storagePackCount = Math.max(0, Number(storagePackSelect.value || 0));
    const months = Number(periodSelect.value || 1);
    const calc = computePositionTariffTotal({
      primaryPosition: primary,
      extraPositions: extras,
      tariffs: roleTariffs,
      includeAliya,
      storagePackCount,
    });
    const pkgCalc = computeSubscriptionPackagePrice(calc.totalTjs, months);
    if (!manualAmountOverride) {
      amtInput.value = String(pkgCalc.totalTjs);
    }
    const extrasPart = extras.length > 0
      ? (tg() ? ` + ${extras.length} иловагӣ (${calc.extrasPrice} TJS)` : ` + ${extras.length} доп. (${calc.extrasPrice} TJS)`)
      : '';
    const aliyaPart = includeAliya ? ` + Алия (${calc.aliyaPrice} TJS)` : '';
    const packPart = storagePackCount > 0 ? ` + Pro (${calc.storagePackPrice} TJS)` : '';
    const discPart = pkgCalc.discountPct > 0
      ? (tg()
        ? ` × ${pkgCalc.months} моҳ (-${pkgCalc.discountPct}%, сарфа ${pkgCalc.savedTjs} TJS)`
        : ` × ${pkgCalc.months} мес. (-${pkgCalc.discountPct}%, скидка ${pkgCalc.savedTjs} TJS)`)
      : (tg() ? ` × ${pkgCalc.months} моҳ` : ` × ${pkgCalc.months} мес.`);

    const underpaid = getActiveUnderpaidState();
    tariffCalcLine.textContent = tg()
      ? `Тарофа: ${calc.basePrice} TJS${extrasPart}${aliyaPart}${packPart}${discPart}`
      : `Тариф: ${calc.basePrice} TJS${extrasPart}${aliyaPart}${packPart}${discPart}`;

    if (underpaid && underpaid.shortfall > 0 && Math.abs(underpaid.expectedAmt - pkgCalc.totalTjs) < 0.01) {
      totalAmountBadge.textContent = tg()
        ? `Боқимонда: ${underpaid.shortfall} сомонӣ (аз ${pkgCalc.totalTjs} с.)`
        : `Доплатить: ${underpaid.shortfall} сомони (из ${pkgCalc.totalTjs} с.)`;
    } else {
      totalAmountBadge.textContent = tg()
        ? `${pkgCalc.totalTjs} сомонӣ`
        : `${pkgCalc.totalTjs} сомони`;
    }

    // Cumulative extension preview when user already has remaining active days
    const m = activeOrg();
    const curExpIso = lastLicenseRes?.expires_at || m?.subscription_expires_at || '';
    const curExpMs = curExpIso ? Date.parse(curExpIso) : NaN;
    const nowMs = Date.now();
    const hasRemainingActive = Number.isFinite(curExpMs)
      && curExpMs > nowMs
      && (lastLicenseRes?.effective_status === 'active' || m?.subscription_status === 'active');
    if (hasRemainingActive) {
      const daysLeft = Math.max(1, Math.ceil((curExpMs - nowMs) / 86_400_000));
      const pkgDays = months >= 12 ? 365 : months * 30;
      const nextExpIso = new Date(curExpMs + pkgDays * 86_400_000).toISOString();
      const pad = n => String(n).padStart(2, '0');
      const fmtDate = iso => {
        const d = new Date(iso);
        return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}`;
      };
      stackHintBox.hidden = false;
      stackHintBox.textContent = tg()
        ? `✓ Шумо ҳоло ${daysLeft} рӯз муҳлати фаъол доред (то ${fmtDate(curExpIso)}) — муҳлати нав ба ҳамин сана зам карда мешавад (то ${fmtDate(nextExpIso)}), рӯзҳои шумо намесӯзанд!`
        : `✓ У вас активно ещё ${daysLeft} дн. (до ${fmtDate(curExpIso)}) — новый период прибавится к текущей дате (до ${fmtDate(nextExpIso)}), оставшиеся дни не сгорают!`;
    } else {
      stackHintBox.hidden = true;
      stackHintBox.textContent = '';
    }

    updateOverpayWarning();
  }

  function publishExpiryReminder() {
    const res = lastLicenseRes || readCachedLicenseForUser(selectedOrgId, client.session?.user?.id, persistentStore, Date.now(), Boolean(client.session?.access_token && selectedOrgId));
    const exp = Date.parse(res?.expires_at || '');
    const remaining = exp - Date.now();
    const m = activeOrg();
    let reminder = null;
    if (client.session?.access_token && res?.strict_personal && evaluateLicenseState(res, Date.now(), cabinetId).allowed && remaining > 0 && remaining <= 86_400_000) {
      const positions = resolveLockedPositions();
      const calc = computePositionTariffTotal({ primaryPosition: positions.primary, extraPositions: positions.extras, tariffs: roleTariffs, includeAliya: Boolean(m?.aliya_enabled || aliyaToggle.checked), storagePackCount: Math.max(0, Number(m?.storage_pack_count || 0)) });
      const total = computeSubscriptionPackagePrice(calc.totalTjs, 1).totalTjs;
      reminder = {
        key: `subscription:${selectedOrgId}:${client.session.user?.id || ''}:${res.expires_at}`,
        body_tg: `Корбари муҳтарам, то анҷоми обуна 1 рӯз ё камтар мондааст. Барои хизматрасонӣ ба рақами 907972295 пардохт кунед. Тарофаи ҷории якмоҳа: ${total} сомонӣ (давра ва иловаҳоро интихоб кардан мумкин аст).`,
        body_ru: `Уважаемый пользователь, до окончания подписки остался 1 день или меньше. Оплатите услугу на номер 907972295. Текущий тариф на месяц: ${total} сомони (можно изменить период и дополнения).`,
      };
    }
    if (typeof document.dispatchEvent === 'function' && typeof CustomEvent === 'function') document.dispatchEvent(new CustomEvent('sm:subscription-reminder', { detail: reminder }));
  }

  function getExpectedTariffTotal() {
    const { primary, extras } = resolveLockedPositions();
    const includeAliya = Boolean(aliyaToggle.checked);
    const storagePackCount = Math.max(0, Number(storagePackSelect.value || 0));
    const months = Number(periodSelect.value || 1);
    const calc = computePositionTariffTotal({
      primaryPosition: primary,
      extraPositions: extras,
      tariffs: roleTariffs,
      includeAliya,
      storagePackCount,
    });
    const pkgCalc = computeSubscriptionPackagePrice(calc.totalTjs, months);
    return Number(pkgCalc?.totalTjs || 0);
  }

  function formatRefundPhone() {
    const raw = String(activePlan.recipient_phone || '+992 907972295').trim();
    const digits = raw.replace(/\D/g, '');
    const local9 = digits.endsWith('907972295') ? '907 972 295' : null;
    return local9 || raw || '907 972 295';
  }

  let lastScannedAmount = null;
  function updateOverpayWarning(parsedAmountMaybe) {
    if (typeof parsedAmountMaybe === 'number' && Number.isFinite(parsedAmountMaybe)) {
      lastScannedAmount = parsedAmountMaybe;
    } else if (parsedAmountMaybe === null) {
      lastScannedAmount = null;
    }
    const candidateRaw = typeof parsedAmountMaybe === 'number'
      ? parsedAmountMaybe
      : (lastScannedAmount !== null ? lastScannedAmount : (manualAmountOverride ? Number(amtInput.value) : NaN));
    const paid = Number(candidateRaw);
    const expected = getExpectedTariffTotal();
    const diff = Number.isFinite(paid) && expected > 0 ? Math.round((paid - expected) * 100) / 100 : 0;
    if (diff > 2) {
      const phone = formatRefundPhone();
      overpayWarnBox.innerHTML = smIcon('alertTriangle', 16);
      const warnTxt = make('span');
      warnTxt.textContent = tg()
        ? `Шумо маблағро (${paid.toFixed(2)} сомонӣ) ба андозаи ${diff.toFixed(2)} сомонӣ зиёдтар аз арзиши тарифи худ (${expected.toFixed(2)} сомонӣ) фиристодед. Агар хоҳед маблағро баргардонед, лутфан ба рақами ${phone} занг занед.`
        : `Вы отправили деньги (${paid.toFixed(2)} сомони) на ${diff.toFixed(2)} сомони больше стоимости вашего тарифа (${expected.toFixed(2)} сомони). Если хотите вернуть лишние деньги, пожалуйста, позвоните по номеру ${phone}.`;
      overpayWarnBox.append(warnTxt);
      overpayWarnBox.hidden = false;
    } else {
      overpayWarnBox.textContent = '';
      overpayWarnBox.hidden = true;
    }
  }

  function renderVerificationSection() {
    const m = activeOrg();
    if (!m || panelFocusMode === 'payment') {
      verifBox.hidden = true;
      return;
    }
    verifBox.hidden = false;
    const vStat = ctx?.is_super_admin ? 'verified' : (m.verification_status || 'unverified');
    const isDir = m.primary_position === 'school-director';
    const prof = ctx?.profile || {};
    let localProf = null;
    try { localProf = JSON.parse(safeReadKey(persistentStore, 'smartmaktab.profile.v1') || 'null'); } catch {}
    if (!vNameInp.value && (prof.full_name || m.verification_full_name || localProf?.fullName)) {
      vNameInp.value = m.verification_full_name || prof.full_name || localProf?.fullName || '';
    }
    if (!vBirthInp.value && (m.verification_birth_date || prof.profile_details?.birthDate || localProf?.person?.birthDate)) {
      vBirthInp.value = m.verification_birth_date || prof.profile_details?.birthDate || localProf?.person?.birthDate || '';
    }
    if (!vPhoneInp.value && (m.verification_phone || prof.profile_details?.phone || localProf?.person?.phone)) {
      vPhoneInp.value = m.verification_phone || prof.profile_details?.phone || localProf?.person?.phone || '';
    }
    if (!vPassInp.value && m.verification_passport_number) vPassInp.value = m.verification_passport_number;

    const statusMap = {
      unverified: tg() ? 'Тасдиқ нашудааст' : 'Не верифицирован',
      pending: tg() ? 'Дар баррасӣ' : 'На проверке',
      verified: tg() ? 'Тасдиқ шудааст ✓' : 'Верифицирован ✓',
      rejected: tg() ? 'Рад карда шуд (аз нав фиристед)' : 'Отклонён (подайте заново)',
    };
    verifStatusLine.textContent = `${t('verifStatusLine')}: ${statusMap[vStat] || vStat}`;

    if (vStat === 'verified') {
      verifInfo.textContent = t('verifVerifiedNote');
      verifForm.hidden = true;
    } else if (vStat === 'pending') {
      verifInfo.textContent = t('verifPendingNote');
      verifForm.hidden = true;
    } else if (vStat === 'rejected') {
      verifInfo.textContent = isDir ? t('verifRejectedDirector') : t('verifRejectedStaff');
      verifForm.hidden = false;
    } else {
      verifInfo.textContent = isDir ? t('verifExplainDirector') : t('verifExplainStaff');
      verifForm.hidden = false;
    }
  }

  async function loadPendingVerificationQueue() {
    if (!client.session?.access_token || !canReviewVerifications()) {
      reviewQueueBox.hidden = true;
      return;
    }
    try {
      const m = activeOrg();
      const rows = await client.getPendingAccountVerifications(
        ctx?.is_super_admin || m?.kind === 'education_authority' ? null : (selectedOrgId || null),
      );
      pendingVerifQueue = Array.isArray(rows) ? rows : [];
      emitCloudContextChange();
      renderReviewQueue();
      refreshGate();
    } catch {
      reviewQueueBox.hidden = true;
    }
  }

  function renderReviewQueue() {
    if (!canReviewVerifications()) {
      reviewQueueBox.hidden = true;
      return;
    }
    reviewQueueBox.hidden = false;
    reviewQueueTitle.textContent = t('verifReviewHeading');
    if (!pendingVerifQueue.length) {
      const empty = make('p', 'small');
      empty.textContent = t('verifReviewEmpty');
      reviewQueueList.replaceChildren(empty);
      return;
    }
    const items = pendingVerifQueue.map(req => {
      const card = make('div', 'notice');
      card.style.marginBottom = '10px';
      const headLine = make('strong');
      headLine.textContent = `${req.full_name} — ${formatPositionTitle(req.primary_position, langCode())}`;
      const detail = make('p', 'small');
      const place = [req.organization_name, req.district_name, req.jamoat_name, req.village_name].filter(Boolean).join(' · ');
      detail.textContent = `${place} | ${tg() ? 'Тав.' : 'Рожд.'}: ${req.birth_date} | ${tg() ? 'Тел.' : 'Тел.'}: ${req.phone} | ${tg() ? 'Шиноснома' : 'Паспорт'}: ${req.passport_number}`;
      const row = make('div', 'control');
      const appBtn = make('button', 'button');
      appBtn.type = 'button';
      appBtn.textContent = t('verifApproveBtn');
      appBtn.addEventListener('click', async () => {
        appBtn.disabled = true;
        try {
          await client.reviewAccountVerification({
            p_membership_id: req.membership_id || req.id,
            p_decision: 'verified',
            p_note: '',
          });
          await applySignedInContext();
        } catch (err) {
          statusMessage = err?.message || t('authError');
          renderLabels();
        }
      });
      const rejBtn = make('button', 'button alt');
      rejBtn.type = 'button';
      rejBtn.textContent = t('verifRejectBtn');
      rejBtn.addEventListener('click', async () => {
        rejBtn.disabled = true;
        try {
          await client.reviewAccountVerification({
            p_membership_id: req.membership_id || req.id,
            p_decision: 'rejected',
            p_note: '',
          });
          await loadPendingVerificationQueue();
        } catch (err) {
          statusMessage = err?.message || t('authError');
          renderLabels();
        }
      });
      row.append(appBtn, rejBtn);
      card.append(headLine, detail, row);
      return card;
    });
    reviewQueueList.replaceChildren(...items);
  }

  function dismissReceiptResultBanner() {
    if (receiptBannerTimer) {
      clearTimeout(receiptBannerTimer);
      receiptBannerTimer = null;
    }
    receiptResultCard.hidden = true;
    receiptResultCard.replaceChildren();
  }

  function clearAttachedReceiptDraft() {
    fileInput.value = '';
    receiptBytes = null;
    receiptBase64 = '';
    receiptPreviewDataUrl = '';
    receiptConfidence = null;
    receiptPreviewImg.removeAttribute('src');
    receiptPreviewBox.hidden = true;
    scanSummaryLine.textContent = '';
    scanSummaryLine.hidden = true;
    ocrInput.value = '';
    ocrParsedLine.textContent = '';
    manualAmountOverride = false;
    lastScannedAmount = null;
    overpayWarnBox.hidden = true;
    overpayWarnBox.textContent = '';
    updateTariffSummary();
  }

  function openSystemPanel() {
    panelFocusMode = 'system';
    dismissReceiptResultBanner();
    panel.hidden = false;
    renderLabels();
    openWorkspaceView(panel.id, trigger);
  }

  document.addEventListener('sm:open-sync-offline-options', event => {
    event.preventDefault();
    openSystemPanel();
    setTimeout(() => {
      if (!offlinePairingBox.hidden) offlinePairingBox.scrollIntoView({ behavior: 'smooth', block: 'center' });
      else panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 120);
  });

  function openSubscriptionPanel() {
    panelFocusMode = 'payment';
    dismissReceiptResultBanner();
    panel.hidden = false;
    rebuildPositionSelectors();
    renderMyPaymentSubmissions();
    renderLabels();
    openWorkspaceView(panel.id, subTrigger);
    try { (receiptForm.hidden ? payNoticeBox : receiptForm).scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch {}
  }

  function updatePaymentVisibility() {
    const signedIn = Boolean(client.session?.access_token);
    const m = activeOrg();

    if (!signedIn) {
      loginForm.hidden = false;
      sessionBox.hidden = panelFocusMode !== 'payment';
      systemContentBox.hidden = true;
      paymentContentBox.hidden = panelFocusMode !== 'payment';
      receiptForm.hidden = panelFocusMode !== 'payment';
      payNoticeBox.hidden = true;
      secondaryNoticeCloseBtn.hidden = true;
      underpaidBalanceCard.hidden = true;
      return;
    }

    loginForm.hidden = true;
    sessionBox.hidden = false;

    if (panelFocusMode === 'payment') {
      systemContentBox.hidden = true;
      paymentContentBox.hidden = false;
      const isPrimary = isCurrentCabinetPrimary() || isPersonalPaymentLock();
      receiptForm.hidden = !isPrimary;
      payNoticeBox.hidden = isPrimary || !m;
      secondaryNoticeCloseBtn.hidden = isPrimary || !m;
      if (!isPrimary && m) {
        const primName = m.primary_position ? formatPositionTitle(m.primary_position, langCode()) : m.role;
        payNoticeBox.textContent = `${t('payPrimaryOnlyBox')} ${primName}`;
      }
      return;
    }

    // 'system' or 'verify'
    systemContentBox.hidden = false;
    paymentContentBox.hidden = true;
  }

  function renderMyDevices() {
    if (!client.session?.access_token || !selectedOrgId) {
      devicesBox.hidden = true;
      return;
    }
    devicesBox.hidden = false;
    devicesTitle.textContent = t('myDevicesHeading');
    devicesSummary.style.cssText = 'display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap;';
    devicesSummary.innerHTML = tg()
      ? `${smIcon('smartphone', 14)} <span>${lastDeviceStats.activeMobile}/${lastDeviceStats.maxPerKind} мобайл ·</span> ${smIcon('monitor', 14)} <span>${lastDeviceStats.activeDesktop}/${lastDeviceStats.maxPerKind} компютер (Ҳамагӣ: ${lastDeviceStats.activeTotal}/${lastDeviceStats.maxTotal})</span>`
      : `${smIcon('smartphone', 14)} <span>${lastDeviceStats.activeMobile}/${lastDeviceStats.maxPerKind} моб. ·</span> ${smIcon('monitor', 14)} <span>${lastDeviceStats.activeDesktop}/${lastDeviceStats.maxPerKind} комп. (Всего: ${lastDeviceStats.activeTotal}/${lastDeviceStats.maxTotal})</span>`;
    if (!myDeviceSessions.length) {
      const empty = make('li', 'small');
      empty.textContent = t('myDevicesEmpty');
      devicesList.replaceChildren(empty);
      return;
    }
    const thisDevId = getOrCreateDeviceId(persistentStore);
    const rows = myDeviceSessions.map(d => {
      const li = make('li', 'sm-device-row');
      const kindTxt = d.device_kind === 'mobile' ? t('mobileKind') : t('desktopKind');
      const seen = (d.last_seen_at || '').replace('T', ' ').slice(0, 16);
      const lbl = make('span');
      lbl.style.cssText = 'display:inline-flex;align-items:center;gap:6px;';
      lbl.innerHTML = smIcon(d.device_kind === 'mobile' ? 'smartphone' : 'monitor', 15);
      const lblText = make('span');
      lblText.textContent = `${d.device_label || 'Web'} (${kindTxt})${d.device_id === thisDevId ? ` · ${t('currentDeviceTag')}` : ''}${seen ? ` · ${seen}` : ''}`;
      lbl.append(lblText);
      const btn = make('button', 'button alt');
      btn.type = 'button';
      btn.textContent = t('unlinkDeviceBtn');
      btn.addEventListener('click', async () => {
        setBtnLoading(btn, true);
        try {
          await client.revokeMyDeviceSession({ p_org_id: d.organization_id || selectedOrgId, p_device_id: d.device_id });
          statusMessage = t('deviceUnlinked');
          await checkLicenseOnline();
        } catch (err) {
          statusMessage = err?.message || t('authError');
          setBtnLoading(btn, false);
          renderLabels();
        }
      });
      li.append(lbl, btn);
      return li;
    });
    devicesList.replaceChildren(...rows);
  }

  async function loadMyDevices() {
    if (!client.session?.access_token || !selectedOrgId) {
      myDeviceSessions = [];
      renderMyDevices();
      return;
    }
    try {
      const rows = await client.getMyDeviceSessions(selectedOrgId);
      myDeviceSessions = Array.isArray(rows) ? rows : [];
    } catch {
      myDeviceSessions = [];
    }
    renderMyDevices();
  }

  async function checkLicenseOnline() {
    if (!client.session?.access_token || !selectedOrgId) return;
    try {
      const m = activeOrg();
      const myKind = detectDeviceKind();
      let devRes = {
        allowed: true,
        device_kind: myKind,
        max_devices: m?.max_devices ?? 2,
        max_per_kind: Math.max(1, Math.ceil((m?.max_devices ?? 2) / 2)),
        active_devices: 1,
        active_mobile: myKind === 'mobile' ? 1 : 0,
        active_desktop: myKind === 'desktop' ? 1 : 0,
      };
      try {
        const claimed = await client.claimDeviceSession({
          p_org_id: selectedOrgId,
          p_device_id: getOrCreateDeviceId(persistentStore),
          p_device_label: detectDeviceLabel(),
          p_cabinet_id: cabinetId || null,
          p_device_kind: myKind,
        });
        if (claimed && typeof claimed === 'object' && !Array.isArray(claimed)) devRes = claimed;
      } catch {}

      const wasPaymentLocked = isPersonalPaymentLock();
      const res = await client.getLicenseStatus(selectedOrgId);
      lastLicenseRes = res;
      const isBlockedDevice = devRes?.allowed === false && devRes?.reason === 'device_limit_reached';
      const isDisabledAccount = devRes?.allowed === false && devRes?.reason === 'account_disabled';
      const isDisallowedPos = devRes?.allowed === false && devRes?.reason === 'position_not_allowed';

      const maxTotal = devRes?.max_devices ?? m?.max_devices ?? 2;
      const maxPerKind = devRes?.max_per_kind ?? Math.max(1, Math.ceil(maxTotal / 2));
      const activeTotal = devRes?.active_devices ?? 1;
      const activeMob = devRes?.active_mobile ?? (m?.active_mobile_count ?? 0);
      const activeDesk = devRes?.active_desktop ?? (m?.active_desktop_count ?? 0);
      lastDeviceStats = { maxTotal, maxPerKind, activeTotal, activeMobile: activeMob, activeDesktop: activeDesk };

      cacheVerifiedLicense(selectedOrgId, {
        ...res,
        owner_user_id: client.session?.user?.id || '',
        primary_position: m?.primary_position ?? null,
        extra_positions: m?.extra_positions ?? [],
        role: m?.role ?? '',
        max_devices: maxTotal,
        max_per_kind: maxPerKind,
        active_devices: activeTotal,
        active_mobile: activeMob,
        active_desktop: activeDesk,
        blocked_device_kind: devRes?.device_kind || myKind,
        aliya_enabled: Boolean(m?.aliya_enabled),
        aliya_expires_at: m?.aliya_expires_at ?? null,
        is_super_admin: Boolean(ctx?.is_super_admin),
        deviceBlocked: isBlockedDevice,
        accountDisabled: isDisabledAccount || m?.account_active === false,
      }, persistentStore);

      scheduleLicenseBoundaries(res);
      if (wasPaymentLocked && res.access_allowed) {
        globalThis.location.reload();
        return;
      }

      const durVal = res.effective_status === 'grace' ? res.grace_days_left : res.days_left;
      const statusTxt = res.effective_status === 'trial'
        ? (tg() ? 'Давраи ройгон (1 моҳ)' : 'Бесплатный период (1 мес.)')
        : res.effective_status;
      licLine.textContent = tg()
        ? `${t('licenseLine')}: ${statusTxt} (${durVal} рӯз) · Дастгоҳҳо: ${activeTotal}/${maxTotal} (${activeMob}/${maxPerKind} тел. · ${activeDesk}/${maxPerKind} комп.)`
        : `${t('licenseLine')}: ${statusTxt} (${durVal} дн.) · Устройства: ${activeTotal}/${maxTotal} (${activeMob}/${maxPerKind} тел. · ${activeDesk}/${maxPerKind} комп.)`;

      const lang = langCode();
      const posName = m?.primary_position ? formatPositionTitle(m.primary_position, lang) : (roleLabels[m?.role]?.[tg() ? 0 : 1] || m?.role || '');
      const extraCount = (m?.extra_positions || []).length;
      scopeLine.textContent = m
        ? (tg()
          ? `${t('accessLine')}: ${posName}${extraCount ? ` (+${extraCount} иловагӣ)` : ''}`
          : `${t('accessLine')}: ${posName}${extraCount ? ` (+${extraCount} доп.)` : ''}`)
        : '';

      if (isBlockedDevice) statusMessage = t('deviceBlockedMsg');
      else if (isDisallowedPos) statusMessage = t('posBlockedMsg');
      await loadMyDevices();
      emitCloudContextChange();
      renderLabels();
    } catch (err) {
      statusMessage = err.message;
      renderLabels();
    }
  }

  async function loadCloudRecords() {
    if (!client.session?.access_token || !selectedOrgId) return;
    if (!isAccountVerified()) {
      cloudList.replaceChildren();
      return;
    }
    try {
      // Both forms may contain unverified legacy snapshots; neither establishes ownership.
      const rows = await client.listRecordsDetailOwned({ p_org_id: selectedOrgId, p_record_type: null, p_include_deleted: false })
        .catch(() => client.listRecordsDetail({ p_org_id: selectedOrgId, p_record_type: null, p_include_deleted: false }));
      cloudList.replaceChildren(...(rows?.length ? rows.slice(0, 20).map(r => {
        const li = make('li');
        const label = make('span');
        label.textContent = `${r.record_type} · ${r.title} `;
        li.append(label);
        if (r.payload?.local_snapshot && typeof r.payload.local_snapshot === 'object') {
          const restoreBtn = make('button', 'button alt');
          restoreBtn.type = 'button';
          restoreBtn.textContent = t('restoreLocal');
          restoreBtn.addEventListener('click', async () => {
            // Neither a client field nor the last editor of a shared school record
            // proves who owns its contents. Never overwrite local data on that basis.
            const result = await storeRestoredSnapshot(r.payload.local_snapshot);
            statusMessage = result.unverified ? t('restoreUnverified') : t('restoreEmpty');
            renderLabels();
          });
          li.append(restoreBtn);
        }
        return li;
      }) : [Object.assign(make('li'), { textContent: t('recordsEmpty') })]));
    } catch (err) {
      statusMessage = err.message;
      renderLabels();
    }
  }

  async function extractReceiptPdfText(bytes) {
    try {
      const { appRoot: cabinetRoot } = await import('./cabinet-runtime.mjs').catch(() => ({}));
      const rootUrl = (typeof location !== 'undefined' && /\/admin(?:\/|$)/.test(location.pathname))
        ? new URL(location.pathname.replace(/\/admin(?:\/.*)?$/, '/'), location.origin)
        : (cabinetRoot || new URL('/', location.href));
      const pdfjs = await import(new URL('vendor/pdf/pdf.min.mjs', rootUrl).href).catch(() => null);
      if (pdfjs?.getDocument) {
        if (pdfjs.GlobalWorkerOptions) {
          pdfjs.GlobalWorkerOptions.workerSrc = new URL('vendor/pdf/pdf.worker.min.mjs', rootUrl).href;
        }
        const doc = await pdfjs.getDocument({
          data: new Uint8Array(bytes),
          isEvalSupported: false,
          enableXfa: false,
          useWasm: false,
        }).promise;
        const chunks = [];
        for (let i = 1; i <= Math.min(3, doc.numPages); i += 1) {
          const pg = await doc.getPage(i);
          const tc = await pg.getTextContent();
          chunks.push((tc.items || []).map(x => x.str || '').join(' '));
        }
        const out = chunks.join('\n').trim();
        if (out) return out;
      }
    } catch {}
    try {
      const raw = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
      const paren = [...raw.matchAll(/\(([^()]{2,200})\)\s*T[jJ]/g)].map(m => m[1]).join(' ').trim();
      return paren || raw.slice(0, 12000);
    } catch {
      return '';
    }
  }

  function updateParsedPreview() {
    const raw = ocrInput.value.trim();
    if (!raw) {
      ocrParsedLine.textContent = '';
      scanSummaryLine.textContent = '';
      scanSummaryLine.hidden = true;
      updateOverpayWarning(null);
      return;
    }
    const p = parseReceiptText(raw);
    if (p.detectedProvider) provSelect.value = p.detectedProvider;
    if (p.detectedAmount !== null) {
      manualAmountOverride = true;
      amtInput.value = String(p.detectedAmount);
    }
    const parts = [
      p.detectedProvider && `${tg() ? 'Бонк' : 'Банк'}: ${p.detectedProvider}`,
      p.detectedAmount !== null && `${tg() ? 'Маблағ' : 'Сумма'}: ${p.detectedAmount} TJS`,
      p.detectedReference && `TX: ${p.detectedReference}`,
      p.detectedRecipient && `${tg() ? 'Қабулкунанда' : 'Получатель'}: ${p.detectedRecipient}`,
      p.statusConfirmed && (tg() ? 'Ҳолат: ✓' : 'Статус: ✓'),
    ].filter(Boolean);
    const summary = parts.join(' · ');
    ocrParsedLine.textContent = summary;
    scanSummaryLine.textContent = summary;
    scanSummaryLine.hidden = !summary;
    updateOverpayWarning(p.detectedAmount !== null ? p.detectedAmount : (manualAmountOverride ? Number(amtInput.value) : null));
  }

  async function applySignedInContext() {
    ctx = await client.getWorkspaceContext();
    const memberships = ctx?.memberships || [];
    orgSelect.replaceChildren(...memberships.map(m => {
      const posTxt = m.primary_position
        ? formatPositionTitle(m.primary_position, langCode())
        : (roleLabels[m.role]?.[tg() ? 0 : 1] || m.role);
      return new Option(`${m.organization_name} (${posTxt})`, m.organization_id);
    }));
    const saved = safeReadKey(persistentStore, LAST_ORG_KEY);
    const chosen = memberships.find(m => m.organization_id === saved) || memberships[0] || null;
    selectedOrgId = chosen?.organization_id || '';
    safeWriteKey(persistentStore, LAST_ORG_KEY, selectedOrgId);
    orgSelect.value = selectedOrgId;
    loginForm.hidden = true;
    sessionBox.hidden = false;
    statusMessage = memberships.length ? t('signedIn') : t('noOrg');
    try {
      const [plans, tariffs] = await Promise.all([
        client.getPaymentPlans().catch(() => []),
        client.getRoleTariffs().catch(() => []),
      ]);
      if (plans?.length) activePlan = plans[0];
      if (tariffs?.length) roleTariffs = tariffs;
    } catch {}
    aliyaToggle.checked = Boolean(chosen?.aliya_enabled);
    rebuildPositionSelectors();
    renderVerificationSection();
    updatePaymentVisibility();
    emitCloudContextChange();
    renderLabels();
    if (selectedOrgId) {
      await checkLicenseOnline();
      await loadCloudRecords();
      await loadMyPaymentSubmissions();
    }
    await loadPendingVerificationQueue();
    await loadCloudNotifications();
    startNotificationPolling();
  }

  function renderSubscriptionTriggerLabel() {
    const underpaid = getActiveUnderpaidState();
    subTrigger.replaceChildren();
    const txtSpan = make('span');
    txtSpan.textContent = t('subscriptionTrigger');
    subTrigger.append(txtSpan);
    if (underpaid && underpaid.shortfall > 0) {
      const dot = make('span', 'sm-obuna-sub-dot');
      dot.title = tg()
        ? `Барои фаъолсозии ҳисоб боз ${underpaid.shortfall} сомонӣ намерасад`
        : `Для активации аккаунта не хватает ещё ${underpaid.shortfall} сомони`;
      subTrigger.append(dot);
    }
  }

  function renderLabels() {
    trigger.textContent = t('trigger');
    renderSubscriptionTriggerLabel();
    verifyQuickBtn.textContent = t('verifyTrigger');
    head.textContent = panelFocusMode === 'payment' ? t('headingPayment') : t('heading');
    note.textContent = panelFocusMode === 'payment' ? t('notePayment') : t('note');
    emailLbl.textContent = t('email');
    passLbl.textContent = t('password');
    signInBtn.textContent = t('signIn');
    signOutBtn.textContent = t('signOut');
    closeLoginBtn.textContent = t('close');
    closeSessionBtn.textContent = t('close');
    closePaymentBtn.textContent = t('close');
    secondaryNoticeCloseBtn.textContent = t('close');
    orgLbl.textContent = t('orgSelect');
    checkLicBtn.textContent = t('checkLicense');
    syncUpBtn.textContent = t('syncUp');
    syncDownBtn.textContent = t('syncDown');
    verifTitle.textContent = t('verifHeading');
    vNameLbl.textContent = t('verifFullName');
    vBirthLbl.textContent = t('verifBirthDate');
    vPhoneLbl.textContent = t('verifPhone');
    vPassLbl.textContent = t('verifPassport');
    vSubmitBtn.textContent = t('verifSubmit');
    recTitle.textContent = t('receiptHeading');
    lockedPosLbl.textContent = tg() ? 'Вазифаҳои интихобшудаи шумо' : 'Ваши выбранные должности';
    periodLbl.textContent = t('periodLbl');
    addonsLbl.textContent = tg() ? 'Иловагиҳо (бо хоҳиши шумо)' : 'Дополнения (по желанию)';
    aliyaTxt.textContent = tg()
      ? `Функсияи Алия (+${ALIYA_ADDON_PRICE_TJS} сомонӣ / моҳ)`
      : `Функция Алия (+${ALIYA_ADDON_PRICE_TJS} сомони / мес)`;
    aliyaOptBadge.textContent = tg() ? 'бо хоҳиши шумо' : 'по желанию';
    storagePackTxt.style.cssText = 'display:inline-flex;align-items:center;gap:6px;';
    storagePackTxt.innerHTML = `${smIcon('folderPlus', 15)}<span>${tg()
      ? `Бастаи Pro ҳуҷҷатҳо (+${STORAGE_PACK_FOLDERS} папка, +${STORAGE_PACK_DRAFTS} лоиҳа / +${STORAGE_PACK_PRICE_TJS} сомонӣ/моҳ)`
      : `Pro-пакет документов (+${STORAGE_PACK_FOLDERS} папок, +${STORAGE_PACK_DRAFTS} черновиков / +${STORAGE_PACK_PRICE_TJS} сомони/мес)`}</span>`;
    reqTitle.style.cssText = 'display:inline-flex;align-items:center;gap:6px;';
    reqTitle.innerHTML = `${smIcon('creditCard', 16)}<span>${tg()
      ? `Пардохт ба рақами: ${activePlan.recipient_phone}`
      : `Оплата на номер: ${activePlan.recipient_phone}`}</span>`;
    reqDetail.textContent = tg()
      ? `Барои пардохти хизматрасонӣ ба рақами ${activePlan.recipient_phone} (Душанбе Сити ё Амонатбонк) маблағро фиристед ва дар поён чекро замима карда ирсол намоед.`
      : `Переведите сумму тарифа на номер ${activePlan.recipient_phone} (Душанбе Сити или Амонатбонк), затем прикрепите чек ниже и нажмите «Отправить чек».`;
    copyPhoneBtn.textContent = t('copyPhone');
    for (const opt of provSelect.options) {
      const pair = providerLabels[opt.value];
      if (pair) opt.textContent = pair[tg() ? 0 : 1];
    }
    fileLbl.textContent = t('receiptFile');
    provLbl.textContent = t('provider');
    amtLbl.textContent = t('amount');
    ocrLbl.textContent = t('ocrText');
    sendReceiptBtn.textContent = t('sendReceipt');
    status.textContent = panelFocusMode === 'payment' ? '' : statusMessage;
    const pairMember=activeOrg();
    const pairPositions=[pairMember?.primary_position,...(Array.isArray(pairMember?.extra_positions)?pairMember.extra_positions:[])].filter(Boolean);
    const canPair=Boolean(client.session?.access_token&&['school','education_authority'].includes(pairMember?.kind)&&pairMember.account_active===true&&pairMember.verification_status==='verified'&&pairPositions.includes(cabinetId));
    offlinePairingBox.hidden=!canPair;
    offlinePairingTitle.textContent=tg()?'Ҳамоҳангсозии офлайн ва навсозии баста':'Офлайн-синхронизация и обновление пакета';
    offlinePackageBtn.textContent=tg()?'Қабул/омода кардани бастаи имзошуда':'Получить или принять подписанный пакет';
    offlinePairingInfo.textContent=tg()?'Дархости офлайнро дар Windows созед ва дар телефон рамзи тасдиқро муқоиса кунед. Grant ва маълумоти рамзгузоришуда ҳанӯз бо файлҳои алоҳида интиқол меёбанд. Бастаи барнома навъи ҷудогона аст: ZIP/SIG имзо ва марҳилабандӣ санҷида мешавад. Парол ё токени абрӣ ба USB намегузарад.':'Создайте запрос офлайн-доступа в Windows и сверьте код подтверждения на телефоне. Grant и зашифрованные данные пока передаются отдельными файлами. Подписанный ZIP/SIG — отдельный тип данных: подпись проверяется перед стадированием. Пароль и облачный токен через USB не передаются.';
    offlineCreateRequestBtn.textContent=tg()?'Сохтани дархости ин компютер':'Создать запрос этого компьютера';
    offlineChooseRequestBtn.textContent=tg()?'Интихоби файли дархости ПК':'Выбрать файл запроса ПК';
    offlineIssueGrantBtn.textContent=tg()?'Тасдиқ ва гирифтани grant + маълумот':'Подтвердить и получить grant + данные';
    offlineImportGrantBtn.textContent=tg()?'Ворид кардани grant дар Windows':'Импортировать grant в Windows';
    offlinePairingFileText.textContent=tg()?'Файли дархости Windows':'Файл запроса Windows';
    offlinePairingCodeText.textContent=tg()?'Рамзи тасдиқ аз экрани Windows':'Код подтверждения с экрана Windows';
    offlineIssueGrantBtn.disabled=!OFFLINE_GRANT_PUBLIC_KEY||!offlinePairRequest||offlinePairingCode.value.trim().toUpperCase()!==offlinePairRequest.confirmationCode||offlinePairingBusy;
    if(!OFFLINE_GRANT_PUBLIC_KEY)offlinePairingStatus.textContent=tg()?'Занҷири калидҳои имзо ҳанӯз танзим нашудааст; ҳоло иҷозат додан мумкин нест.':'Ключи подписи ещё не настроены; выдача доступа пока отключена.';
    else if(!offlinePairingStatus.textContent)offlinePairingStatus.textContent=tg()?'Пеш аз оғоз интернет ва воридшавӣ талаб мешаванд.':'Для начала нужны интернет и вход в аккаунт.';
    updateTariffSummary();
    publishExpiryReminder();
    renderMyDevices();
    renderVerificationSection();
    updatePaymentVisibility();
    renderReviewQueue();
    refreshGate();
  }

  vBirthInp.addEventListener('input', () => {
    vBirthInp.value = formatBirthDateInput(vBirthInp.value);
  });

  verifForm.addEventListener('submit', async e => {
    e.preventDefault();
    if (!client.session?.access_token || !selectedOrgId || verificationSubmitting || ['pending', 'verified'].includes(activeOrg()?.verification_status)) return;
    const birthDate = vBirthInp.value.trim();
    if (!/^\d{2}\.\d{2}\.\d{4}$/.test(birthDate)) {
      statusMessage = t('verifInvalidBirthDate');
      renderLabels();
      return;
    }
    verificationSubmitting = true;
    vSubmitBtn.disabled = true;
    const submittedOrgId = selectedOrgId;
    try {
      await client.submitAccountVerification({
        p_org_id: selectedOrgId,
        p_full_name: vNameInp.value.trim(),
        p_birth_date: birthDate,
        p_phone: vPhoneInp.value.trim(),
        p_passport_number: vPassInp.value.trim(),
      });
      const m = ctx?.memberships?.find(item => item.organization_id === submittedOrgId);
      if (m) m.verification_status = 'pending';
      panelFocusMode = 'system';
      statusMessage = t('verifSent');
      renderLabels();
      try { await applySignedInContext(); } catch { /* Request succeeded; keep pending until refresh. */ }
    } catch (err) {
      statusMessage = err?.message || t('authError');
      renderLabels();
    } finally {
      verificationSubmitting = false;
      vSubmitBtn.disabled = false;
    }
  });

  copyPhoneBtn.addEventListener('click', async () => {
    try { await navigator.clipboard?.writeText(activePlan.recipient_phone); } catch {}
    setReceiptResultBanner('info', `${t('copiedPhone')} ${activePlan.recipient_phone}`);
  });

  trigger.addEventListener('click', openSystemPanel);
  subTrigger.addEventListener('click', openSubscriptionPanel);
  verifyQuickBtn.addEventListener('click', openCloudToVerification);

  for (const b of [closeLoginBtn, closeSessionBtn, closePaymentBtn, secondaryNoticeCloseBtn]) {
    b.addEventListener('click', () => {
      dismissReceiptResultBanner();
      closeWorkspaceView(panel.id);
      panel.hidden = true;
    });
  }

  periodSelect.addEventListener('change', () => {
    manualAmountOverride = false;
    updateTariffSummary();
  });

  aliyaToggle.addEventListener('change', () => {
    manualAmountOverride = false;
    updateTariffSummary();
  });

  storagePackSelect.addEventListener('change', () => {
    manualAmountOverride = false;
    updateTariffSummary();
  });

  amtInput.addEventListener('input', () => {
    manualAmountOverride = true;
    const v = Number(amtInput.value);
    updateOverpayWarning(Number.isFinite(v) && amtInput.value !== '' ? v : null);
  });

  loginForm.addEventListener('submit', async e => {
    e.preventDefault();
    signInBtn.disabled = true;
    try {
      await client.signIn(emailInput.value, passInput.value);
      passInput.value = '';
      await applySignedInContext();
    } catch (err) {
      statusMessage = err?.message || t('authError');
      renderLabels();
    } finally {
      signInBtn.disabled = false;
    }
  });

  orgSelect.addEventListener('change', async () => {
    selectedOrgId = orgSelect.value;
    myDeviceSessions = [];
    safeWriteKey(persistentStore, LAST_ORG_KEY, selectedOrgId);
    rebuildPositionSelectors();
    renderVerificationSection();
    updatePaymentVisibility();
    emitCloudContextChange();
    await checkLicenseOnline();
    await loadCloudRecords();
    await loadPendingVerificationQueue();
  });

  checkLicBtn.addEventListener('click', checkLicenseOnline);

  syncUpBtn.addEventListener('click', async () => {
    const activeSchool = school();
    if (!selectedOrgId || !activeSchool || !isAccountVerified()) return;
    try {
      const localSnapshot = {};
      try {
        for (const key of Object.keys(localStorage)) {
          if (key.startsWith('smartmaktab.demo.') && (key.includes(activeSchool.id) || key.includes('saved-'))) {
            const val = localStorage.getItem(key);
            if (typeof val === 'string' && val.length <= 64000) localSnapshot[key] = val;
          }
        }
      } catch {}
      await client.saveRecord({
        p_org_id: selectedOrgId,
        p_record_type: 'plan',
        p_title: `${activeSchool.name} · ${article.dataset.cabinetId}`,
        // The author of this snapshot is recorded by the server from the session
        // (`updated_by`), not by this payload: a payload field can be forged by any client.
        p_payload: { school: activeSchool, cabinet_id: article.dataset.cabinetId, local_snapshot: localSnapshot, synced_at: new Date().toISOString() },
      });
      statusMessage = t('savedCloud');
      renderLabels();
      await loadCloudRecords();
    } catch (err) {
      statusMessage = err.message;
      renderLabels();
    }
  });

  syncDownBtn.addEventListener('click', loadCloudRecords);
  ocrInput.addEventListener('input', updateParsedPreview);

  function formatDateShort(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso).slice(0, 10);
    const pad = n => String(n).padStart(2, '0');
    return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}`;
  }

  function formatDateTimeShort(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso).replace('T', ' ').slice(0, 16);
    const pad = n => String(n).padStart(2, '0');
    return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function describePlanLabel(row) {
    const posCode = row?.primary_position || row?.prev_primary_position || '';
    const monthsVal = Number(row?.months || row?.prev_months || 1);
    const hasAliya = Boolean(row?.include_aliya ?? row?.prev_include_aliya);
    const packs = Number(row?.storage_pack_count ?? row?.prev_storage_pack_count ?? 0);
    const posTitle = posCode ? formatPositionTitle(posCode, langCode()) : (row?.plan_code || row?.prev_plan || 'Обуна');
    const extras = [
      `${monthsVal} ${tg() ? 'моҳ' : 'мес.'}`,
      hasAliya ? '+Алия' : '',
      packs > 0 ? `+Pro(${packs})` : '',
    ].filter(Boolean).join(' · ');
    return `${posTitle} (${extras})`;
  }

  function setReceiptResultBanner(tone, titleTxt, bodyTxt = '', opts = {}) {
    if (receiptBannerTimer) {
      clearTimeout(receiptBannerTimer);
      receiptBannerTimer = null;
    }
    receiptResultCard.hidden = false;
    const palette = tone === 'success'
      ? 'border:1.5px solid #10b981;background:#ecfdf5;color:#065f46;'
      : tone === 'danger'
        ? 'border:1.5px solid #ef4444;background:#fef2f2;color:#991b1b;'
        : tone === 'warn'
          ? 'border:1.5px solid #f59e0b;background:#fffbeb;color:#92400e;'
          : 'border:1.5px solid #0284c7;background:#f0f9ff;color:#075985;';
    receiptResultCard.style.cssText = palette;

    const headRow = make('div');
    headRow.style.cssText = 'display:flex;align-items:flex-start;justify-content:space-between;gap:10px;';
    const h = make('div');
    h.style.cssText = 'font-weight:700;flex:1;';
    h.textContent = titleTxt;
    headRow.append(h);

    if (tone !== 'info') {
      const dismissBtn = make('button');
      dismissBtn.type = 'button';
      dismissBtn.id = 'cloudReceiptResultDismissBtn';
      dismissBtn.setAttribute('aria-label', t('close'));
      dismissBtn.style.cssText = 'border:0;background:transparent;color:inherit;font-size:15px;font-weight:800;line-height:1;cursor:pointer;padding:2px 4px;opacity:0.75;flex-shrink:0;';
      dismissBtn.textContent = '✕';
      dismissBtn.addEventListener('click', dismissReceiptResultBanner);
      headRow.append(dismissBtn);
    }

    receiptResultCard.replaceChildren(headRow);
    if (bodyTxt) {
      const sub = make('div');
      sub.style.cssText = 'font-weight:500;font-size:13px;';
      sub.textContent = bodyTxt;
      receiptResultCard.append(sub);
    }

    const autoMs = Number(opts.autoDismissMs || 0);
    if (autoMs > 0) {
      receiptBannerTimer = setTimeout(() => {
        dismissReceiptResultBanner();
      }, autoMs);
    }
    try { receiptResultCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } catch {}
  }

  function renderUnderpaidBalanceCard() {
    const underpaid = getActiveUnderpaidState();
    renderSubscriptionTriggerLabel();
    if (!client.session?.access_token || !underpaid || underpaid.shortfall <= 0) {
      underpaidBalanceCard.hidden = true;
      underpaidBalanceCard.replaceChildren();
      return;
    }

    const pkgDays = Math.max(1, Number(periodSelect.value || 1)) >= 12
      ? 365
      : Math.max(1, Number(periodSelect.value || 1)) * 30;
    const baseMs = Math.max(
      Date.now(),
      Date.parse(lastLicenseRes?.expires_at || '') || 0,
    );
    const fallbackTargetIso = new Date(baseMs + pkgDays * 86_400_000).toISOString();
    const targetStr = formatDateShort(underpaid.targetIso || fallbackTargetIso);

    const headEl = make('strong');
    headEl.innerHTML = `${smIcon('alertTriangle', 16)}<span>${tg()
      ? `Пардохти нопурра: боз ${underpaid.shortfall} сомонӣ намерасад`
      : `Неполная оплата: не хватает ещё ${underpaid.shortfall} сомони`}</span>`;

    const msgEl = make('p', 'small');
    msgEl.style.margin = '0';
    msgEl.textContent = !tg()
      ? `Возможно, вы не знаете, но ваш тариф стоит ${underpaid.expectedAmt} сомони — вам не хватает ещё оплатить ${underpaid.shortfall} сомони, чтобы ваш аккаунт заработал до ${targetStr}. (Уже зачтено: ${underpaid.paidTotal} сомони — отправьте чек на оставшиеся ${underpaid.shortfall} сомони ниже.)`
      : `Шояд шумо намедонед, аммо тарофаи шумо ${underpaid.expectedAmt} сомонӣ арзиш дорад — барои он ки ҳисоби шумо то ${targetStr} фаъол гардад, ба шумо боз ${underpaid.shortfall} сомонӣ пардохт кардан намерасад. (Аллакай ба ҳисоб гирифта шуд: ${underpaid.paidTotal} сомонӣ — чеки ${underpaid.shortfall} сомонии боқимондаро дар поён фиристед.)`;

    underpaidBalanceCard.replaceChildren(headEl, msgEl);
    underpaidBalanceCard.hidden = false;
  }

  function renderMyPaymentSubmissions() {
    renderUnderpaidBalanceCard();
    updateTariffSummary();

    // Only keep valid, approved ('verified') receipts in history — never rejected/invalid ones
    const verifiedRows = (Array.isArray(myPaymentRows) ? myPaymentRows : []).filter(r => r.status === 'verified');
    if (!client.session?.access_token || !verifiedRows.length || panelFocusMode !== 'payment') {
      myReceiptsBox.hidden = true;
      myReceiptsList.replaceChildren();
      return;
    }
    myReceiptsBox.hidden = false;
    myReceiptsTitle.innerHTML = `${smIcon('creditCard', 16)}<span>${tg() ? 'Чекҳои тасдиқшудаи ман' : 'Мои подтверждённые чеки'}</span>`;
    const items = verifiedRows.slice(0, 8).map(r => {
      const li = make('li');
      li.style.cssText = 'padding:10px 12px;border-radius:10px;border:1px solid var(--line,#cbd5e1);background:var(--surface,#fff);display:grid;gap:4px;font-size:13px;';
      const badge = tg()
        ? `✅ Тасдиқ шуд${r.subscription_expires_at ? ` (то ${formatDateShort(r.subscription_expires_at)})` : ''}`
        : `✅ Одобрен${r.subscription_expires_at ? ` (до ${formatDateShort(r.subscription_expires_at)})` : ''}`;
      const top = make('div');
      top.style.cssText = 'display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;font-weight:700;';
      const planSpan = make('span');
      planSpan.textContent = `${describePlanLabel(r)}${r.amount_declared ? ` · ${r.amount_declared} TJS` : ''}`;
      const badgeSpan = make('span');
      badgeSpan.style.color = '#047857';
      badgeSpan.textContent = badge;
      top.append(planSpan, badgeSpan);

      const meta = make('div', 'small');
      meta.textContent = [
        `${tg() ? 'Сана' : 'Дата'}: ${formatDateTimeShort(r.created_at)}`,
        r.transaction_id ? `TX: ${r.transaction_id}` : '',
      ].filter(Boolean).join(' · ');
      li.append(top, meta);
      return li;
    });
    myReceiptsList.replaceChildren(...items);
  }

  async function loadMyPaymentSubmissions() {
    if (!client.session?.access_token || typeof client.getMyPaymentSubmissions !== 'function') return;
    try {
      const rows = await client.getMyPaymentSubmissions(selectedOrgId || null);
      myPaymentRows = Array.isArray(rows) ? rows : [];
      renderMyPaymentSubmissions();
    } catch {}
  }

  async function loadCloudNotifications() {
    if (!client.session?.access_token || typeof client.getMyNotifications !== 'function') return;
    try {
      const rows = await client.getMyNotifications();
      if (Array.isArray(rows)) {
        document.dispatchEvent(new CustomEvent('sm:cloud-notifications', {
          detail: {
            items: rows,
            markRead: ids => client.markNotificationsRead?.(ids).catch(() => 0),
          },
        }));
      }
    } catch {}
  }

  function startNotificationPolling() {
    if (cloudNotifTimer) clearInterval(cloudNotifTimer);
    cloudNotifTimer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (client.session?.access_token) {
        void loadCloudNotifications();
        void checkLicenseOnline();
      }
    }, 45_000);
  }

  const refreshConnection = () => {
    if (!client.session?.access_token) return;
    if (!ctx) void applySignedInContext().catch(() => {});
    else { void checkLicenseOnline(); void loadCloudNotifications(); void loadMyPaymentSubmissions(); }
  };
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') refreshConnection();
  });
  globalThis.window?.addEventListener?.('online', refreshConnection);

  async function attachReceiptFile(file, sourceHint = '') {
    dismissReceiptResultBanner();
    if (!file) {
      clearAttachedReceiptDraft();
      return;
    }
    scanSummaryLine.hidden = false;
    scanSummaryLine.textContent = tg() ? '⏳ Чек омода ва хонда шуда истодааст...' : '⏳ Подготовка и чтение чека...';

    const media = await compressReceiptImageFile(file);
    receiptBytes = media.bytes;
    receiptBase64 = media.ocrDataUrl || '';
    receiptPreviewDataUrl = media.previewDataUrl || '';

    if (receiptPreviewDataUrl) {
      receiptPreviewImg.src = receiptPreviewDataUrl;
      receiptPreviewImg.hidden = false;
    } else {
      receiptPreviewImg.hidden = true;
    }
    const kb = Math.max(1, Math.round((file.size || receiptBytes.length) / 1024));
    receiptPreviewMeta.textContent = sourceHint === 'shared'
      ? (tg()
        ? `📲 Чек аз барномаи бонкӣ қабул шуд (${file.name || 'receipt'}, ${kb} KB). Тугмаи «Фиристодани чек»-ро пахш кунед.`
        : `📲 Чек получен из банковского приложения (${file.name || 'receipt'}, ${kb} KB). Нажмите «Отправить чек».`)
      : `${file.name || 'receipt'} (${kb} KB)`;
    receiptPreviewBox.hidden = false;

    if (file.type.startsWith('image/')) {
      const ocr = await runClientOcr(file).catch(() => ({ text: '', confidence: null }));
      if (ocr.text) {
        ocrInput.value = ocr.text;
        receiptConfidence = ocr.confidence;
        updateParsedPreview();
      } else {
        scanSummaryLine.textContent = tg()
          ? '✓ Сурати чек омода шуд — барои тафтиши OCR ба сервер фиристед.'
          : '✓ Фото чека подготовлено — нажмите «Отправить чек» для проверки.';
      }
    } else if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name || '')) {
      const pdfTxt = await extractReceiptPdfText(receiptBytes);
      if (pdfTxt) {
        ocrInput.value = pdfTxt;
        receiptConfidence = 0.9;
        updateParsedPreview();
      } else {
        scanSummaryLine.textContent = tg() ? '✓ PDF-чек омода шуд.' : '✓ PDF-чек подготовлен.';
      }
    } else {
      scanSummaryLine.textContent = tg() ? '✓ Файл интихоб шуд.' : '✓ Файл выбран.';
    }
  }

  fileInput.addEventListener('change', async () => {
    await attachReceiptFile(fileInput.files?.[0] || null);
  });

  receiptForm.addEventListener('submit', async e => {
    e.preventDefault();
    if (!client.session?.access_token || !selectedOrgId) {
      setReceiptResultBanner(
        'warn',
        tg() ? 'Лутфан аввал ба ҳисоби худ ворид шавед.' : 'Пожалуйста, сначала войдите в свой аккаунт.',
        '',
        { autoDismissMs: 7000 },
      );
      return;
    }
    if (!isCurrentCabinetPrimary() && !isPersonalPaymentLock()) {
      setReceiptResultBanner('warn', payNoticeBox.textContent || t('payPrimaryOnlyBox'), '', { autoDismissMs: 7000 });
      return;
    }
    if (!receiptBytes && !ocrInput.value.trim()) {
      setReceiptResultBanner(
        'warn',
        tg() ? 'Лутфан аввал акси чек ё PDF-ро интихоб намоед.' : 'Пожалуйста, сначала прикрепите скриншот или PDF чека.',
        '',
        { autoDismissMs: 7000 },
      );
      return;
    }
    sendReceiptBtn.disabled = true;
    setBtnLoading(sendReceiptBtn, true);
    setReceiptResultBanner(
      'info',
      tg() ? '⏳ Чеки шумо фиристода ва тафтиш шуда истодааст...' : '⏳ Отправка и автоматическая проверка вашего чека...',
    );
    try {
      const { primary: lockedPrimary, extras: lockedExtras } = resolveLockedPositions();
      const payloadBytes = receiptBytes || new TextEncoder().encode(ocrInput.value.trim());
      const res = await submitReceiptForVerification({
        client,
        accessToken: client.session.access_token,
        organizationId: selectedOrgId,
        bytes: payloadBytes,
        imageBase64: receiptBase64,
        previewImageData: receiptPreviewDataUrl,
        providerCode: provSelect.value,
        amountDeclared: manualAmountOverride && amtInput.value ? Number(amtInput.value) : null,
        ocrText: ocrInput.value,
        ocrConfidence: receiptConfidence,
        planCode: activePlan.code,
        primaryPosition: lockedPrimary,
        extraPositions: lockedExtras,
        includeAliya: Boolean(aliyaToggle.checked),
        storagePackCount: Math.max(0, Number(storagePackSelect.value || 0)),
        months: Number(periodSelect.value || 1),
      });

      if (res && res.ok === false) {
        // Immediately purge invalid/rejected receipt attachment & preview so nothing rejected remains in the UI
        clearAttachedReceiptDraft();
        const code = String(res.code || '');
        if (code === 'duplicate_own_receipt') {
          const prevLabel = describePlanLabel(res);
          const prevWhen = formatDateTimeShort(res.prev_used_at);
          const msg = !tg()
            ? `⚠️ Вы уже использовали этот чек для покупки «${prevLabel}» (${prevWhen}).`
            : `⚠️ Шумо аллакай ин чекро барои хариди «${prevLabel}» (${prevWhen}) истифода бурдаед.`;
          setReceiptResultBanner('warn', msg, '', { autoDismissMs: 9000 });
        } else if (code === 'fraud_other_user') {
          const strikes = Number(res.strike_count || 1);
          const blocked = Boolean(res.blacklisted || strikes >= 3);
          const other = res.other_login || '***';
          const msg = blocked
            ? (!tg()
              ? '⛔ За 3 попытки отправки чужого чека ваш логин внесён в чёрный список и заблокирован. Решение о разблокировке принимает администратор.'
              : '⛔ Барои 3 маротиба фиристодани чеки бегона логини шумо ба рӯйхати сиёҳ ворид шуда маҳкам гардид. Қарори кушоданро маъмурият қабул мекунад.')
            : (!tg()
              ? `🚨 Этот чек уже был отправлен пользователем ${other}. При повторной попытке вы нарушаете соглашение — имейте в виду, ваш аккаунт может быть заблокирован (предупреждение ${strikes}/3).`
              : `🚨 Ин чек аллакай аз ҷониби корбар ${other} фиристода шудааст. Ҳангоми такрор шумо шартномаро вайрон мекунед — ҳисоби шумо метавонад маҳкам шавад (огоҳӣ ${strikes}/3).`);
          setReceiptResultBanner('danger', msg, '', { autoDismissMs: 11000 });
          await loadCloudNotifications();
          if (blocked) await checkLicenseOnline();
        } else if (code === 'fraud_before_account') {
          const strikes = Number(res.strike_count || 1);
          const blocked = Boolean(res.blacklisted || strikes >= 3);
          const paidAtStr = formatDateTimeShort(res.receipt_paid_at);
          const msg = blocked
            ? (!tg()
              ? '⛔ За 3 попытки отправки старых чеков (до открытия аккаунта) ваш логин внесён в чёрный список и заблокирован.'
              : '⛔ Барои 3 маротиба фиристодани чекҳои кӯҳна (пеш аз кушодани ҳисоб) логини шумо ба рӯйхати сиёҳ ворид шуда маҳкам гардид.')
            : (!tg()
              ? `🚨 Этот чек был оплачен (${paidAtStr}) раньше открытия вашего аккаунта и не может быть принят. При повторной попытке вы нарушаете соглашение — ваш аккаунт может быть заблокирован (предупреждение ${strikes}/3).`
              : `🚨 Ин чек (${paidAtStr}) пеш аз кушодани ҳисоби шумо пардохт шудааст ва қабул намешавад. Ҳангоми такрор ҳисоби шумо метавонад маҳкам шавад (огоҳӣ ${strikes}/3).`);
          setReceiptResultBanner('danger', msg, '', { autoDismissMs: 11000 });
          await loadCloudNotifications();
          if (blocked) await checkLicenseOnline();
        } else if (code === 'wrong_recipient') {
          const strikes = Number(res.strike_count || 1);
          const blocked = Boolean(res.blacklisted || strikes >= 3);
          const gotRecip = res.recipient_account || '—';
          const msg = blocked
            ? (!tg()
              ? `⛔ При 3-й попытке отправки чека на чужой номер (${gotRecip} вместо 907972295) ваш аккаунт заблокирован и внесён в чёрный список. Обратитесь к администратору SmartMaktab.`
              : `⛔ Барои 3 кӯшиши фиристодани чеке, ки ба рақами бегона (${gotRecip} ба ҷои 907972295) гузаронида шудааст, ҳисоби шумо маҳкам карда шуд. Ба маъмурияти SmartMaktab муроҷиат намоед.`)
            : (!tg()
              ? `⚠️ Уважаемый пользователь, средства по этому чеку отправлены на другой номер (${gotRecip}), а не на наш номер 907972295 (992907972295). Возможно, вы перепутали чек или пытаетесь совершить злоумышленное действие. При 3-й попытке ваш аккаунт заблокируется (попытка ${strikes}/3).`
              : `⚠️ Корбари муҳтарам, маблағи ин чек ба рақами дигар (${gotRecip}) фиристода шудааст, на ба рақами расмии мо 907972295 (992907972295). Шояд шумо иштибоҳан чекро омехта кардаед ё кӯшиши сӯиистифода ҷой дорад. Ҳангоми кӯшиши 3-юм ҳисоби шумо маҳкам мешавад (огоҳӣ ${strikes}/3).`);
          setReceiptResultBanner('danger', msg, '', { autoDismissMs: 11000 });
          await loadCloudNotifications();
          if (blocked) await checkLicenseOnline();
        } else if (code === 'missing_recipient') {
          const msg = !tg()
            ? '⚠️ Чек не принят: на изображении не найден счёт получателя 907972295 (992907972295). Прикрепите полный скриншот чека перевода именно на наш номер 907972295.'
            : '⚠️ Чек қабул нашуд: дар тасвир суратҳисоби қабулкунанда 907972295 (992907972295) ёфт нашуд. Лутфан скриншоти пурраи чеки ба рақами 907972295 фиристодашударо замима намоед.';
          setReceiptResultBanner('warn', msg, '', { autoDismissMs: 9000 });
        } else if (code === 'dcity_status_not_successful') {
          const msg = !tg()
            ? '⚠️ Чек не принят: в чеке Душанбе Сити (DC City) внизу обязательно должен быть указан «Статус: Успешный». Чеки со статусом «В ожидании», «Отказ» или без строки «Статус: Успешный» не принимаются.'
            : '⚠️ Чек қабул нашуд: дар чеки Душанбе Сити (DC City) дар поён ҳатман бояд «Статус: Успешный» навишта шуда бошад. Чекҳои дар ҳолати интизорӣ ё радшуда қабул намешаванд.';
          setReceiptResultBanner('warn', msg, '', { autoDismissMs: 9000 });
        } else if (code === 'unconfirmed_receipt_status') {
          const msg = !tg()
            ? '⚠️ Чек не принят: на чеке не подтверждён успешный статус оплаты («Статус: Успешный» / «Исполнен»). Прикрепите полный чек выполненной операции.'
            : '⚠️ Чек қабул нашуд: дар чек ҳолати иҷрои бомуваффақияти пардохт («Статус: Успешный» / «Исполнен») тасдиқ нашуд. Лутфан чеки пурраи амалиёти иҷрошударо замима намоед.';
          setReceiptResultBanner('warn', msg, '', { autoDismissMs: 9000 });
        } else if (code === 'account_blacklisted') {
          const msg = !tg()
            ? '⛔ Ваш аккаунт находится в чёрном списке. Обратитесь к администратору SmartMaktab.'
            : '⛔ Ҳисоби шумо дар рӯйхати сиёҳ қарор дорад. Ба маъмурияти SmartMaktab муроҷиат намоед.';
          setReceiptResultBanner('danger', msg, '', { autoDismissMs: 11000 });
        } else {
          const msg = String(res.error || t('authError'));
          setReceiptResultBanner('danger', msg, '', { autoDismissMs: 9000 });
        }
        renderLabels();
        return;
      }

      // Shortfall / Underpayment handling
      if (res?.status === 'underpaid') {
        const expectedTotal = Number(res.expected_amount || getExpectedTariffTotal() || 0);
        const shortfallAmt = Number(res.shortfall_amount || Math.max(0, expectedTotal - Number(res.paid_total_towards_plan || res.amount_declared || 0)));
        const targetStr = formatDateShort(res.target_expires_at || res.expires_at);
        const msg = !tg()
          ? `Возможно, вы не знаете, но ваш тариф стоит ${expectedTotal} сомони — вам не хватает ещё оплатить ${shortfallAmt} сомони, чтобы ваш аккаунт заработал до ${targetStr}.`
          : `Шояд шумо намедонед, аммо тарофаи шумо ${expectedTotal} сомонӣ арзиш дорад — барои он ки ҳисоби шумо то ${targetStr} фаъол гардад, ба шумо боз ${shortfallAmt} сомонӣ пардохт кардан намерасад.`;
        clearAttachedReceiptDraft();
        setReceiptResultBanner('danger', msg);
        await Promise.all([
          checkLicenseOnline(),
          loadMyPaymentSubmissions(),
          loadCloudNotifications(),
        ]);
        renderLabels();
        return;
      }

      const declaredAmt = Number(res?.amount_declared ?? res?.parsed?.amount_declared ?? (amtInput.value ? Number(amtInput.value) : 0));
      const calc = computePositionTariffTotal({
        primaryPosition: lockedPrimary,
        extraPositions: lockedExtras,
        tariffs: roleTariffs,
        includeAliya: Boolean(aliyaToggle.checked),
        storagePackCount: Math.max(0, Number(storagePackSelect.value || 0)),
      });
      const pkgCalc = computeSubscriptionPackagePrice(calc.totalTjs, Number(periodSelect.value || 1));
      const expectedTotal = Number(res?.expected_amount ?? pkgCalc?.totalTjs ?? 0);
      const overpaid = Number(res?.overpaid_amount) > 0
        ? Number(res.overpaid_amount)
        : (declaredAmt && expectedTotal > 0 && declaredAmt > expectedTotal
          ? Math.round((declaredAmt - expectedTotal) * 100) / 100
          : 0);
      const refundPhone = '907 972295';
      const isVerifiedNow = res?.status === 'verified';
      const expStr = res?.expires_at ? formatDateShort(res.expires_at) : '';

      const mainMsg = isVerifiedNow
        ? (!tg()
          ? `✅ Ваш чек одобрен, спасибо что вы с нами!${expStr ? ` Подписка активна до ${expStr}.` : ''}`
          : `✅ Чеки шумо тасдиқ шуд, ташаккур ки бо мо ҳастед!${expStr ? ` Обунаи шумо то ${expStr} фаъол аст.` : ''}`)
        : (!tg()
          ? '📩 Чек отправлен на проверку администратору — уведомление придёт в колокольчик 🔔.'
          : '📩 Чек барои санҷиши маъмурият фиристода шуд — огоҳинома ба зангӯлача 🔔 меояд.');

      const overpaySub = overpaid > 2
        ? (!tg()
          ? `Уважаемый пользователь, вы отправили на ${overpaid} сомони больше стоимости тарифа. Если хотите вернуть разницу, позвоните по номеру ${refundPhone}.`
          : `Корбари муҳтарам, шумо ${overpaid} сомонӣ зиёдтар аз арзиши тариф ирсол кардед. Агар хоҳед фарқиятро баргардонед, ба рақами ${refundPhone} занг занед.`)
        : '';

      clearAttachedReceiptDraft();
      rebuildPositionSelectors();
      setReceiptResultBanner(isVerifiedNow ? 'success' : 'info', mainMsg, overpaySub);

      await Promise.all([
        checkLicenseOnline(),
        loadMyPaymentSubmissions(),
        loadCloudNotifications(),
      ]);
      renderLabels();
    } catch (err) {
      clearAttachedReceiptDraft();
      const msg = err?.code === 'duplicate_receipt' ? t('receiptDup') : (err?.message || t('authError'));
      setReceiptResultBanner('danger', msg, '', { autoDismissMs: 9000 });
      renderLabels();
    } finally {
      setBtnLoading(sendReceiptBtn, false);
      sendReceiptBtn.disabled = false;
    }
  });

  async function checkSharedReceiptInbox() {
    const shared = await consumePendingSharedReceipt().catch(() => null);
    if (!shared?.file) return;
    openSubscriptionPanel();
    await attachReceiptFile(shared.file, 'shared');
    setReceiptResultBanner(
      'info',
      tg()
        ? '📲 Чек аз барномаи бонкӣ бор шуд! Барои тасдиқи пардохт тугмаи «Фиристодани чек»-ро пахш кунед.'
        : '📲 Чек из банковского приложения загружен! Нажмите «Отправить чек» для подтверждения оплаты.',
    );
  }

  globalThis.window?.addEventListener?.('sm:shared-receipt-arrived', () => {
    void checkSharedReceiptInbox();
  });

  signOutBtn.addEventListener('click', async () => {
    await performFullSignOut();
  });

  document.addEventListener('sm:open-account-verification', openCloudToVerification);
  document.addEventListener('sm:open-payment-wizard', (ev) => {
    if (ev?.detail?.preselectAliya) {
      aliyaToggle.checked = true;
      manualAmountOverride = false;
    }
    if (ev?.detail?.preselectStoragePack) {
      const packs = Math.max(1, Number(ev.detail.preselectStoragePack) || 1);
      storagePackSelect.value = String(Math.min(5, packs));
      manualAmountOverride = false;
    }
    openSubscriptionPanel();
    void loadMyPaymentSubmissions();
  });
  document.addEventListener('cabinet:language', () => {
    rebuildPositionSelectors();
    renderMyPaymentSubmissions();
    renderLabels();
  });
  rebuildPositionSelectors();
  renderLabels();
  scheduleLicenseBoundaries(readCachedLicenseForUser(selectedOrgId, client.session?.user?.id, persistentStore, Date.now(), Boolean(client.session?.access_token && selectedOrgId)));
  if (client.session?.access_token) {
    void applySignedInContext().then(async () => {
      try {
        const sp = new URLSearchParams(location.search);
        if (sp.get('buy_aliya') === '1') {
          document.dispatchEvent(new CustomEvent('sm:open-payment-wizard', { detail: { preselectAliya: true } }));
        }
        if (sp.get('share_receipt') === '1') {
          sp.delete('share_receipt');
          const cleanQ = sp.toString();
          history.replaceState(null, '', `${location.pathname}${cleanQ ? `?${cleanQ}` : ''}${location.hash || ''}`);
        }
      } catch {}
      await checkSharedReceiptInbox();
    }).catch(async err => {
      if (err?.status === 401 || err?.status === 403 || /invalid|expired|jwt/i.test(String(err?.message || ''))) {
        await client.signOut();
      }
      renderLabels();
    });
  } else {
    void checkSharedReceiptInbox();
  }
}
