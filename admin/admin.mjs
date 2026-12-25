import { createCloudClient } from '../shared/cloud-client.mjs';
import { getCloudConfig } from '../shared/cloud-config.mjs';
import { evaluateLicenseState } from '../shared/license-guard.mjs';
import { FALLBACK_TAJIKISTAN_LOCATIONS } from '../shared/tajikistan-locations.mjs';
import { smConfirm } from '../shared/sm-dialog.mjs';
import { smIcon, setBtnLoading } from '../shared/sm-icons.mjs';
import { setupAdminDocumentsPanel } from './admin-documents.mjs';
import {
  POSITION_CATALOG,
  SUBSCRIPTION_PERIOD_PACKAGES,
  formatPositionTitle,
  getPositionsForOrg,
  getRoleForPosition,
  getSubscriptionPackage,
  normalizeLoginIdentifier,
} from '../shared/position-catalog.mjs';

const TAJIK_REGIONS = ['Душанбе', 'Суғд', 'Хатлон', 'ВМКБ', 'Ноҳияҳои тобеи ҷумҳурӣ'];

function canonicalRegionName(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const low = s.toLocaleLowerCase();
  if (low.includes('душанбе')) return 'Душанбе';
  if (low.includes('суғд') || low.includes('сугд') || low.includes('согд')) return 'Суғд';
  if (low.includes('хатлон')) return 'Хатлон';
  if (low.includes('вмкб') || low.includes('бадахшон') || low.includes('гбао')) return 'ВМКБ';
  if (low.includes('тобеи') || low.includes('ррп') || low.includes('республик')) return 'Ноҳияҳои тобеи ҷумҳурӣ';
  return s;
}

function stripDistrictPrefix(dist) {
  return String(dist || '').trim().toLocaleLowerCase().replace(/^(?:ш\.|н\.|шаҳри|ноҳияи|г\.|р-н)\s+/i, '').replace(/\s+/g, ' ');
}

function getRegionNames(extraRows = []) {
  const out = new Set(TAJIK_REGIONS);
  for (const row of extraRows || []) if (row?.region_name) out.add(canonicalRegionName(row.region_name));
  return [...out];
}

function getDistrictNames(regionRaw, extraRows = []) {
  const reg = canonicalRegionName(regionRaw);
  const out = new Set();
  for (const row of extraRows || []) {
    if ((!reg || canonicalRegionName(row.region_name) === reg) && row.district_name) {
      out.add(String(row.district_name).trim());
    }
  }
  return [...out].sort((a, b) => a.localeCompare(b, 'tg'));
}

function getJamoatsForDistrict(regionRaw, districtRaw, extraRows = []) {
  const reg = canonicalRegionName(regionRaw);
  const dist = String(districtRaw || '').trim();
  const distStripped = stripDistrictPrefix(dist);
  const out = new Set();
  for (const row of extraRows || []) {
    const rowDist = String(row.district_name || '').trim();
    const dOk = !dist || rowDist.toLocaleLowerCase() === dist.toLocaleLowerCase() || (distStripped && stripDistrictPrefix(rowDist) === distStripped);
    if ((!reg || canonicalRegionName(row.region_name) === reg) && dOk && row.jamoat_name) {
      out.add(String(row.jamoat_name).trim());
    }
  }
  return [...out].sort((a, b) => a.localeCompare(b, 'tg'));
}

function getVillagesForJamoat(regionRaw, districtRaw, jamoatRaw, extraRows = []) {
  const reg = canonicalRegionName(regionRaw);
  const dist = String(districtRaw || '').trim();
  const distStripped = stripDistrictPrefix(dist);
  const jam = String(jamoatRaw || '').trim();
  const out = new Set();
  for (const row of extraRows || []) {
    const rOk = !reg || canonicalRegionName(row.region_name) === reg;
    const rowDist = String(row.district_name || '').trim();
    const dOk = !dist || rowDist.toLocaleLowerCase() === dist.toLocaleLowerCase() || (distStripped && stripDistrictPrefix(rowDist) === distStripped);
    const jOk = !jam || String(row.jamoat_name || '').trim().toLocaleLowerCase() === jam.toLocaleLowerCase();
    if (rOk && dOk && jOk && row.village_name) {
      out.add(String(row.village_name).trim());
    }
  }
  return [...out].sort((a, b) => a.localeCompare(b, 'tg'));
}

const copy = {
  tg: {
    title: 'SmartMaktab Admin',
    sub: 'Идораи муассисаҳо, вазифаҳо, тарифҳо, дастрасии дастгоҳҳо ва пардохтҳо',
    lang: 'Забон',
    signOut: 'Баромадан',
    reload: 'Навсозӣ',
    loginTitle: 'Вориди маъмур ё менеҷери низом',
    email: 'Почтаи электронӣ',
    emailOrLogin: 'Email ё логин (агар менеҷер бошед)',
    password: 'Рамз',
    signIn: 'Ворид шудан',
    sendRecovery: 'Пайванди таъини рамз ба почта',
    recoverySent: 'Пайванди воридшавӣ / ивази рамз ба почта фиристода шуд.',
    setPasswordTitle: 'Таъин ё навсозии рамзи маъмур',
    newPassword: 'Рамзи нав (на кам аз 8 рамз)',
    needSuperAdmin: 'Ин ҳисоб ҳуқуқи маъмури низом (Супер-админ ё Менеҷер) надорад.',
    signedIn: 'Ворид шудед ба панели маъмурӣ.',
    tabManagers: 'Менеҷерони админка',
    managersHint: 'Супер-админ метавонад менеҷеронро бо ҳуқуқҳои маҳдуд (танҳо бахшҳои интихобшуда ва/ё танҳо як вилоят) таъин намояд.',
    mgrLogin: 'Логин ё Email',
    mgrPassword: 'Рамз (ихтиёрӣ барои нав)',
    mgrRegionScope: 'Маҳдудияти минтақа (Вилоят)',
    mgrAllRegions: 'Ҳамаи вилоятҳо (бе маҳдудият)',
    mgrPermissionsLabel: 'Бахшҳои иҷозатдодашуда:',
    mgrSaveBtn: 'Сабти менеҷер',
    mgrColPerms: 'Ҳуқуқҳо (Бахшҳо)',
    mgrColScope: 'Вилоят',
    mgrSuperLabel: 'Супер-админ',
    mgrRoleLabel: 'Менеҷери админка',
    mgrSaved: 'Менеҷер сабт шуд',
    mgrErrNoPerms: 'Ақаллан як бахши дастрасиро интихоб кунед.',
    mgrErrInvalidLogin: 'Логин бояд бо ҳуруфи лотинӣ (a-z, 0-9, ., _, -, на кам аз 3 аломат), рақами телефон ё Email бошад.',
    mgrErrPassShort: 'Рамз бояд на кам аз 6 аломат дошта бошад (ё холи гузоред барои худсозӣ).',
    mgrErrFullName: 'Ному насаби пурраи менеҷерро ворид кунед.',
    confirmDeleteMgr: 'Менеҷери «{name}»-ро аз рӯйхати менеҷерони админка хориҷ мекунед?',
    deletedMgr: 'Менеҷер хориҷ карда шуд.',
    permOrgs: 'Муассисаҳо ва мактабҳо',
    permVerifications: 'Верификатсияи ҳисобҳо',
    permRoles: 'Корбарон ва дастгоҳҳо',
    permLicenses: 'Иҷозатномаҳо ва квотаҳо',
    permPlans: 'Тарифҳо ва реквизитҳо',
    permPayments: 'Чекҳои пардохт (OCR)',
    permDocuments: 'Ҳуҷҷатҳо ва қолабҳо',
    statRaesat: 'Раёсатҳо (вилоят/шаҳр)',
    statMaorif: 'Шуъбаҳои маориф',
    statSchools: 'Мактабҳо / муассисаҳо',
    statAccounts: 'Ҳисобҳои фаъол',
    statPendingVerif: 'Тасдиқи ҳисобҳо',
    statPendingPay: 'Чекҳои интизор',
    tabOrgs: 'Муассисаҳо ва мактабҳо',
    tabVerifications: 'Верификатсияи ҳисобҳо',
    verificationsHint: 'Тасдиқи дархостҳои директорон ва кормандони мактабҳо (ФИО, санаи таваллуд, телефон, шиноснома). Дар сурати рад дархост нест карда мешавад.',
    colIdentity: 'Маълумоти шахсӣ',
    approveVerif: 'Тасдиқ кардан',
    rejectDeleteVerif: 'Рад ва нест кардан',
    jamoat: 'Ҷамоат / Шаҳрак',
    village: 'Деҳа / Маҳалла',
    tabRoles: 'Корбарон, вазифаҳо ва дастгоҳҳо',
    tabLicenses: 'Иҷозатномаҳо ва квотаҳо',
    tabPlans: 'Тарифҳои вазифаҳо ва реквизитҳо',
    tabPayments: 'Чекҳои пардохт (OCR)',
    tabDocuments: 'Ҳуҷҷатҳо ва қолабҳо',
    docsHint: 'Барои ҳамаи 24 вазифа категорияҳо, зеркатегорияҳо ва қолабҳои ҳуҷҷатҳоро бо тартиб созед ва нашр намоед. Ҳангоми нашри ҳуҷҷат барои «Омӯзгор» интихоби фан ҳатмист, то ҳар як омӯзгор танҳо маводи фанни худро бубинад.',
    docCatSection: '1. Категорияи ҳуҷҷатҳо (бо интихоби вазифаҳо)',
    docSubSection: '2. Зеркатегория (қисмат дар дохили категория)',
    docTplSection: '3. Нашри қолаби ҳуҷҷат (.docx / PDF / Мини-Word)',
    docTitleTg: 'Номи тоҷикӣ *',
    docTitleRu: 'Номи русӣ (ихтиёрӣ)',
    docDescTg: 'Тавсифи кӯтоҳ',
    docIcon: 'Нишона (Иконка)',
    docSort: 'Тартиби намоиш',
    docPositionsLabel: 'Ба кадом вазифаҳо дастрас бошад (бо тартиб):',
    docPickTeacher: 'Танҳо Омӯзгор',
    docPickSchool: 'Мактаб (20)',
    docPickMaorif: 'Шӯъбаи маориф (2)',
    docPickRaesat: 'Раёсати маориф (2)',
    docPickClear: 'Тоза кардан',
    docSaveCat: 'Захира кардани категория',
    docSaveSub: 'Захира кардани зеркатегория',
    docSaveTpl: 'Захира ва нашри қолаб',
    docParentCat: 'Категория',
    docParentSub: 'Зеркатегория',
    docLangFilter: 'Забони қолаб',
    docSchoolTypeFilter: 'Навъи муассиса',
    docShiftFilter: 'Баст (Смена)',
    docTplFormat: 'Шакли ҳуҷҷат',
    docFormatWord: 'Ҳуҷҷати Word (таҳрир ва пуркунӣ)',
    docFormatPdf: 'PDF / Скан PDF (танҳо хондан ва чоп)',
    docEditMode: 'Реҷаи таҳрири корбар',
    docEditFull: 'Таҳрири пурра (ҳамаи матн)',
    docEditFields: 'Танҳо майдонҳои {{...}} (қулфшуда)',
    docStatus: 'Ҳолати нашр',
    docStatusPublished: 'Нашршуда (ба корбарон намоён)',
    docStatusDraft: 'Лоиҳа (пинҳон)',
    docStrictNative: 'Танҳо дар барномаи Windows / Android кушода шавад',
    docTplPosHint: 'Вазифаҳои хос барои ин қолаб (агар интихоб нашавад — аз категория гирифта мешавад):',
    docImportFileLabel: 'Вориди файли омода (.docx, .txt ё .pdf / скан то 15 МБ):',
    docCatalogTreeTitle: 'Дарахти қолабҳои мавҷуда (Категория → Зеркатегория → Файлҳо)',
    orgsHint: 'Муассисаҳоро ҷустуҷӯ кунед ё сохтори онҳоро бинед.',
    orgEditorTitle: 'Илова ё таҳрири муассиса',
    orgListSchools: 'Муассисаҳо',
    orgListMaorif: 'Шуъбаҳои маориф',
    orgListRaesat: 'Раёсатҳои маориф',
    removeMembership: 'Ҷудо аз муассиса',
    subscriptionControlTitle: 'Санҷиш ва муҳлати обуна',
    subscriptionExpiryLabel: 'Сана ва вақти воқеии анҷом',
    subscriptionExpiryHint: 'Вақти Тоҷикистон (UTC+5). Ин муҳлати воқеии обунаро тағйир медиҳад.',
    subscriptionSetExpiry: 'Тағйири муҳлати воқеӣ',
    hierarchyTitle: 'Дарахти сохтори ҳудудӣ (Раёсат → Маориф → Мактаб)',
    addMaorifUnder: '+ Маорифи нав',
    addSchoolUnder: '+ Мактаби нав',
    unlinkedOrgs: 'Муассисаҳои бе волид',
    rolesHint: 'Ҳамаи корбарон ва логинҳо ин ҷо нишон дода мешаванд. Барои кушодани равзанаи танзими ҳуқуқ ва дастрасӣ (ҳатто бе пардохт) ба логин ё «Танзим» пахш кунед, ё барои корбари нав тугмаи «+ Корбари нав»-ро интихоб намоед.',
    searchByLoginLabel: 'Ҷустуҷӯ аз рӯи логин, телефон, ном ё мактаб',
    findUserBtn: 'Ҷустуҷӯ',
    clearSearchBtn: 'Тоза кардан',
    filterUserStatus: 'Филтри ҳолати пардохт / дастрасӣ',
    userFilterAll: 'Ҳамаи корбарон',
    userFilterUnpaid: 'Бе пардохт (Trial / Муҳлат гузашта / Нотасдиқ)',
    userFilterActive: 'Бо дастрасии фаъол',
    userFilterAliya: 'Бо Алия AI',
    userFilterUnassigned: 'Бе мактаб (навсабтшуда)',
    newUserModeBtn: '+ Корбари нав',
    colUserLogin: 'Логин / Корбар',
    colAccessBilling: 'Ҳолати дастрасӣ ва пардохт',
    selectedUserBadge: 'Корбари интихобшуда:',
    switchToNewUser: '+ Сохтани корбари нав',
    grantBoxTitle: 'Додани дастрасӣ ва имтиёзҳо (кор мекунад бе пардохт низ — барои тест ва идора)',
    testerPresetBtn: 'Ҳамаи дастрасӣ барои тест (1 сол + Алия + Pro)',
    testerPresetApplied: 'Дастрасиҳои санҷишӣ (1 сол + Алия + Pro) интихоб шуданд — тугмаи «Захира кардан»-ро пахш кунед.',
    grantFreeAccessLabel: 'Додани дастрасии пурра / обунаи бе пардохт (фаъол кардан)',
    grantDurationLabel: 'Муҳлати дастрасӣ',
    grantDays30: '30 рӯз (1 моҳ)',
    grantDays90: '90 рӯз (3 моҳ)',
    grantDays180: '180 рӯз (6 моҳ)',
    grantDays365: '365 рӯз (1 сол)',
    grantDays3650: '3650 рӯз (10 сол / барои таҳия)',
    grantDaysRevoke: 'Бекор кардани обунаи ройгон (Муҳлат гузашта)',
    grantAliyaLabel: 'Алия AI (+30 TJS — дастрасии бе пардохт)',
    grantProStorageLabel: 'Pro Storage +50 ҳуҷҷат (+10 TJS — бе пардохт)',
    savePermissionsOnly: 'Захира кардани ҳуқуқ ва дастрасӣ',
    usersShowingCount: 'Нишон дода шуд: {shown} аз {total} (барои танзим ба логин пахш кунед)',
    unpaidPill: 'Бе пардохт',
    paidActivePill: 'Дастрасӣ то {date}',
    unassignedPill: 'Бе мактаб / бе ҳуқуқ',
    aliyaActivePill: 'Алия',
    proStoragePill: 'Pro +50',
    selectUserHint: 'Шумо метавонед тариқи пахши логин корбарро интихоб кунед ё «+ Корбари нав»-ро пахш намоед.',
    savedUserPerms: 'Ҳуқуқ ва дастрасӣ барои «{login}» бо муваффақият сабт шуд',
    modalEditTitle: 'Танзими ҳуқуқ ва дастрасӣ: {login}',
    modalCreateTitle: 'Сохтани корбари нав ва додани дастрасӣ',
    cancelBtn: 'Бекор кардан',
    deleteUserAccount: 'Нест кардани ҳисоб (пурра)',
    deleteUserShort: 'Нест кардан',
    confirmDeleteUserTitle: 'Нест кардани ҳисоби корбар',
    confirmDeleteUserMsg: 'Ҳисоби «{login}»-ро пурра ва бебозгашт нест мекунед?\n\nҲамаи пайвастшавиҳо ба муассисаҳо, профил, папкаҳо ва лоиҳаҳои ҳуҷҷатҳо, дастгоҳҳо, чекҳо, дархостҳо ва сабти корбарӣ аз пойгоҳи додаҳо тоза карда мешаванд.',
    deletedUserOk: 'Ҳисоби «{login}» ва ҳамаи маълумоти он пурра нест карда шуданд',
    licensesHint: 'Иҷозатнома муҳлати дастрасии муассиса, давраи имтиёзии офлайн (30 рӯз) ва шумораи умумии логинҳоро барои як мактаб муайян мекунад.',
    plansHint: 'Нархи инфиродӣ барои ҳар як вазифа (асосӣ ва иловагӣ), шумораи дастгоҳҳо ва иҷозати гирифтани логину пароли алоҳидаро ин ҷо муқаррар намоед.',
    orgName: 'Номи муассиса',
    orgNameHint: 'Масалан: МТМУ № 45 ё Шуъбаи маорифи н. Данғара',
    orgTypeLabel: 'Навъи муассиса',
    orgTypeHint: 'Сатри дигар ба таври худкор мутобиқ мешавад',
    presetSchool: 'Мактаб / Муассисаи таълимӣ',
    presetMaorif: 'Шуъбаи маорифи шаҳр / ноҳия',
    presetRaesat: 'Раёсати маориф (вилоят / ҷумҳурӣ)',
    region: 'Вилоят / Минтақа',
    regionHint: 'Аз рӯйхат интихоб кунед (масалан: Хатлон, Суғд, Душанбе)',
    district: 'Шаҳр / Ноҳия',
    districtHint: 'Барои Раёсати вилоятӣ холӣ монед',
    orgParent: 'Мақоми болоӣ (волид)',
    orgParentHint: 'Барои мактаб — шуъбаи маориф интихоб мешавад',
    schoolCode: 'Рамзи ягонаи муассиса',
    schoolCodeHint: 'Мисол: SM-089 (агар холӣ бошад, худкор сохта мешавад)',
    generateCode: 'Рамзи нав',
    cancelEdit: 'Бекор кардан (муассисаи нав)',
    editingOrgPrefix: 'Таҳрири муассиса:',
    editOrg: 'Таҳрир',
    deleteOrg: 'Нест кардан',
    openRole: 'Корбар / дастрасӣ',
    openLicense: 'Иҷозатнома',
    confirmDeleteOrg: 'Муассисаи «{name}» ({loc})-ро нест мекунед?',
    confirmForceDelete: 'Ба «{name}» корбарон, иҷозатнома, муассисаҳои тобеъ ё сабтҳо вобастаанд.\nОнҳоро низ комилан ва бебозгашт нест кунем?',
    deletedOrg: 'Муассиса нест карда шуд.',
    allKinds: 'Ҳама навъҳо',
    allRegions: 'Ҳама вилоятҳо',
    allDistricts: 'Ҳама шаҳру ноҳияҳо',
    filterRegion: 'Филтри вилоят',
    filterDistrict: 'Филтри шаҳр / ноҳия',
    filterKind: 'Навъи муассиса',
    filterSearch: 'Ҷустуҷӯ (ном ё код)',
    showingCount: 'Намоиш: {shown} аз {total}',
    save: 'Сабт кардан',
    saved: 'Маълумот бо муваффақият сабт шуд.',
    pickUser: 'Интихоби корбари мавҷуда (ихтиёрӣ)',
    newAccountOption: '— Ҳисоби нав бо email —',
    userEmail: 'Email (логини корбар)',
    fullName: 'Ному насаб',
    roleRegionFilter: 'Филтри вилоят барои муассиса',
    licRegionFilter: 'Филтри вилоят',
    targetOrg: 'Муассиса / Мактаб',
    primaryPosition: 'Вазифаи асосӣ (утоқи асосӣ)',
    accessLevel: 'Сатҳи ҳуқуқ дар пойгоҳ',
    accessLevelHint: 'Аз рӯи вазифа худкор интихоб мешавад',
    maxExtraPos: 'Макс. вазифаҳои иловагӣ',
    maxExtraHint: '0 = танҳо вазифаи асосӣ; 1..19 = бо вазифаҳои иловагӣ',
    maxDevices: 'Макс. дастгоҳ барои 1 логин',
    maxDevicesHint: '2 = 1 телефон + 1 компютер (бо вазифаҳои иловагӣ то 40 меафзояд)',
    tempPassword: 'Рамз (ихтиёрӣ)',
    tempPassHint: 'Агар холӣ монед (барои корбари нав) рамзи нав сохта мешавад',
    issueTempPassword: 'Сохтан / навсозии рамзи муваққатӣ',
    accountActive: 'Ҳисоб фаъол аст (иҷозати воридшавӣ)',
    extraPositionsLabel: 'Утоқҳо / вазифаҳои иловагии иҷозатдодашуда:',
    loginForbiddenWarn: 'Диққат: дар «Тарифҳои вазифаҳо» барои ин вазифа додани логини алоҳида хомӯш аст.',
    loginAllowedOk: 'Ин вазифа метавонад логину пароли алоҳида дошта бошад.',
    orgQuotaLine: 'Логинҳои ин муассиса: {used} аз {max} · Утоқҳо барои 1 логин: то {pos} · Дастгоҳ: {dev}',
    assignRole: 'Додани дастрасӣ / сабти корбар',
    editUser: 'Танзим',
    resetDevices: 'Қатъи дастгоҳҳо',
    unlinkDevice: 'Ҷудо кардан',
    resetPassword: 'Рамзи нав',
    remove: 'Хориҷ',
    devicesHeading: 'Дастгоҳҳои фаъоли корбарон (назорати зидди тақсими парол)',
    issuedTitle: 'Маълумоти дастрасӣ омода шуд:',
    copyCredentials: 'Нусхабардорӣ',
    copiedCredentials: 'Маълумоти дастрасӣ ба буфер нусха шуд.',
    hideCard: 'Пинҳон кардан',
    licenseStatus: 'Ҳолати иҷозатнома',
    statusTrial: 'Озмоишӣ',
    statusActive: 'Фаъол',
    statusGrace: 'Давраи имтиёзии офлайн',
    statusExpired: 'Муҳлат гузашта',
    statusSuspended: 'Боздошташуда',
    planCode: 'Рамзи нақша',
    expiresAt: 'Эътибор дорад то',
    graceDays: 'Рӯзҳои имтиёзии офлайн',
    maxAccounts: 'Макс. логин барои муассиса',
    maxAccountsHint: 'Чанд нафар дар ин мактаб метавонанд логини алоҳида гиранд',
    maxPosPerAcc: 'Макс. вазифа барои 1 логин',
    maxPosPerAccHint: '1 = асосӣ; 2 = асосӣ + 1 иловагӣ ва ғ.',
    defaultMaxDev: 'Дастгоҳҳо барои 1 логин (пешфарз)',
    notes: 'Эзоҳ',
    planTitleTg: 'Номи нақша (тоҷикӣ)',
    planTitleRu: 'Номи нақша (русӣ)',
    planPrice: 'Нархи асосӣ (TJS)',
    planDays: 'Муҳлат (рӯз)',
    recipientPhone: 'Рақами қабулкунанда (Амонатбонк / DCity)',
    roleTariffsTitle: 'Тарифҳои инфиродӣ барои ҳар як вазифа (24 вазифа)',
    tariffGroupFilter: 'Гурӯҳи вазифаҳо',
    tariffSearch: 'Ҷустуҷӯи вазифа',
    groupAll: 'Ҳамаи вазифаҳо (24)',
    groupSchool: 'Мактаб (20 вазифа)',
    groupOffice: 'Шуъбаи маориф (2)',
    groupRaesat: 'Раёсати маориф (2)',
    approve30: 'Тасдиқ + 30 рӯз',
    approve365: 'Тасдиқ + 365 рӯз',
    reject: 'Рад кардан',
    noRows: 'Ягон сабт ёфт нашуд.',
    colName: 'Ном ва рамз',
    colKind: 'Навъ',
    colLocation: 'Вилоят / Ноҳия',
    colParent: 'Мақоми болоӣ',
    colUser: 'Корбар',
    colOrgPosition: 'Муассиса ва вазифа',
    colQuotas: 'Маҳдудиятҳо (дастгоҳ / вазифа)',
    colDevice: 'Дастгоҳ / Утоқ',
    colLastSeen: 'Охирин воридшавӣ',
    colStatus: 'Ҳолат',
    colReceipt: 'Чек / Тафсилоти пардохт',
    colPosition: 'Вазифа',
    colBasePrice: 'Нархи асосӣ (TJS)',
    colExtraPrice: 'Нархи иловагӣ (TJS)',
    colDays: 'Рӯз',
    colDevices: 'Дастгоҳ',
    colCanLogin: 'Логини алоҳида',
    colActive: 'Фаъол',
    colActions: 'Амалҳо',
    activeBadge: 'Фаъол',
    disabledBadge: 'Хомӯш',
    roleNames: {
      school_admin: 'Маъмури муассиса (идораи пурра)',
      director: 'Роҳбар / Директор',
      deputy: 'Муовин',
      staff: 'Корманд / Мутахассис',
      teacher: 'Омӯзгор',
      librarian: 'Китобдор',
      maorif: 'Масъули шуъбаи маориф',
      authority_viewer: 'Нозири раёсат / маориф',
      district_observer: 'Мушоҳиди ноҳиявӣ',
    },
  },
  ru: {
    title: 'SmartMaktab Admin',
    sub: 'Управление школами, должностями, тарифами, лимитами устройств и оплатами',
    lang: 'Язык',
    signOut: 'Выйти',
    reload: 'Обновить',
    loginTitle: 'Вход администратора или менеджера',
    email: 'Электронная почта',
    emailOrLogin: 'Email или логин (для менеджеров)',
    password: 'Пароль',
    signIn: 'Войти',
    sendRecovery: 'Отправить ссылку для задания пароля',
    recoverySent: 'Ссылка для входа / смены пароля отправлена на почту.',
    setPasswordTitle: 'Установка / смена пароля администратора',
    newPassword: 'Новый пароль (мин. 8 символов)',
    needSuperAdmin: 'У этого аккаунта нет прав администратора или активного менеджера.',
    signedIn: 'Вы вошли в панель администратора.',
    tabManagers: 'Менеджеры админки',
    managersHint: 'Супер-админ может назначать менеджеров админки с доступом только к выбранным разделам и/или одной области.',
    mgrLogin: 'Логин или Email',
    mgrPassword: 'Пароль (необязательно)',
    mgrRegionScope: 'Ограничение по области',
    mgrAllRegions: 'Все области (без ограничений)',
    mgrPermissionsLabel: 'Разрешённые разделы:',
    mgrSaveBtn: 'Сохранить менеджера',
    mgrColPerms: 'Доступные разделы',
    mgrColScope: 'Область',
    mgrSuperLabel: 'Супер-админ',
    mgrRoleLabel: 'Менеджер админки',
    mgrSaved: 'Менеджер админки сохранён',
    mgrErrNoPerms: 'Выберите хотя бы один раздел доступа.',
    mgrErrInvalidLogin: 'Логин должен быть латиницей (a-z, 0-9, ., _, -, от 3 символов), номером телефона или Email.',
    mgrErrPassShort: 'Пароль должен содержать минимум 6 символов (или оставьте пустым для автогенерации).',
    mgrErrFullName: 'Укажите ФИО менеджера.',
    confirmDeleteMgr: 'Удалить права менеджера админки для «{name}»?',
    deletedMgr: 'Менеджер удалён.',
    permOrgs: 'Организации и школы',
    permVerifications: 'Верификация аккаунтов',
    permRoles: 'Пользователи и устройства',
    permLicenses: 'Лицензии и квоты',
    permPlans: 'Тарифы и реквизиты',
    permPayments: 'Чеки оплаты (OCR)',
    permDocuments: 'Документы и шаблоны',
    statRaesat: 'Управлений (Раёсат)',
    statMaorif: 'Отделов (Маориф)',
    statSchools: 'Школ / учреждений',
    statAccounts: 'Выданных аккаунтов',
    statPendingVerif: 'Верификация аккаунтов',
    statPendingPay: 'Чеков на проверке',
    tabOrgs: 'Организации и школы',
    tabVerifications: 'Верификация аккаунтов',
    verificationsHint: 'Подтверждение заявок директоров и сотрудников (ФИО, дата рождения, телефон, паспорт). При отклонении заявка удаляется безвозвратно.',
    colIdentity: 'Персональные данные',
    approveVerif: 'Подтвердить',
    rejectDeleteVerif: 'Отклонить и удалить',
    jamoat: 'Джамоат / Посёлок',
    village: 'Село / Город',
    tabRoles: 'Пользователи, должности и устройства',
    tabLicenses: 'Лицензии и квоты',
    tabPlans: 'Тарифы должностей и реквизиты',
    tabPayments: 'Чеки оплаты (OCR)',
    tabDocuments: 'Документы и шаблоны',
    docsHint: 'Управляйте категориями, подкатегориями и шаблонами документов для всех 24 должностей. Загрузите готовый .docx/.txt или отредактируйте в мини-Word с авто-тегами.',
    docCatSection: '1. Категория документов (1 или несколько должностей)',
    docSubSection: '2. Подкатегория внутри категории',
    docTplSection: '3. Шаблон документа / импорт .docx + Мини-Word',
    docTitleTg: 'Название (Таджикский)',
    docTitleRu: 'Название (Русский)',
    docDescTg: 'Краткое описание',
    docIcon: 'Иконка',
    docSort: 'Порядок',
    docPositionsLabel: 'Доступно для должностей:',
    docPickSchool: 'Все 20 школьных',
    docPickMaorif: 'Маориф (2)',
    docPickRaesat: 'Раёсат (2)',
    docPickClear: 'Сбросить',
    docSaveCat: 'Сохранить категорию',
    docSaveSub: 'Сохранить подкатегорию',
    docSaveTpl: 'Сохранить и опубликовать шаблон',
    docParentCat: 'Категория',
    docParentSub: 'Подкатегория',
    docLangFilter: 'Язык шаблона',
    docSchoolTypeFilter: 'Тип учреждения',
    docShiftFilter: 'Сменность',
    docTplFormat: 'Формат документа',
    docFormatWord: 'Word-документ (редактируемый)',
    docFormatPdf: 'PDF / Скан PDF (только просмотр и печать)',
    docEditMode: 'Режим редактирования',
    docEditFull: 'Полное редактирование',
    docEditFields: 'Только поля {{...}}',
    docStatus: 'Статус',
    docStatusPublished: 'Опубликован',
    docStatusDraft: 'Черновик',
    docStrictNative: 'Только в приложении Windows / Android',
    docTplPosHint: 'Особые должности для шаблона (если не выбрано — берутся из категории):',
    docImportFileLabel: 'Импорт готового .docx, .txt или PDF / скана (до 15 МБ):',
    docCatalogTreeTitle: 'Дерево каталога (Категория → Подкатегория → Файлы)',
    orgsHint: 'Найдите учреждение или просмотрите его структуру.',
    orgEditorTitle: 'Добавить или изменить учреждение',
    orgListSchools: 'Учреждения',
    orgListMaorif: 'Отделы образования',
    orgListRaesat: 'Управления образования',
    removeMembership: 'Открепить от учреждения',
    subscriptionControlTitle: 'Тест и срок подписки',
    subscriptionExpiryLabel: 'Реальные дата и время окончания',
    subscriptionExpiryHint: 'Время Таджикистана (UTC+5). Это меняет реальный срок подписки.',
    subscriptionSetExpiry: 'Изменить реальный срок',
    hierarchyTitle: 'Дерево территориальной иерархии (Раёсат → Маориф → Школа)',
    addMaorifUnder: '+ Добавить Маориф',
    addSchoolUnder: '+ Добавить школу',
    unlinkedOrgs: 'Организации без привязки',
    rolesHint: 'Здесь отображаются все пользователи и их логины. Нажмите на логин или «Настроить», чтобы открыть окно прав и доступа (в том числе без оплаты), либо нажмите «+ Новый пользователь» для создания аккаунта.',
    searchByLoginLabel: 'Поиск по логину, телефону, ФИО или школе',
    findUserBtn: 'Найти',
    clearSearchBtn: 'Сбросить',
    filterUserStatus: 'Фильтр оплаты / доступа',
    userFilterAll: 'Все пользователи',
    userFilterUnpaid: 'Без оплаты (Trial / Истёк / Ожидает)',
    userFilterActive: 'С активным доступом',
    userFilterAliya: 'С Алия AI',
    userFilterUnassigned: 'Без школы (новые регистрации)',
    newUserModeBtn: '+ Новый пользователь',
    colUserLogin: 'Логин / Пользователь',
    colAccessBilling: 'Доступ и оплата',
    selectedUserBadge: 'Выбран пользователь:',
    switchToNewUser: '+ Создать нового пользователя',
    grantBoxTitle: 'Права доступа и модули (выдаётся и без оплаты — для тестировщиков и разработки)',
    testerPresetBtn: 'Открыть всё для тестирования (1 год + Алия + Pro)',
    testerPresetApplied: 'Отмечены тестовые права (1 год + Алия + Pro) — нажмите «Сохранить права и доступ».',
    grantFreeAccessLabel: 'Выдать доступ / подписку без оплаты (активировать)',
    grantDurationLabel: 'Срок доступа',
    grantDays30: '30 дней (1 мес.)',
    grantDays90: '90 дней (3 мес.)',
    grantDays180: '180 дней (6 мес.)',
    grantDays365: '365 дней (1 год)',
    grantDays3650: '3650 дней (10 лет / для разработки)',
    grantDaysRevoke: 'Сбросить бесплатную подписку (Истёк — для теста оплаты)',
    grantAliyaLabel: 'Алия AI (+30 TJS — доступ без оплаты)',
    grantProStorageLabel: 'Pro Storage +50 документов (+10 TJS — без оплаты)',
    savePermissionsOnly: 'Сохранить права и доступ',
    usersShowingCount: 'Показано: {shown} из {total} (нажмите на логин, чтобы настроить права)',
    unpaidPill: 'Без оплаты',
    paidActivePill: 'Доступ до {date}',
    unassignedPill: 'Без школы / без прав',
    aliyaActivePill: 'Алия',
    proStoragePill: 'Pro +50',
    selectUserHint: 'Нажмите на логин нужного пользователя в списке или выберите «+ Новый пользователь».',
    savedUserPerms: 'Права и доступ для «{login}» успешно сохранены',
    modalEditTitle: 'Настройка прав и доступа: {login}',
    modalCreateTitle: 'Создание нового пользователя',
    cancelBtn: 'Отмена',
    deleteUserAccount: 'Удалить аккаунт полностью',
    deleteUserShort: 'Удалить',
    confirmDeleteUserTitle: 'Удаление аккаунта',
    confirmDeleteUserMsg: 'Удалить аккаунт «{login}» полностью и безвозвратно?\n\nВсе привязки к организациям, профиль, личные папки, черновики документов, устройства, чеки, заявки и учётная запись будут безвозвратно удалены из базы данных.',
    deletedUserOk: 'Аккаунт «{login}» и все связанные данные полностью удалены',
    licensesHint: 'Лицензия задаёт срок доступа организации, льготный офлайн-период (30 дней) и квоту — сколько всего отдельных логинов и должностей разрешено этой школе.',
    plansHint: 'Настройте индивидуальную цену (основную и как дополнительная должность), срок действия, лимит устройств и право получения отдельного логина для каждой из 24 должностей.',
    orgName: 'Название организации',
    orgNameHint: 'Например: МТМУ № 45 или Отдел образования Дангары',
    orgTypeLabel: 'Тип организации',
    orgTypeHint: 'Нужный уровень в структуре подставится автоматически',
    presetSchool: 'Школа / Учебное учреждение',
    presetMaorif: 'Районный / городской отдел образования (Маориф)',
    presetRaesat: 'Областное / республиканское управление (Раёсат)',
    region: 'Область / Регион',
    regionHint: 'Выберите из подсказки (Хатлон, Суғд, Душанбе и т.д.)',
    district: 'Город / Район',
    districtHint: 'Для областного управления (Раёсат) не заполняется',
    orgParent: 'Вышестоящее ведомство',
    orgParentHint: 'Для школы автоматически подбирается отдел Маориф этого района',
    schoolCode: 'Уникальный код учреждения',
    schoolCodeHint: 'Например: SM-089 (можно оставить пустым — создастся автоматически)',
    generateCode: 'Сгенерировать код',
    cancelEdit: 'Сбросить (новая организация)',
    editingOrgPrefix: 'Редактирование:',
    editOrg: 'Изменить',
    deleteOrg: 'Удалить',
    openRole: 'Логины и роли',
    openLicense: 'Лицензия',
    confirmDeleteOrg: 'Удалить организацию «{name}» ({loc})?',
    confirmForceDelete: 'С организацией «{name}» связаны дочерние учреждения, аккаунты, лицензия или записи.\nУдалить её вместе со всеми привязанными данными безвозвратно?',
    deletedOrg: 'Организация удалена.',
    allKinds: 'Все типы',
    allRegions: 'Все области',
    allDistricts: 'Все города / районы',
    filterRegion: 'Фильтр области',
    filterDistrict: 'Фильтр города / района',
    filterKind: 'Тип организации',
    filterSearch: 'Поиск (название или код)',
    showingCount: 'Показано: {shown} из {total}',
    save: 'Сохранить',
    saved: 'Изменения сохранены.',
    pickUser: 'Выбрать существующий аккаунт (необяз.)',
    newAccountOption: '— Новый пользователь по Email —',
    userEmail: 'Email (логин сотрудника)',
    fullName: 'ФИО сотрудника',
    roleRegionFilter: 'Фильтр области для выбора организации',
    licRegionFilter: 'Фильтр области',
    targetOrg: 'Организация / Школа',
    primaryPosition: 'Основная должность (главный кабинет)',
    accessLevel: 'Права в системе',
    accessLevelHint: 'Выбирается автоматически под должность',
    maxExtraPos: 'Лимит доп. должностей',
    maxExtraHint: '0 = только основная должность; 1..19 = сколько доп. кабинетов разрешено',
    maxDevices: 'Макс. устройств на 1 логин',
    maxDevicesHint: '2 = 1 телефон + 1 компьютер (с доп. должностями до 40)',
    tempPassword: 'Пароль (необязательно)',
    tempPassHint: 'Оставьте пустым для автогенерации пароля новому пользователю',
    issueTempPassword: 'Создать / сбросить временный пароль',
    accountActive: 'Аккаунт активен (вход разрешён)',
    extraPositionsLabel: 'Разрешённые дополнительные должности (кабинеты):',
    loginForbiddenWarn: 'Внимание: в таблице тарифов для этой должности запрещена выдача отдельного логина.',
    loginAllowedOk: 'Этой должности разрешено выдавать отдельный логин и пароль.',
    orgQuotaLine: 'Логины организации: {used} из {max} · Должностей на логин: до {pos} · Устройств: {dev}',
    assignRole: 'Выдать доступ / сохранить пользователя',
    editUser: 'Настроить',
    resetDevices: 'Сбросить устройства',
    unlinkDevice: 'Отвязать',
    resetPassword: 'Новый пароль',
    remove: 'Убрать доступ',
    devicesHeading: 'Активные устройства пользователей (защита от передачи пароля)',
    issuedTitle: 'Данные для входа готовы:',
    copyCredentials: 'Скопировать карточку',
    copiedCredentials: 'Карточка доступа скопирована в буфер обмена.',
    hideCard: 'Скрыть',
    licenseStatus: 'Статус лицензии',
    statusTrial: 'Пробная',
    statusActive: 'Активна',
    statusGrace: 'Льготный офлайн-период',
    statusExpired: 'Истекла',
    statusSuspended: 'Приостановлена',
    planCode: 'Код плана',
    expiresAt: 'Действует до',
    graceDays: 'Льготных офлайн-дней',
    maxAccounts: 'Макс. логинов для организации',
    maxAccountsHint: 'Сколько отдельных логинов можно выдать в эту школу',
    maxPosPerAcc: 'Макс. должностей на 1 логин',
    maxPosPerAccHint: '1 = только основная; 2 = основная + 1 доп. и т.д.',
    defaultMaxDev: 'Устройств на 1 логин (по умолчанию)',
    notes: 'Примечание',
    planTitleTg: 'Название плана (тадж.)',
    planTitleRu: 'Название плана (рус.)',
    planPrice: 'Базовая цена (TJS)',
    planDays: 'Срок (дней)',
    recipientPhone: 'Номер получателя (Амонатбонк / DCity)',
    roleTariffsTitle: 'Индивидуальные тарифы для каждой должности (24 должности)',
    tariffGroupFilter: 'Группа должностей',
    tariffSearch: 'Поиск должности',
    groupAll: 'Все должности (24)',
    groupSchool: 'Школа (20 должностей)',
    groupOffice: 'Отдел образования (2)',
    groupRaesat: 'Управление образования — Раёсат (2)',
    approve30: 'Подтвердить + 30 дн.',
    approve365: 'Подтвердить + 365 дн.',
    reject: 'Отклонить',
    noRows: 'Записей нет.',
    colName: 'Название и код',
    colKind: 'Тип',
    colLocation: 'Область / Район',
    colParent: 'Вышестоящее',
    colUser: 'Сотрудник',
    colOrgPosition: 'Организация и должность',
    colQuotas: 'Квоты (устройства / роли)',
    colDevice: 'Устройство / Кабинет',
    colLastSeen: 'Последний вход',
    colStatus: 'Статус',
    colReceipt: 'Чек / детали оплаты',
    colPosition: 'Должность',
    colBasePrice: 'Основная цена (TJS)',
    colExtraPrice: 'Как доп. (TJS)',
    colDays: 'Дней',
    colDevices: 'Устройств',
    colCanLogin: 'Можно логин',
    colActive: 'Активен',
    colActions: 'Действия',
    activeBadge: 'Активен',
    disabledBadge: 'Отключён',
    roleNames: {
      school_admin: 'Администратор учреждения (полный доступ)',
      director: 'Директор / Руководитель',
      deputy: 'Заместитель',
      staff: 'Сотрудник / Специалист',
      teacher: 'Учитель',
      librarian: 'Библиотекарь',
      maorif: 'Сотрудник отдела Маориф',
      authority_viewer: 'Наблюдатель Управления / Маориф',
      district_observer: 'Инспектор района',
    },
  },
};

const $ = id => document.getElementById(id);
const lang = 'tg';
// Migrate old browser preferences without changing accounts or other stored data.
try { localStorage.setItem('smartmaktab.admin.lang', 'tg'); } catch {}
let theme = localStorage.getItem('smartmaktab.admin.theme') === 'dark' ? 'dark' : 'light';

const t = key => (copy[lang] || copy.tg)[key] || copy.tg[key] || key;
const client = createCloudClient({
  config: getCloudConfig(),
  storage: globalThis.localStorage,
  storageKey: 'smartmaktab.admin.session.v1',
});

const MANAGER_PERM_KEYS = ['orgs', 'verifications', 'roles', 'licenses', 'plans', 'payments', 'documents'];
const PERM_LABEL_KEYS = {
  orgs: 'permOrgs',
  verifications: 'permVerifications',
  roles: 'permRoles',
  licenses: 'permLicenses',
  plans: 'permPlans',
  payments: 'permPayments',
  documents: 'permDocuments',
};

let adminAccess = {
  isSuperAdmin: false,
  isManager: false,
  permissions: [],
  regionScope: null,
};
let activeTab = 'orgs';
let editingOrgId = null;
let orgs = [];
let memberships = [];
let licenses = [];
let plans = [];
let roleTariffs = [...POSITION_CATALOG];
let payments = [];
let pendingVerifications = [];
let locations = [];
let authUsers = [];
let deviceSessions = [];
let adminManagers = [];
let selectedExtraSet = new Set();
let selectedMgrPerms = new Set(['orgs', 'verifications']);
let editingMgrUserId = null;
let mgrPasswordTouched = false;
let selectedRoleUser = null;
let currentAdminUserId = null;
let roleUserSearchQuery = '';
let roleUserStatusFilter = 'all';
let roleOrgKindFilter = 'all';
let blacklistRows = [];
let paySearchQuery = '';
let payStatusFilter = 'all';
let paySortOrder = 'newest';
let docsPanel = null;

function canPerm(perm) {
  if (adminAccess.isSuperAdmin) return true;
  if (!adminAccess.isManager) return false;
  return adminAccess.permissions.includes(perm);
}

function applyTheme(nextTheme = theme) {
  theme = nextTheme === 'dark' ? 'dark' : 'light';
  document.documentElement.dataset.theme = theme;
  try { localStorage.setItem('smartmaktab.admin.theme', theme); } catch {}
  const btn = $('admThemeToggle');
  if (btn) {
    btn.innerHTML = theme === 'dark'
      ? `${smIcon('sun', 15)}<span>${lang === 'ru' ? 'День' : 'Рӯз'}</span>`
      : `${smIcon('moon', 15)}<span>${lang === 'ru' ? 'Ночь' : 'Шаб'}</span>`;
  }
}

let sidebarCollapsed = false;
try { sidebarCollapsed = localStorage.getItem('smartmaktab.admin.sidebarCollapsed') === '1'; } catch {}

function syncSidebarCollapsedState(nextCollapsed = sidebarCollapsed) {
  sidebarCollapsed = Boolean(nextCollapsed);
  try { localStorage.setItem('smartmaktab.admin.sidebarCollapsed', sidebarCollapsed ? '1' : '0'); } catch {}
  const shell = $('admShell');
  const sidebar = $('admSidebar');
  const colBtn = $('admSidebarCollapseBtn');
  const menuBtn = $('admMenuToggle');
  if (shell) shell.classList.toggle('is-sidebar-collapsed', sidebarCollapsed);
  if (sidebar) sidebar.classList.toggle('is-collapsed', sidebarCollapsed);
  if (colBtn) {
    const mobile = window.innerWidth <= 960;
    const iconName = mobile
      ? (sidebarCollapsed ? 'chevronDown' : 'chevronUp')
      : (sidebarCollapsed ? 'panelLeftOpen' : 'panelLeftClose');
    colBtn.innerHTML = smIcon(iconName, 16);
    const lbl = sidebarCollapsed
      ? (lang === 'ru' ? 'Раскрыть панель' : 'Кушодани паҳлӯпанел')
      : (lang === 'ru' ? 'Свернуть панель' : 'Пӯшидани паҳлӯпанел');
    colBtn.title = lbl;
    colBtn.setAttribute('aria-label', lbl);
    colBtn.setAttribute('aria-expanded', String(!sidebarCollapsed));
  }
  if (menuBtn) {
    menuBtn.setAttribute('aria-expanded', String(!sidebarCollapsed));
  }
}

function syncAdminSidebarAndAccess() {
  const roleLbl = $('admRoleLabel');
  const scopeLbl = $('admScopeLabel');
  if (roleLbl) roleLbl.textContent = adminAccess.isSuperAdmin ? t('mgrSuperLabel') : t('mgrRoleLabel');
  if (scopeLbl) scopeLbl.textContent = adminAccess.regionScope || t('mgrAllRegions');
  const btns = [...document.querySelectorAll('.adm-tabs button[data-tab]')];
  for (const btn of btns) {
    const tab = btn.dataset.tab;
    btn.hidden = tab === 'managers' ? !adminAccess.isSuperAdmin : !canPerm(tab);
    const labelTxt = btn.querySelector('.adm-tab-txt')?.textContent?.trim();
    if (labelTxt) btn.title = labelTxt;
  }
  const activeBtn = btns.find(b => b.dataset.tab === activeTab && !b.hidden);
  if (!activeBtn) {
    const firstVisible = btns.find(b => !b.hidden);
    if (firstVisible) showTab(firstVisible.dataset.tab);
  }
  syncSidebarCollapsedState(sidebarCollapsed);
  if (adminAccess.regionScope) {
    const fReg = $('filterRegion');
    if (fReg && !fReg.value) fReg.value = adminAccess.regionScope;
    const oReg = $('orgRegion');
    if (oReg && !oReg.value && !editingOrgId) oReg.value = adminAccess.regionScope;
  }
}

function normalizeDistrictInput(value) {
  const cleaned = String(value || '').trim();
  if (cleaned === 'Дангара') return 'Данғара';
  return cleaned;
}

function setStatus(msg, kind = '') {
  const el = $('admStatus');
  el.textContent = msg;
  el.className = `adm-status${kind ? ` ${kind}` : ''}`;
  el.hidden = !msg;
}

function setMgrFormStatus(msg, kind = '') {
  const el = $('mgrFormStatus');
  if (!el) return;
  el.textContent = msg;
  el.className = `adm-status adm-wide${kind ? ` ${kind}` : ''}`;
  el.hidden = !msg;
}

function formatActionError(err, fallback = 'Error') {
  const code = String(err?.payload?.error || err?.message || '');
  if (/failed to fetch|networkerror|load failed/i.test(code)) {
    return lang === 'ru'
      ? `Не удалось связаться с сервером (${code}). Обновите страницу или проверьте соединение.`
      : `Пайвастшавӣ ба сервер муяссар нашуд (${code}). Саҳифаро нав кунед ё интернетро санҷед.`;
  }
  return code || fallback;
}

function describeManagerError(err) {
  const code = String(err?.payload?.error || err?.message || '');
  if (code === 'invalid_email' || code === 'email_or_user_id_required') return t('mgrErrInvalidLogin');
  if (code === 'password_too_short') return t('mgrErrPassShort');
  if (code === 'super_admin_required') return t('needSuperAdmin');
  return formatActionError(err, 'Error');
}

function clearMgrAutofillIfUntouched() {
  const inp = $('mgrPassword');
  if (!inp || mgrPasswordTouched || editingMgrUserId) return;
  if (document.activeElement !== inp && inp.value) inp.value = '';
}

function orgTypeKey(org) {
  if (!org) return 'school';
  if (org.kind === 'school') return 'school';
  return org.authority_tier === 'raesat' ? 'raesat' : 'maorif';
}

function presetToKindTier(preset) {
  if (preset === 'raesat') return { kind: 'education_authority', authority_tier: 'raesat' };
  if (preset === 'maorif') return { kind: 'education_authority', authority_tier: 'maorif' };
  return { kind: 'school', authority_tier: null };
}

function orgTypeLabel(org) {
  const k = orgTypeKey(org);
  if (k === 'raesat') return t('presetRaesat');
  if (k === 'maorif') return t('presetMaorif');
  return t('presetSchool');
}

function licenseStatusLabel(status) {
  const map = {
    trial: t('statusTrial'),
    active: t('statusActive'),
    grace: t('statusGrace'),
    expired: t('statusExpired'),
    locked: t('statusExpired'),
    suspended: t('statusSuspended'),
    unconfigured: '—',
  };
  return map[status] || status;
}

function roleDisplayLabel(role) {
  return copy[lang]?.roleNames?.[role] || role || '—';
}

function uniqueSorted(values) {
  return [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ru'));
}

function orgById(id) {
  return orgs.find(o => o.id === id);
}

function userById(id) {
  return authUsers.find(u => u.id === id);
}

function orgShortName(id) {
  const o = orgById(id);
  if (!o) return '—';
  return o.school_code ? `${o.name} (${o.school_code})` : o.name;
}

function getActiveUnderpaidSummary(userId, orgId = null) {
  if (!userId) return null;
  const rows = payments.filter(p => (
    p.submitted_by === userId
    && (!orgId || p.organization_id === orgId)
    && p.status === 'underpaid'
  ));
  if (!rows.length) return null;
  const paidTotal = rows.reduce((s, r) => s + (Number(r.amount_declared) || 0), 0);
  const expectedAmt = Math.max(
    0,
    ...rows.map(r => Number(r.expected_amount ?? r.ocr_payload?.expected_amount_tjs ?? r.ocr_payload?.expected_amount ?? 0)),
  );
  const explicitShortfall = Math.max(
    0,
    ...rows.map(r => Number(r.shortfall_amount ?? r.ocr_payload?.shortfall_amount_tjs ?? 0)),
  );
  const shortfall = expectedAmt > paidTotal
    ? Number((expectedAmt - paidTotal).toFixed(2))
    : Number(explicitShortfall.toFixed(2));
  return {
    count: rows.length,
    paidTotal: Number(paidTotal.toFixed(2)),
    expectedAmt: Number(expectedAmt.toFixed(2)),
    shortfall,
    rows,
  };
}

function renderSummaryBar() {
  const bar = $('admSummaryBar');
  if (!bar) return;
  const raesatCnt = orgs.filter(o => orgTypeKey(o) === 'raesat').length;
  const maorifCnt = orgs.filter(o => orgTypeKey(o) === 'maorif').length;
  const schoolCnt = orgs.filter(o => orgTypeKey(o) === 'school').length;
  const pendingVerifCnt = pendingVerifications.length;
  const pendingPayCnt = payments.filter(p => p.status === 'pending').length;
  const underpaidPayCnt = payments.filter(p => p.status === 'underpaid').length;
  const actionablePayCnt = pendingPayCnt + underpaidPayCnt;

  const items = [
    [raesatCnt, t('statRaesat')],
    [maorifCnt, t('statMaorif')],
    [schoolCnt, t('statSchools')],
    [memberships.length, t('statAccounts')],
    [pendingVerifCnt, t('statPendingVerif')],
    [actionablePayCnt, t('statPendingPay')],
  ];
  bar.replaceChildren(...items.map(([num, label], idx) => {
    const card = document.createElement('div');
    card.className = `adm-stat${idx === 5 && underpaidPayCnt > 0 ? ' is-danger-stat' : ''}`;
    const strong = document.createElement('strong');
    strong.textContent = String(num);
    const span = document.createElement('span');
    span.textContent = label;
    card.append(strong, span);
    return card;
  }));

  const verifBadge = $('admTabBadgeVerif');
  if (verifBadge) {
    verifBadge.textContent = pendingVerifCnt > 0 ? String(pendingVerifCnt) : '';
    verifBadge.hidden = pendingVerifCnt === 0;
  }
  const payBadge = $('admTabBadgePay');
  if (payBadge) {
    payBadge.textContent = actionablePayCnt > 0 ? String(actionablePayCnt) : '';
    payBadge.hidden = actionablePayCnt === 0;
    payBadge.classList.toggle('is-danger-alert', underpaidPayCnt > 0);
  }
}

function applyTranslations() {
  document.documentElement.lang = lang;
  for (const el of document.querySelectorAll('[data-t]')) {
    const forceTg = Boolean(el.closest('[data-pane="documents"]'));
    el.textContent = forceTg ? (copy.tg[el.dataset.t] ?? t(el.dataset.t)) : t(el.dataset.t);
  }
  applyTheme(theme);
  renderRoleAccessOptions();
  renderSummaryBar();
  renderFilterSelects();
  renderUserPicker();
  renderOrgSelects();
  renderOrgParentOptions();
  renderPositionControls();
  renderManagerControls();
  renderEditBanner();
  syncAdminSidebarAndAccess();
  renderTables();
  syncRoleEditorModeUi();
  docsPanel?.rerenderLabels?.();
}

function renderRoleAccessOptions() {
  const sel = $('roleName');
  const prev = sel.value;
  const allowedRoles = ['school_admin', 'director', 'deputy', 'staff', 'teacher', 'maorif', 'authority_viewer'];
  sel.replaceChildren(...allowedRoles.map(r => new Option(roleDisplayLabel(r), r)));
  if (allowedRoles.includes(prev)) sel.value = prev;
  else sel.value = 'school_admin';
}

function showTab(name) {
  const targetBtn = document.querySelector(`.adm-tabs button[data-tab="${name}"]`);
  if (targetBtn && targetBtn.hidden) {
    const firstVisible = document.querySelector('.adm-tabs button[data-tab]:not([hidden])');
    if (firstVisible) name = firstVisible.dataset.tab;
  }
  activeTab = name;
  for (const btn of document.querySelectorAll('.adm-tabs button')) {
    btn.setAttribute('aria-selected', btn.dataset.tab === name ? 'true' : 'false');
  }
  for (const pane of document.querySelectorAll('[data-pane]')) {
    pane.hidden = pane.dataset.pane !== name;
  }
  if (name === 'managers') {
    clearMgrAutofillIfUntouched();
    setTimeout(clearMgrAutofillIfUntouched, 80);
  }
  if (window.innerWidth <= 960) {
    syncSidebarCollapsedState(true);
  }
}

function generateSchoolCode(name = '', current = '') {
  const numMatch = `${current} ${name}`.match(/(?:SM-|№\s*)(\d{1,3})/i);
  const prefix = numMatch ? `SM-${numMatch[1].padStart(3, '0')}` : 'SM';
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  const suffix = Array.from(bytes, b => chars[b % chars.length]).join('');
  return `${prefix}-${suffix}`;
}

function renderEditBanner() {
  const banner = $('orgEditBanner');
  if (!editingOrgId) {
    banner.hidden = true;
    return;
  }
  const org = orgById(editingOrgId);
  banner.hidden = false;
  $('orgEditLabel').textContent = `${t('editingOrgPrefix')} ${org ? org.name : ''}${org?.school_code ? ` (${org.school_code})` : ''}`;
}

function startEditingOrg(org) {
  $('orgEditorBox').open = true;
  editingOrgId = org.id;
  $('orgName').value = org.name || '';
  $('orgTypePreset').value = orgTypeKey(org);
  $('orgRegion').value = org.region_name || '';
  $('orgDistrict').value = org.district_name || '';
  if ($('orgJamoat')) $('orgJamoat').value = org.jamoat_name || '';
  if ($('orgVillage')) $('orgVillage').value = org.village_name || '';
  $('orgCode').value = org.school_code || '';
  renderOrgParentOptions(org.parent_id || '');
  renderDatalists();
  renderEditBanner();
  $('orgName').focus();
}

function resetOrgEditor() {
  editingOrgId = null;
  $('orgForm').reset();
  $('orgTypePreset').value = 'school';
  renderOrgParentOptions();
  renderDatalists();
  renderEditBanner();
}

function renderOrgParentOptions(explicitValue) {
  const preset = $('orgTypePreset').value;
  const region = $('orgRegion').value.trim();
  const district = normalizeDistrictInput($('orgDistrict').value);
  const parentSel = $('orgParent');
  const distInput = $('orgDistrict');
  const jamInput = $('orgJamoat');
  const vilInput = $('orgVillage');

  if (preset === 'raesat') {
    distInput.disabled = true;
    if (jamInput) jamInput.disabled = true;
    if (vilInput) vilInput.disabled = true;
    parentSel.disabled = true;
    parentSel.replaceChildren(new Option('—', ''));
    return;
  }

  distInput.disabled = false;
  if (jamInput) jamInput.disabled = preset !== 'school';
  if (vilInput) vilInput.disabled = preset !== 'school';
  parentSel.disabled = false;

  const candidates = orgs.filter(o => {
    if (o.id === editingOrgId) return false;
    if (preset === 'maorif') return orgTypeKey(o) === 'raesat';
    return o.kind === 'education_authority';
  }).filter(o => !region || !o.region_name || o.region_name === region);

  candidates.sort((a, b) => {
    const score = item => {
      let s = 0;
      if (district && item.district_name === district) s -= 4;
      if (region && item.region_name === region) s -= 2;
      if (orgTypeKey(item) === 'maorif') s -= 1;
      return s;
    };
    return score(a) - score(b) || a.name.localeCompare(b.name, 'ru');
  });

  const prev = explicitValue !== undefined ? explicitValue : parentSel.value;
  parentSel.replaceChildren(
    new Option('—', ''),
    ...candidates.map(a => new Option(
      `${a.name}${a.district_name ? ` · ${a.district_name}` : (a.region_name ? ` · ${a.region_name}` : '')}`,
      a.id,
    )),
  );
  if (prev && candidates.some(c => c.id === prev)) {
    parentSel.value = prev;
  } else if (!editingOrgId && preset === 'school' && district) {
    const autoParent = candidates.find(c => orgTypeKey(c) === 'maorif' && c.district_name === district);
    if (autoParent) parentSel.value = autoParent.id;
  } else if (!editingOrgId && preset === 'maorif' && region) {
    const autoRaesat = candidates.find(c => orgTypeKey(c) === 'raesat' && c.region_name === region);
    if (autoRaesat) parentSel.value = autoRaesat.id;
  }
}

function showIssuedCredentials(data, {inModal=false}={}) {
  if (!data) {
    $('issuedAccessCard').hidden = true;
    return;
  }
  const org = orgById(data.organization_id);
  const posLabel = data.primary_position ? formatPositionTitle(data.primary_position, lang) : '';
  const extraList = Array.isArray(data.extra_positions) && data.extra_positions.length
    ? data.extra_positions.map(p => formatPositionTitle(p, lang)).join(', ')
    : '';
  const lines = [
    `${t('targetOrg')}: ${org ? org.name : '—'}${org?.school_code ? ` (${org.school_code})` : ''}`,
    posLabel ? `${t('primaryPosition')}: ${posLabel}` : null,
    extraList ? `${t('extraPositionsLabel')} ${extraList}` : null,
    data.max_devices ? `${t('maxDevices')}: ${data.max_devices}` : null,
    `${t('email')}: ${data.email || '—'}`,
    data.temporary_password ? `${t('tempPassword')}: ${data.temporary_password}` : null,
  ].filter(Boolean);
  $('issuedAccessTitle').textContent = t('issuedTitle');
  $('issuedAccessText').textContent = lines.join('\n');
  $('issuedAccessCard').hidden = false;
  if (inModal && !$('roleEditorModal').hidden) {
    $('roleModalIssuedText').textContent=lines.join('\n');
    $('roleModalIssued').hidden=false;
    $('issuedAccessCard').hidden=true;$('issuedAccessText').textContent='';
    $('roleModalIssued').scrollIntoView({block:'nearest'});
    $('roleModalIssuedCopy').focus({preventScroll:true});
  }
}

async function refreshAll() {
  if (!client.session?.access_token) return;
  try {
    const canRoles = canPerm('roles');
    const canLic = canPerm('licenses');
    const canPlans = canPerm('plans');
    const canPay = canPerm('payments');
    const canVerif = canPerm('verifications');
    const canDocs = canPerm('documents');

    const [o, m, l, pl, rt, pRpc, pFallback, blRows, ds, pv, locRows, uRes, mgrRows] = await Promise.all([
      client.select('organizations', 'select=id,name,kind,parent_id,authority_tier,region_name,district_name,jamoat_name,village_name,verification_status,school_code&order=name.asc').catch(() => []),
      (canRoles || canLic)
        ? client.select('school_memberships', 'select=id,user_id,organization_id,role,primary_position,extra_positions,max_extra_positions,max_devices,account_active,aliya_enabled,aliya_expires_at,storage_pack_count,storage_pack_expires_at,custom_method_name,verification_status,subscription_status,subscription_expires_at,subscription_test_locked,created_at&order=created_at.desc')
        : Promise.resolve([]),
      (canRoles || canLic)
        ? client.select('school_licenses', 'select=id,organization_id,status,plan_code,starts_at,expires_at,grace_days,max_accounts,max_positions_per_account,default_max_devices,notes,updated_at&order=updated_at.desc').catch(() => [])
        : Promise.resolve([]),
      canPlans ? client.getPaymentPlans().catch(() => []) : Promise.resolve([]),
      (canRoles || canPlans) ? client.getRoleTariffs().catch(() => POSITION_CATALOG) : Promise.resolve([...POSITION_CATALOG]),
      canPay
        ? client.adminListPaymentSubmissions({ p_limit: 500 }).catch(() => [])
        : Promise.resolve([]),
      (canPay || canRoles)
        ? client.select('payment_submissions', 'select=id,organization_id,submitted_by,provider_code,receipt_hash,amount_declared,expected_amount,shortfall_amount,currency,ocr_text,ocr_confidence,transaction_id,recipient_account,status_confirmed,plan_code,include_aliya,storage_pack_count,ocr_payload,status,review_note,created_at&order=created_at.desc').catch(() => [])
        : Promise.resolve([]),
      canPay
        ? client.adminListBlacklist().catch(() => [])
        : Promise.resolve([]),
      canRoles
        ? client.select('user_device_sessions', 'select=id,user_id,organization_id,device_id,device_kind,device_label,is_active,first_seen_at,last_seen_at&order=last_seen_at.desc')
        : Promise.resolve([]),
      canVerif ? client.getPendingAccountVerifications(null).catch(() => []) : Promise.resolve([]),
      client.getTajikistanLocations().catch(() => []),
      canRoles ? client.adminUsers({ action: 'list_users' }).catch(() => ({ users: [] })) : Promise.resolve({ users: [] }),
      adminAccess.isSuperAdmin ? client.adminListAdminManagers().catch(() => []) : Promise.resolve([]),
    ]);
    orgs = o || [];
    memberships = m || [];
    licenses = l || [];
    plans = pl || [];
    roleTariffs = rt?.length ? rt : [...POSITION_CATALOG];
    payments = (Array.isArray(pRpc) && pRpc.length) ? pRpc : (pFallback || []);
    blacklistRows = Array.isArray(blRows) ? blRows : [];
    deviceSessions = ds || [];
    pendingVerifications = Array.isArray(pv) ? pv : [];
    locations = Array.isArray(locRows) ? locRows : [];
    authUsers = Array.isArray(uRes?.users) ? uRes.users : [];
    adminManagers = Array.isArray(mgrRows) ? mgrRows : [];
    renderSummaryBar();
    renderFilterSelects();
    renderDatalists();
    renderUserPicker();
    renderOrgSelects();
    renderOrgParentOptions();
    renderPositionControls();
    renderManagerControls();
    renderEditBanner();
    syncAdminSidebarAndAccess();
    if (selectedRoleUser?.userId) {
      const stillExists = authUsers.find(u => u.id === selectedRoleUser.userId);
      if (stillExists) {
        const refreshedMem = memberships.find(mm => mm.user_id === stillExists.id && (!selectedRoleUser.orgId || mm.organization_id === selectedRoleUser.orgId))
          || memberships.find(mm => mm.user_id === stillExists.id)
          || null;
        selectUserForPermissions(stillExists, refreshedMem, { openModal: false });
      } else {
        resetRoleFormToCreateMode({ openModal: false });
      }
    } else {
      syncRoleEditorModeUi();
    }
    renderTables();
    if (canDocs) await docsPanel?.refresh?.();
    return true;
  } catch (err) {
    setStatus(formatActionError(err), 'error');
    return false;
  }
}

function renderDatalists() {
  const mergedLocs = [...FALLBACK_TAJIKISTAN_LOCATIONS, ...(Array.isArray(locations) ? locations : [])]
    .filter(row => !/маркази\s+ш\.\s*душанбе/i.test(String(row?.district_name || '')));
  const curReg = $('orgRegion')?.value?.trim() || '';
  const curDist = normalizeDistrictInput($('orgDistrict')?.value || '');
  const curJam = $('orgJamoat')?.value?.trim() || '';
  const regions = uniqueSorted([...orgs.map(o => o.region_name), ...getRegionNames(mergedLocs)]);
  const districts = uniqueSorted([
    ...orgs.map(o => o.district_name),
    ...(curReg ? getDistrictNames(curReg, mergedLocs) : getRegionNames(mergedLocs).flatMap(r => getDistrictNames(r, mergedLocs))),
  ]).filter(d => !/маркази\s+ш\.\s*душанбе/i.test(d));
  const jamoats = (curReg && curDist) ? getJamoatsForDistrict(curReg, curDist, mergedLocs) : [];
  const villages = (curReg && curDist && curJam) ? getVillagesForJamoat(curReg, curDist, curJam, mergedLocs) : [];
  $('regionDatalist').replaceChildren(...regions.map(r => Object.assign(document.createElement('option'), { value: r })));
  $('districtDatalist').replaceChildren(...districts.map(d => Object.assign(document.createElement('option'), { value: d })));
  $('jamoatDatalist')?.replaceChildren(...jamoats.map(j => Object.assign(document.createElement('option'), { value: j })));
  $('villageDatalist')?.replaceChildren(...villages.map(v => Object.assign(document.createElement('option'), { value: v })));
}

function renderFilterSelects() {
  const regions = uniqueSorted(orgs.map(o => o.region_name));
  const fReg = $('filterRegion');
  const prevFReg = fReg.value;
  fReg.replaceChildren(new Option(t('allRegions'), ''), ...regions.map(r => new Option(r, r)));
  if (regions.includes(prevFReg)) fReg.value = prevFReg;

  const districts = uniqueSorted(
    orgs.filter(o => !fReg.value || o.region_name === fReg.value).map(o => o.district_name),
  );
  const fDist = $('filterDistrict');
  const prevFDist = fDist.value;
  fDist.replaceChildren(new Option(t('allDistricts'), ''), ...districts.map(d => new Option(d, d)));
  if (districts.includes(prevFDist)) fDist.value = prevFDist;

  for (const regFilterId of ['roleRegionFilter', 'licRegionFilter']) {
    const sel = $(regFilterId);
    const prev = sel.value;
    sel.replaceChildren(new Option(t('allRegions'), ''), ...regions.map(r => new Option(r, r)));
    if (regions.includes(prev)) sel.value = prev;
  }
}

function renderUserPicker() {
  const sel = $('roleUserPick');
  const prev = sel.value;
  sel.replaceChildren(
    new Option(t('newAccountOption'), ''),
    ...authUsers.map(u => new Option(`${u.email || ''}${u.full_name ? ` · ${u.full_name}` : ''}`, u.id)),
  );
  if (authUsers.some(u => u.id === prev)) sel.value = prev;
}

function formatOrgOptionLabel(o) {
  const parts = [o.name];
  if (o.school_code) parts.push(`[${o.school_code}]`);
  if (o.district_name) parts.push(o.district_name);
  else if (o.region_name) parts.push(o.region_name);
  return parts.join(' · ');
}

function renderOrgSelects() {
  const roleRegion = $('roleRegionFilter').value;
  const roleKind = $('roleModalOrgKindFilter')?.value || 'all';
  const distSel = $('roleModalDistrictFilter');
  if (distSel) {
    const prevDist = distSel.value;
    const availDists = uniqueSorted(
      orgs.filter(o => (!roleRegion || o.region_name === roleRegion) && (roleKind === 'all' || orgTypeKey(o) === roleKind)).map(o => o.district_name),
    );
    distSel.replaceChildren(new Option(t('allDistricts'), ''), ...availDists.map(d => new Option(d, d)));
    if (availDists.includes(prevDist)) distSel.value = prevDist;
  }
  const roleDist = distSel?.value || '';
  const roleOrgCandidates = orgs.filter(o =>
    (!roleRegion || o.region_name === roleRegion)
    && (!roleDist || o.district_name === roleDist)
    && (roleKind === 'all' || orgTypeKey(o) === roleKind),
  );
  const roleSel = $('roleOrg');
  const prevRole = roleSel.value;
  roleSel.replaceChildren(...roleOrgCandidates.map(o => new Option(formatOrgOptionLabel(o), o.id)));
  if (roleOrgCandidates.some(o => o.id === prevRole)) {
    roleSel.value = prevRole;
  } else {
    const preferred = (roleKind === 'all'
      ? roleOrgCandidates.find(o => orgTypeKey(o) === 'school')
      : roleOrgCandidates[0]) || roleOrgCandidates[0];
    if (preferred) roleSel.value = preferred.id;
  }
  const jumpBtn = $('roleJumpCreateAuthorityBtn');
  if (jumpBtn) {
    jumpBtn.hidden = !(roleOrgCandidates.length === 0 && (roleKind === 'maorif' || roleKind === 'raesat'));
    jumpBtn.textContent = roleKind === 'raesat'
      ? (lang === 'ru' ? '+ Создать Раёсат в этой области' : '+ Таъсиси Раёсат дар ин вилоят')
      : (lang === 'ru' ? '+ Создать Отдел маорифа в этом районе' : '+ Таъсиси Шуъбаи маориф дар ин ноҳия');
  }

  const licRegion = $('licRegionFilter').value;
  const licCandidates = orgs.filter(o => !licRegion || o.region_name === licRegion);
  const licSel = $('licOrg');
  const prevLic = licSel.value;
  licSel.replaceChildren(...licCandidates.map(o => new Option(formatOrgOptionLabel(o), o.id)));
  if (licCandidates.some(o => o.id === prevLic)) licSel.value = prevLic;
  renderOrgQuotaBanner();
}

function renderOrgQuotaBanner() {
  const orgId = $('roleOrg').value;
  const noteEl = $('roleOrgQuotaInfo');
  if (!orgId) {
    noteEl.textContent = '';
    return;
  }
  const lic = licenses.find(l => l.organization_id === orgId);
  const used = memberships.filter(m => m.organization_id === orgId && m.account_active !== false).length;
  const maxAcc = lic?.max_accounts ?? 1;
  const maxPos = lic?.max_positions_per_account ?? 1;
  const defDev = lic?.default_max_devices ?? 2;
  noteEl.textContent = t('orgQuotaLine')
    .replace('{used}', String(used))
    .replace('{max}', String(maxAcc))
    .replace('{pos}', String(maxPos))
    .replace('{dev}', String(defDev));
  noteEl.className = `adm-quota-note${used >= maxAcc ? ' warn' : ''}`;
}

function renderPositionControls() {
  const org = orgById($('roleOrg').value);
  const list = getPositionsForOrg(org, roleTariffs);
  const primarySel = $('rolePrimaryPos');
  const prevPrimary = primarySel.value;
  primarySel.replaceChildren(...list.map(p => {
    const title = lang === 'ru' ? p.title_ru : p.title_tg;
    const price = Number(p.base_price_tjs ?? 10).toFixed(2);
    const lockTag = p.can_receive_login === false ? ' [без логина]' : '';
    return new Option(`${title} (${price} TJS)${lockTag}`, p.position_code);
  }));
  if (list.some(p => p.position_code === prevPrimary)) {
    primarySel.value = prevPrimary;
  } else if (list.length) {
    primarySel.value = list[0].position_code;
  }

  const chosenCode = primarySel.value;
  const chosenTariff = roleTariffs.find(r => r.position_code === chosenCode) || list[0];
  const loginHint = $('roleLoginAllowedHint');
  if (chosenTariff?.can_receive_login === false) {
    loginHint.textContent = t('loginForbiddenWarn');
    loginHint.style.color = 'var(--warn)';
  } else {
    loginHint.textContent = t('loginAllowedOk');
    loginHint.style.color = 'var(--sub)';
  }

  selectedExtraSet.delete(chosenCode);
  const extraBox = $('roleExtraPositionsBox');
  const extrasList = list.filter(p => p.position_code !== chosenCode);
  extraBox.replaceChildren(...extrasList.map(p => {
    const lbl = document.createElement('label');
    lbl.className = 'adm-check';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.value = p.position_code;
    cb.checked = selectedExtraSet.has(p.position_code);
    cb.addEventListener('change', () => {
      if (cb.checked) selectedExtraSet.add(p.position_code);
      else selectedExtraSet.delete(p.position_code);
      if (Number($('roleMaxExtra').value || 0) < selectedExtraSet.size) {
        $('roleMaxExtra').value = String(selectedExtraSet.size);
      }
    });
    const span = document.createElement('span');
    span.textContent = `${lang === 'ru' ? p.title_ru : p.title_tg} (+${Number(p.extra_price_tjs ?? 5).toFixed(2)} TJS)`;
    lbl.append(cb, span);
    return lbl;
  }));
}

function displayLoginOfUser(u) {
  if (!u) return '—';
  if (u.login_name) return String(u.login_name).trim();
  const em = String(u.email || '').trim();
  return em.endsWith('@login.smartmaktab.tj') ? em.replace(/@login\.smartmaktab\.tj$/, '') : (em || '—');
}

function isMembershipPaidActive(m) {
  if (!m) return false;
  if (m.subscription_status !== 'active') return false;
  if (!m.subscription_expires_at) return false;
  const ts = Date.parse(m.subscription_expires_at);
  return Number.isFinite(ts) && ts > Date.now();
}

function isProStorageActive(m) {
  if (!m) return false;
  if (Number(m.storage_pack_count || 0) <= 0) return false;
  if (!m.storage_pack_expires_at) return true;
  const ts = Date.parse(m.storage_pack_expires_at);
  return Number.isFinite(ts) && ts > Date.now();
}

function syncGrantDaysVisibility() {
  const grantCb = $('roleGrantFreeAccess');
  const daysSel = $('roleGrantDays');
  const wrap = $('roleGrantDaysWrap');
  if (!grantCb || !daysSel) return;
  daysSel.disabled = !grantCb.checked;
  if (wrap) wrap.style.opacity = grantCb.checked ? '1' : '0.6';
}

function setRoleFormStatus(msg, kind = '') {
  const el = $('roleFormStatus');
  if (!el) return;
  el.textContent = msg;
  el.className = `adm-status adm-wide${kind ? ` ${kind}` : ''}`;
  el.hidden = !msg;
}

let roleModalReturnFocus = null;
function openRoleEditorModal({ focusId = '' } = {}) {
  const modal = $('roleEditorModal');
  if (!modal) return;
  if (modal.hidden) roleModalReturnFocus = document.activeElement;
  setRoleFormStatus('');
  modal.hidden = false;
  syncRoleEditorModeUi();
  setTimeout(() => ($(focusId) || $('roleModalCloseBtn'))?.focus(), 10);
}

function closeRoleEditorModal() {
  const modal = $('roleEditorModal');
  const wasOpen = Boolean(modal && !modal.hidden);
  $('roleModalIssuedText').textContent='';
  $('roleModalIssued').hidden=true;
  if (modal) modal.hidden = true;
  setRoleFormStatus('');
  selectedRoleUser = null;
  renderTables();
  if (wasOpen) {
    const target = roleModalReturnFocus;
    roleModalReturnFocus = null;
    if (target && document.contains(target)) setTimeout(() => target.focus(), 0);
  }
}

function trapModalFocus(modal, event) {
  if (!modal || event.key !== 'Tab') return;
  const items = [...modal.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')]
    .filter(el => !el.disabled && el.getClientRects().length > 0);
  if (!items.length) return;
  const first = items[0];
  const last = items[items.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

function syncRoleEditorModeUi() {
  const selectedCard = $('roleSelectedCard');
  const newAccBox = $('roleNewAccountBox');
  const loginInput = $('roleUserId');
  const submitBtn = $('roleSubmitBtn');
  const subBadge = $('roleSelectedSubBadge');
  const subHint = $('roleCurrentSubHint');
  const modalTitle = $('roleModalTitle');
  const resetPassBtn = $('roleModalResetPassBtn');
  const resetDevBtn = $('roleModalResetDevBtn');
  const removeMembershipBtn = $('roleModalRemoveMembershipBtn');
  const deleteUserBtn = $('roleDeleteUserBtn');

  if (selectedRoleUser) {
    if (selectedCard) selectedCard.hidden = false;
    if (newAccBox) {
      newAccBox.hidden = true;
      for (const ctrl of newAccBox.querySelectorAll('input, select')) {
        ctrl.disabled = true;
      }
    }
    if (loginInput) loginInput.required = false;
    if (submitBtn) submitBtn.textContent = t('savePermissionsOnly');
    if (modalTitle) {
      modalTitle.textContent = t('modalEditTitle').replace('{login}', selectedRoleUser.loginName || '—');
    }
    const isSelfAdmin = Boolean(currentAdminUserId && selectedRoleUser.userId === currentAdminUserId);
    if (resetPassBtn) resetPassBtn.hidden = false;
    if (resetDevBtn) resetDevBtn.hidden = !selectedRoleUser.orgId;
    if (removeMembershipBtn) removeMembershipBtn.hidden = !selectedRoleUser.membershipId;
    if (deleteUserBtn) deleteUserBtn.hidden = isSelfAdmin;

    const mem = selectedRoleUser.membershipId
      ? memberships.find(mm => mm.id === selectedRoleUser.membershipId)
      : memberships.find(mm => mm.user_id === selectedRoleUser.userId && (!selectedRoleUser.orgId || mm.organization_id === selectedRoleUser.orgId)) || null;
    const paid = isMembershipPaidActive(mem);
    const controls = $('roleSubscriptionControls');
    controls.hidden = !mem;
    if (mem) {
      const expiryMs = Date.parse(mem.subscription_expires_at || '');
      const display = Number.isFinite(expiryMs) ? new Date(expiryMs + 5 * 3600000).toISOString().slice(0, 16) : '';
      $('roleSubscriptionExpiry').value = display;
      $('roleSubscriptionState').textContent = lang === 'ru'
        ? `Реальный срок: ${display ? display.replace('T', ' ') : 'не задан'} (UTC+5). ${mem.subscription_test_locked ? 'Тестовая блокировка включена.' : 'Тестовая блокировка выключена.'}`
        : `Муҳлати воқеӣ: ${display ? display.replace('T', ' ') : 'муқаррар нашудааст'} (UTC+5). ${mem.subscription_test_locked ? 'Маҳдудияти санҷишӣ фаъол аст.' : 'Маҳдудияти санҷишӣ хомӯш аст.'}`;
      const lockNotice = $('roleTestLockNotice');
      lockNotice.hidden = !mem.subscription_test_locked;
      lockNotice.textContent = lang === 'ru'
        ? 'Доступ ограничен для проверки. Оплаченный срок не изменён.'
        : 'Дастрасӣ барои санҷиш маҳдуд карда шуд. Муҳлати пардохтшуда тағйир наёфтааст.';
      const lockBtn = $('roleTestSubscriptionBtn');
      lockBtn.textContent = mem.subscription_test_locked
        ? (lang === 'ru' ? 'Снять тестовую блокировку' : 'Аз маҳдудият гирифтан')
        : (lang === 'ru' ? 'Заблокировать для теста' : 'Маҳдуд кардан барои санҷиш');
      lockBtn.classList.toggle('adm-test-unlock', !!mem.subscription_test_locked);
    }
    if (subBadge) {
      subBadge.className = `pill${mem?.subscription_test_locked ? ' danger' : !mem || !paid ? ' warn' : ''}`;
      subBadge.textContent = !mem
        ? t('unassignedPill')
        : mem.subscription_test_locked
          ? (lang === 'ru' ? 'Тестовая блокировка' : 'Маҳдудияти санҷишӣ')
          : paid
            ? t('paidActivePill').replace('{date}', String(mem.subscription_expires_at).slice(0, 10))
            : `${t('unpaidPill')} (${mem.subscription_status || 'trial'})`;
    }
    if (subHint) {
      if (!mem) {
        subHint.textContent = lang === 'ru'
          ? 'Пользователь ещё не привязан к школе. Выберите школу, должность и срок доступа (по умолчанию выставлен 1 год без оплаты).'
          : 'Корбар ҳанӯз ба мактаб пайваст нест. Мактаб, вазифа ва муҳлати дастрасиро интихоб кунед.';
      } else if (mem.subscription_test_locked) {
        subHint.textContent = lang === 'ru'
          ? 'Тестовая блокировка включена. После её снятия доступ зависит от реального срока и статуса подписки.'
          : 'Маҳдудияти санҷишӣ фаъол аст. Пас аз бекор кардани он, дастрасӣ аз муҳлат ва ҳолати воқеии обуна вобаста аст.';
      } else if (paid) {
        subHint.textContent = lang === 'ru'
          ? `Подписка активна до ${String(mem.subscription_expires_at).slice(0, 10)}. Оставьте галочку снятой, чтобы не менять срок, или выберите новый срок.`
          : `Дастрасӣ то ${String(mem.subscription_expires_at).slice(0, 10)} фаъол аст. Агар муҳлатро иваз кардан нахоҳед, қайдро холӣ монед.`;
      } else {
        subHint.textContent = lang === 'ru'
          ? 'Сейчас у пользователя нет оплаченной подписки. Отметьте «Выдать доступ без оплаты» или нажмите «Всё для тестирования», чтобы открыть доступ сразу.'
          : 'Ин корбар ҳоло обунаи фаъол надорад. Барои кушодани дастрасии бе пардохт қайдро гузоред ё «Ҳамаи дастрасӣ барои тест»-ро пахш кунед.';
      }
    }
  } else {
    if (selectedCard) selectedCard.hidden = true;
    $('roleSubscriptionControls').hidden = true;
    if (newAccBox) {
      newAccBox.hidden = false;
      for (const ctrl of newAccBox.querySelectorAll('input, select')) {
        ctrl.disabled = false;
      }
    }
    if (loginInput) loginInput.required = true;
    if (submitBtn) submitBtn.textContent = t('assignRole');
    if (modalTitle) modalTitle.textContent = t('modalCreateTitle');
    if (resetPassBtn) resetPassBtn.hidden = true;
    if (resetDevBtn) resetDevBtn.hidden = true;
    if (removeMembershipBtn) removeMembershipBtn.hidden = true;
    if (deleteUserBtn) deleteUserBtn.hidden = true;
    if (subHint) subHint.textContent = t('selectUserHint');
  }
  syncGrantDaysVisibility();
}

function selectUserForPermissions(userObj, m = null, { openModal = true } = {}) {
  if (!userObj) return;
  $('roleModalIssuedText').textContent='';$('roleModalIssued').hidden=true;
  const loginName = displayLoginOfUser(userObj);
  selectedRoleUser = {
    userId: userObj.id,
    loginName,
    email: userObj.email || '',
    fullName: userObj.full_name || '',
    membershipId: m?.id || null,
    orgId: m?.organization_id || null,
    proPackCount: Number(m?.storage_pack_count || 0),
  };

  if ($('roleSelectedLoginText')) {
    $('roleSelectedLoginText').textContent = `${loginName}${userObj.full_name ? ` · ${userObj.full_name}` : ''}`;
  }
  if ($('roleUserPick')) $('roleUserPick').value = userObj.id;
  $('roleUserId').value = loginName;
  $('roleFullName').value = userObj.full_name || '';
  $('roleTempPassword').value = '';
  $('roleResetPass').checked = false;

  $('roleRegionFilter').value = '';
  renderOrgSelects();
  if (m?.organization_id && [...$('roleOrg').options].some(o => o.value === m.organization_id)) {
    $('roleOrg').value = m.organization_id;
  } else {
    const preferredOpt = [...$('roleOrg').options].find(o => {
      const org = orgById(o.value);
      return org && orgTypeKey(org) === 'school';
    }) || $('roleOrg').options[0];
    if (preferredOpt) $('roleOrg').value = preferredOpt.value;
  }
  renderOrgQuotaBanner();

  selectedExtraSet = new Set(Array.isArray(m?.extra_positions) ? m.extra_positions : []);
  renderPositionControls();
  if (m?.primary_position && [...$('rolePrimaryPos').options].some(o => o.value === m.primary_position)) {
    $('rolePrimaryPos').value = m.primary_position;
  }
  renderPositionControls();
  $('roleName').value = m?.role || getRoleForPosition($('rolePrimaryPos').value || 'school-teacher') || 'teacher';
  $('roleMaxExtra').value = String(m?.max_extra_positions ?? selectedExtraSet.size ?? 0);
  $('roleMaxDevices').value = String(m?.max_devices ?? 2);
  $('roleAccountActive').checked = m ? m.account_active !== false : true;
  if ($('roleAliyaEnabled')) $('roleAliyaEnabled').checked = m?.aliya_enabled === true;
  if ($('roleProStorageEnabled')) $('roleProStorageEnabled').checked = isProStorageActive(m);
  if ($('roleGrantFreeAccess')) $('roleGrantFreeAccess').checked = m === null;
  if ($('roleGrantDays')) $('roleGrantDays').value = '365';

  if (openModal) {
    openRoleEditorModal({ focusId: 'roleOrg' });
  } else {
    syncRoleEditorModeUi();
  }
  renderTables();
}

function generateStrongPass() {
  const chars = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 8; i += 1) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

function resetRoleFormToCreateMode({ openModal = false, orgKindPreset = 'all' } = {}) {
  selectedRoleUser = null;
  if ($('roleUserPick')) $('roleUserPick').value = '';
  $('roleUserId').value = '';
  $('roleFullName').value = '';
  $('roleTempPassword').value = orgKindPreset === 'all' ? '' : generateStrongPass();
  $('roleResetPass').checked = false;
  if ($('roleModalOrgKindFilter')) $('roleModalOrgKindFilter').value = orgKindPreset;
  $('roleRegionFilter').value = '';
  if ($('roleModalDistrictFilter')) $('roleModalDistrictFilter').value = '';
  renderOrgSelects();
  $('roleAccountActive').checked = true;
  if ($('roleAliyaEnabled')) $('roleAliyaEnabled').checked = orgKindPreset !== 'all';
  if ($('roleProStorageEnabled')) $('roleProStorageEnabled').checked = false;
  if ($('roleGrantFreeAccess')) $('roleGrantFreeAccess').checked = true;
  if ($('roleGrantDays')) $('roleGrantDays').value = '365';
  selectedExtraSet = new Set();
  renderPositionControls();
  if (orgKindPreset === 'raesat' && [...$('rolePrimaryPos').options].some(o => o.value === 'raesat-head')) {
    $('rolePrimaryPos').value = 'raesat-head';
  } else if (orgKindPreset === 'maorif' && [...$('rolePrimaryPos').options].some(o => o.value === 'office-head')) {
    $('rolePrimaryPos').value = 'office-head';
  }
  const firstPos = $('rolePrimaryPos').value;
  if (firstPos) $('roleName').value = getRoleForPosition(firstPos);
  if (openModal) {
    openRoleEditorModal({ focusId: 'roleUserId' });
  } else {
    syncRoleEditorModeUi();
  }
  renderTables();
}

async function confirmAndDeleteUser(userObj) {
  if (!userObj?.id) return;
  if (currentAdminUserId && userObj.id === currentAdminUserId) {
    setStatus(lang === 'ru' ? 'Нельзя удалить собственную учётную запись администратора.' : 'Ҳисоби худи маъмурро нест кардан мумкин нест.', 'error');
    return;
  }
  const loginLabel = displayLoginOfUser(userObj);
  const ok = await smConfirm({
    title: t('confirmDeleteUserTitle'),
    message: t('confirmDeleteUserMsg').replace('{login}', loginLabel),
    confirmLabel: t('deleteUserAccount'),
    cancelLabel: t('cancelBtn'),
    danger: true,
  });
  if (!ok) return;

  try {
    await client.adminDeleteUser(userObj.id);
    authUsers = authUsers.filter(u => u.id !== userObj.id);
    memberships = memberships.filter(m => m.user_id !== userObj.id);
    if (selectedRoleUser?.userId === userObj.id) {
      closeRoleEditorModal();
    } else {
      renderTables();
    }
    setStatus(t('deletedUserOk').replace('{login}', loginLabel));
    await refreshAll();
  } catch (err) {
    const raw = String(err?.message || '');
    const msg = raw.includes('cannot_delete_super_admin')
      ? (lang === 'ru' ? 'Главного администратора-разработчика удалить нельзя.' : 'Маъмури асосиро нест кардан мумкин нест.')
      : (raw || 'Delete failed');
    setRoleFormStatus(msg, 'error');
    setStatus(msg, 'error');
  }
}

function loadMembershipIntoForm(m) {
  const u = userById(m.user_id) || { id: m.user_id, email: '', login_name: '', full_name: '' };
  selectUserForPermissions(u, m, { openModal: true });
}

function buildUnifiedRoleDirectoryRows() {
  const entries = [];
  const seenUsersWithMembership = new Set();

  for (const m of memberships) {
    const u = userById(m.user_id) || { id: m.user_id, email: '', login_name: '', full_name: '', created_at: m.created_at };
    seenUsersWithMembership.add(m.user_id);
    entries.push({ user: u, membership: m });
  }
  for (const u of authUsers) {
    if (!seenUsersWithMembership.has(u.id)) {
      entries.push({ user: u, membership: null });
    }
  }

  entries.sort((a, b) => {
    const ta = Date.parse(a.user?.created_at || a.membership?.created_at || '') || 0;
    const tb = Date.parse(b.user?.created_at || b.membership?.created_at || '') || 0;
    return tb - ta || displayLoginOfUser(a.user).localeCompare(displayLoginOfUser(b.user), 'ru');
  });

  const q = roleUserSearchQuery.trim().toLowerCase();
  const statusF = roleUserStatusFilter || 'all';
  const kindF = roleOrgKindFilter || 'all';
  const filtered = entries.filter(({ user: u, membership: m }) => {
    if (statusF === 'unpaid' && isMembershipPaidActive(m)) return false;
    if (statusF === 'active' && !isMembershipPaidActive(m)) return false;
    if (statusF === 'aliya' && m?.aliya_enabled !== true) return false;
    if (statusF === 'unassigned' && m !== null) return false;
    if (kindF !== 'all') {
      const org = m ? orgById(m.organization_id) : null;
      if (!org || orgTypeKey(org) !== kindF) return false;
    }
    if (!q) return true;
    const orgName = m ? orgShortName(m.organization_id) : '';
    const posName = m?.primary_position ? formatPositionTitle(m.primary_position, lang) : '';
    const hay = `${displayLoginOfUser(u)} ${u?.email || ''} ${u?.full_name || ''} ${orgName} ${posName}`.toLowerCase();
    return hay.includes(q);
  });

  return { total: entries.length, filtered };
}

function loadLicenseIntoForm(l) {
  $('licRegionFilter').value = '';
  renderOrgSelects();
  $('licOrg').value = l.organization_id;
  $('licStatus').value = l.status || 'active';
  $('licPlan').value = l.plan_code || 'standard';
  $('licExpires').value = (l.expires_at || '').slice(0, 10) || new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
  $('licGraceDays').value = String(l.grace_days ?? 30);
  $('licMaxAccounts').value = String(l.max_accounts ?? 1);
  $('licMaxPos').value = String(l.max_positions_per_account ?? 1);
  $('licDefaultDev').value = String(l.default_max_devices ?? 2);
  $('licNotes').value = l.notes || '';
}

function filteredOrgs() {
  const reg = $('filterRegion').value;
  const dist = $('filterDistrict').value;
  const kindPreset = $('filterKind').value;
  const q = $('filterSearch').value.trim().toLowerCase();
  return orgs.filter(o => {
    if (reg && o.region_name !== reg) return false;
    if (dist && o.district_name !== dist) return false;
    if (kindPreset !== 'all' && orgTypeKey(o) !== kindPreset) return false;
    if (q) {
      const hay = `${o.name} ${o.school_code || ''} ${o.district_name || ''} ${o.region_name || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function renderHierarchyTree() {
  const treeEl = $('orgHierarchyTree');
  if (!treeEl) return;
  const raesats = orgs.filter(o => orgTypeKey(o) === 'raesat').sort((a, b) => a.name.localeCompare(b.name, 'ru'));
  const maorifs = orgs.filter(o => orgTypeKey(o) === 'maorif').sort((a, b) => a.name.localeCompare(b.name, 'ru'));
  const schools = orgs.filter(o => orgTypeKey(o) === 'school').sort((a, b) => a.name.localeCompare(b.name, 'ru'));

  const prefillChild = (preset, parentOrg) => {
    resetOrgEditor();
    $('orgEditorBox').open = true;
    $('orgTypePreset').value = preset;
    $('orgRegion').value = parentOrg.region_name || '';
    $('orgDistrict').value = preset === 'school' ? (parentOrg.district_name || '') : '';
    renderOrgParentOptions(parentOrg.id);
    $('orgName').focus();
  };

  const makeLeaf = sch => {
    const row = document.createElement('div');
    row.className = 'adm-tree-leaf';
    const lbl = document.createElement('span');
    lbl.style.cssText = 'display:inline-flex;align-items:center;gap:6px;';
    lbl.innerHTML = smIcon('school', 15);
    const lblTxt = document.createElement('span');
    lblTxt.textContent = `${sch.name}${sch.school_code ? ` (${sch.school_code})` : ''}`;
    lbl.append(lblTxt);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn alt sm';
    btn.textContent = t('editOrg');
    btn.addEventListener('click', () => startEditingOrg(sch));
    row.append(lbl, btn);
    return row;
  };

  const makeMaorifNode = mao => {
    const childSchools = schools.filter(s => s.parent_id === mao.id || (!s.parent_id && s.district_name && s.district_name === mao.district_name));
    const det = document.createElement('details');
    det.className = 'adm-tree-node';
    const sum = document.createElement('summary');
    const title = document.createElement('span');
    title.style.cssText = 'display:inline-flex;align-items:center;gap:6px;';
    title.innerHTML = smIcon('building', 16);
    const titleTxt = document.createElement('span');
    titleTxt.textContent = `${mao.name} · ${childSchools.length}`;
    title.append(titleTxt);
    const btnRow = document.createElement('span');
    btnRow.className = 'adm-row';
    btnRow.style.marginTop = '0';
    const addSchBtn = document.createElement('button');
    addSchBtn.type = 'button';
    addSchBtn.className = 'btn sm';
    addSchBtn.textContent = t('addSchoolUnder');
    addSchBtn.addEventListener('click', ev => { ev.preventDefault(); ev.stopPropagation(); prefillChild('school', mao); });
    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'btn alt sm';
    editBtn.textContent = t('editOrg');
    editBtn.addEventListener('click', ev => { ev.preventDefault(); ev.stopPropagation(); startEditingOrg(mao); });
    btnRow.append(addSchBtn, editBtn);
    sum.append(title, btnRow);

    const kids = document.createElement('div');
    kids.className = 'adm-tree-children';
    kids.replaceChildren(...(childSchools.length ? childSchools.map(makeLeaf) : []));
    det.append(sum, kids);
    return det;
  };

  const nodes = raesats.map(rae => {
    const childMaorifs = maorifs.filter(m => m.parent_id === rae.id || (!m.parent_id && m.region_name && m.region_name === rae.region_name));
    const totalSchools = childMaorifs.reduce((acc, m) => acc + schools.filter(s => s.parent_id === m.id || (!s.parent_id && s.district_name === m.district_name)).length, 0);
    const det = document.createElement('details');
    det.className = 'adm-tree-node';
    const sum = document.createElement('summary');
    const title = document.createElement('span');
    title.style.cssText = 'display:inline-flex;align-items:center;gap:6px;';
    title.innerHTML = smIcon('landmark', 16);
    const titleTxt = document.createElement('span');
    titleTxt.textContent = `${rae.name} (${childMaorifs.length} / ${totalSchools})`;
    title.append(titleTxt);
    const btnRow = document.createElement('span');
    btnRow.className = 'adm-row';
    btnRow.style.marginTop = '0';
    const addMaoBtn = document.createElement('button');
    addMaoBtn.type = 'button';
    addMaoBtn.className = 'btn sm';
    addMaoBtn.textContent = t('addMaorifUnder');
    addMaoBtn.addEventListener('click', ev => { ev.preventDefault(); ev.stopPropagation(); prefillChild('maorif', rae); });
    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'btn alt sm';
    editBtn.textContent = t('editOrg');
    editBtn.addEventListener('click', ev => { ev.preventDefault(); ev.stopPropagation(); startEditingOrg(rae); });
    btnRow.append(addMaoBtn, editBtn);
    sum.append(title, btnRow);

    const kids = document.createElement('div');
    kids.className = 'adm-tree-children';
    kids.replaceChildren(...childMaorifs.map(makeMaorifNode));
    det.append(sum, kids);
    return det;
  });

  const orphanMaorifs = maorifs.filter(m => !raesats.some(r => m.parent_id === r.id || (!m.parent_id && m.region_name && m.region_name === r.region_name)));
  const orphanSchools = schools.filter(s => !maorifs.some(m => s.parent_id === m.id || (!s.parent_id && s.district_name && s.district_name === m.district_name)));
  if (orphanMaorifs.length || orphanSchools.length) {
    const det = document.createElement('details');
    det.className = 'adm-tree-node';
    const sum = document.createElement('summary');
    sum.textContent = `${t('unlinkedOrgs')} (${orphanMaorifs.length + orphanSchools.length})`;
    const kids = document.createElement('div');
    kids.className = 'adm-tree-children';
    kids.replaceChildren(...orphanMaorifs.map(makeMaorifNode), ...orphanSchools.map(makeLeaf));
    det.append(sum, kids);
    nodes.push(det);
  }
  treeEl.replaceChildren(...nodes);
}

function renderTables() {
  // 1. Организации
  renderHierarchyTree();
  const shownOrgs = filteredOrgs();
  const kindTotal = orgs.filter(o => orgTypeKey(o) === $('filterKind').value).length;
  $('orgsCountInfo').textContent = t('showingCount').replace('{shown}', String(shownOrgs.length)).replace('{total}', String(kindTotal));
  document.querySelectorAll('[data-org-kind]').forEach(button => {
    button.setAttribute('aria-pressed', String(button.dataset.orgKind === $('filterKind').value));
  });

  const orgBody = $('orgsTbody');
  orgBody.replaceChildren(...(shownOrgs.length ? shownOrgs.map(o => {
    const tr = document.createElement('tr');
    const td1 = document.createElement('td');
    const strong = document.createElement('strong');
    strong.textContent = o.name;
    td1.append(strong);
    if (o.school_code) {
      const codeEl = document.createElement('small');
      codeEl.textContent = ` · ${o.school_code}`;
      td1.append(codeEl);
    }

    const td2 = document.createElement('td');
    td2.textContent = orgTypeLabel(o);

    const td3 = document.createElement('td');
    td3.textContent = [o.region_name, o.district_name, o.jamoat_name, o.village_name].filter(Boolean).join(' · ') || '—';
    if (o.kind === 'school' && o.verification_status === 'pending') {
      const pendBadge = document.createElement('span');
      pendBadge.className = 'pill warn';
      pendBadge.textContent = lang === 'ru' ? 'На проверке' : 'Дар баррасӣ';
      td3.append(document.createElement('br'), pendBadge);
    }

    const tdParent = document.createElement('td');
    tdParent.textContent = o.parent_id ? orgShortName(o.parent_id) : '—';

    const td4 = document.createElement('td');
    const actions = document.createElement('div');
    actions.className = 'adm-row';
    actions.style.marginTop = '0';

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'btn alt sm';
    editBtn.textContent = t('editOrg');
    editBtn.addEventListener('click', () => startEditingOrg(o));

    const roleBtn = document.createElement('button');
    roleBtn.type = 'button';
    roleBtn.className = 'btn sm';
    roleBtn.textContent = t('openRole');
    roleBtn.addEventListener('click', () => {
      $('roleRegionFilter').value = '';
      renderOrgSelects();
      $('roleOrg').value = o.id;
      renderOrgQuotaBanner();
      renderPositionControls();
      const firstPos = $('rolePrimaryPos').value;
      if (firstPos) $('roleName').value = getRoleForPosition(firstPos);
      showTab('roles');
      $('roleUserId').focus();
    });

    const licBtn = document.createElement('button');
    licBtn.type = 'button';
    licBtn.className = 'btn alt sm';
    licBtn.textContent = t('openLicense');
    licBtn.addEventListener('click', () => {
      $('licRegionFilter').value = '';
      renderOrgSelects();
      const existingLic = licenses.find(l => l.organization_id === o.id);
      if (existingLic) loadLicenseIntoForm(existingLic);
      else $('licOrg').value = o.id;
      showTab('licenses');
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn danger sm';
    delBtn.textContent = t('deleteOrg');
    delBtn.addEventListener('click', async () => {
      const loc = [o.region_name, o.district_name].filter(Boolean).join(' · ') || '—';
      const ok = await smConfirm({
        title: t('deleteOrg'),
        message: t('confirmDeleteOrg').replace('{name}', o.name).replace('{loc}', loc),
        confirmLabel: t('deleteOrg'),
        cancelLabel: t('cancelEdit'),
        danger: true,
      });
      if (!ok) return;
      delBtn.disabled = true;
      try {
        await client.adminDeleteOrganization(o.id, false);
        setStatus(t('deletedOrg'));
        if (editingOrgId === o.id) resetOrgEditor();
        await refreshAll();
      } catch (err) {
        if (String(err.message || '').includes('organization_has_data')) {
          const okForce = await smConfirm({
            title: t('deleteOrg'),
            message: t('confirmForceDelete').replace('{name}', o.name),
            confirmLabel: t('deleteOrg'),
            cancelLabel: t('cancelEdit'),
            danger: true,
          });
          if (okForce) {
            try {
              await client.adminDeleteOrganization(o.id, true);
              setStatus(t('deletedOrg'));
              if (editingOrgId === o.id) resetOrgEditor();
              await refreshAll();
              return;
            } catch (err2) {
              setStatus(err2.message, 'error');
            }
          }
        } else {
          setStatus(err.message, 'error');
        }
        delBtn.disabled = false;
      }
    });

    const more = document.createElement('details');
    more.className = 'adm-org-actions';
    const summary = document.createElement('summary');
    summary.textContent = t('colActions');
    const menu = document.createElement('div');
    menu.className = 'adm-org-actions-list';
    menu.append(editBtn, roleBtn, licBtn, delBtn);
    more.append(summary, menu);
    actions.append(more);
    td4.append(actions);
    tr.append(td1, td2, td3, tdParent, td4);
    return tr;
  }) : [emptyRow(5)]));

  // 1б. Верификация аккаунтов
  const verifBody = $('verificationsTbody');
  if (verifBody) {
    verifBody.replaceChildren(...(pendingVerifications.length ? pendingVerifications.map(req => {
      const tr = document.createElement('tr');
      const td1 = document.createElement('td');
      const strong = document.createElement('strong');
      strong.textContent = req.full_name || '—';
      td1.append(strong);
      const td2 = document.createElement('td');
      td2.textContent = `${req.organization_name || '—'} · ${formatPositionTitle(req.primary_position, lang)}`;
      const place = [req.district_name, req.jamoat_name, req.village_name].filter(Boolean).join(', ');
      if (place) {
        const sub = document.createElement('div');
        sub.className = 'adm-meta';
        sub.textContent = place;
        td2.append(sub);
      }
      const td3 = document.createElement('td');
      td3.textContent = `${lang === 'ru' ? 'Дата рожд.' : 'Тав.'}: ${req.birth_date} · ${req.phone} · ${lang === 'ru' ? 'Паспорт' : 'Шиноснома'}: ${req.passport_number}`;
      const td4 = document.createElement('td');
      const row = document.createElement('div');
      row.className = 'adm-row';
      row.style.marginTop = '0';
      const appBtn = document.createElement('button');
      appBtn.type = 'button';
      appBtn.className = 'btn sm';
      appBtn.textContent = t('approveVerif');
      appBtn.addEventListener('click', async () => {
        appBtn.disabled = true;
        try {
          await client.reviewAccountVerification({ p_membership_id: req.membership_id || req.id, p_decision: 'verified', p_note: '' });
          setStatus(t('saved'));
          await refreshAll();
        } catch (err) {
          setStatus(err.message, 'error');
          appBtn.disabled = false;
        }
      });
      const rejBtn = document.createElement('button');
      rejBtn.type = 'button';
      rejBtn.className = 'btn danger sm';
      rejBtn.textContent = t('rejectDeleteVerif');
      rejBtn.addEventListener('click', async () => {
        rejBtn.disabled = true;
        try {
          await client.reviewAccountVerification({ p_membership_id: req.membership_id || req.id, p_decision: 'rejected', p_note: '' });
          setStatus(t('saved'));
          await refreshAll();
        } catch (err) {
          setStatus(err.message, 'error');
          rejBtn.disabled = false;
        }
      });
      row.append(appBtn, rejBtn);
      td4.append(row);
      tr.append(td1, td2, td3, td4);
      return tr;
    }) : [emptyRow(4)]));
  }

  // 2. Все пользователи, логины, должности и статусы оплаты
  const memBody = $('rolesTbody');
  const { total: totalDirUsers, filtered: dirRows } = buildUnifiedRoleDirectoryRows();
  const countEl = $('roleUsersCountInfo');
  if (countEl) {
    countEl.textContent = t('usersShowingCount')
      .replace('{shown}', String(dirRows.length))
      .replace('{total}', String(totalDirUsers));
  }
  const clearSearchBtn = $('roleUserSearchClearBtn');
  if (clearSearchBtn) clearSearchBtn.hidden = !roleUserSearchQuery.trim();

  memBody.replaceChildren(...(dirRows.length ? dirRows.map(({ user: u, membership: m }) => {
    const tr = document.createElement('tr');
    const underpaidInfo = getActiveUnderpaidSummary(u.id, m?.organization_id || null);
    const isRowSelected = Boolean(
      selectedRoleUser
      && selectedRoleUser.userId === u.id
      && (!selectedRoleUser.membershipId || !m || selectedRoleUser.membershipId === m.id),
    );
    if (isRowSelected) tr.classList.add('adm-row-selected');
    if (underpaidInfo) tr.classList.add('adm-row-underpaid');

    const td1 = document.createElement('td');
    const loginText = displayLoginOfUser(u);
    const loginLine = document.createElement('div');
    loginLine.style.cssText = 'display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap;';
    const loginBtn = document.createElement('button');
    loginBtn.type = 'button';
    loginBtn.className = 'adm-login-btn';
    loginBtn.innerHTML = smIcon('user', 14);
    const loginSpan = document.createElement('span');
    loginSpan.textContent = loginText;
    loginBtn.append(loginSpan);
    loginBtn.title = lang === 'ru' ? 'Нажмите, чтобы настроить права без ввода логина/пароля' : 'Барои танзими ҳуқуқ пахш кунед';
    loginBtn.addEventListener('click', () => selectUserForPermissions(u, m, { scroll: true }));
    loginLine.append(loginBtn);
    if (underpaidInfo) {
      const redDot = document.createElement('span');
      redDot.className = 'adm-underpaid-acct-dot';
      redDot.title = lang === 'ru'
        ? `Недоплата: не хватает ${underpaidInfo.shortfall} сомони (оплачено ${underpaidInfo.paidTotal} из ${underpaidInfo.expectedAmt} сомони)`
        : `Норасоии пардохт: намерасад ${underpaidInfo.shortfall} сомонӣ (пардохт ${underpaidInfo.paidTotal} аз ${underpaidInfo.expectedAmt} сомонӣ)`;
      redDot.textContent = '!';
      loginLine.append(redDot);
    }
    td1.append(loginLine);
    if (u?.full_name) {
      const nameDiv = document.createElement('div');
      nameDiv.style.marginTop = '4px';
      nameDiv.textContent = u.full_name;
      td1.append(nameDiv);
    }

    const td2 = document.createElement('td');
    if (m) {
      const orgLine = document.createElement('strong');
      orgLine.textContent = orgShortName(m.organization_id);
      const posTitle = m.primary_position
        ? formatPositionTitle(m.primary_position, lang)
        : roleDisplayLabel(m.role);
      const extraTitles = (m.extra_positions || []).map(p => formatPositionTitle(p, lang));
      const posDiv = document.createElement('div');
      posDiv.textContent = `${posTitle}${extraTitles.length ? ` (+ ${extraTitles.join(', ')})` : ''}`;
      td2.append(orgLine, posDiv);
    } else {
      const unPill = document.createElement('span');
      unPill.className = 'pill warn';
      unPill.textContent = t('unassignedPill');
      td2.append(unPill);
    }

    const td3 = document.createElement('td');
    const pillsWrap = document.createElement('div');
    pillsWrap.className = 'adm-pills-inline';

    if (m) {
      const activeDevCount = deviceSessions.filter(d => d.user_id === m.user_id && d.organization_id === m.organization_id && d.is_active !== false).length;
      const statusPill = document.createElement('span');
      statusPill.className = `pill${m.account_active === false ? ' danger' : ''}`;
      statusPill.textContent = m.account_active === false ? t('disabledBadge') : t('activeBadge');
      pillsWrap.append(statusPill);

      const paid = isMembershipPaidActive(m);
      const subPill = document.createElement('span');
      subPill.className = `pill${m.subscription_test_locked ? ' danger' : paid ? '' : ' warn'}`;
      subPill.textContent = m.subscription_test_locked
        ? (lang === 'ru' ? 'Тестовая блокировка' : 'Маҳдудияти санҷишӣ')
        : paid ? t('paidActivePill').replace('{date}', String(m.subscription_expires_at).slice(0, 10))
        : `${t('unpaidPill')} (${m.subscription_status || 'trial'})`;
      pillsWrap.append(subPill);

      if (underpaidInfo) {
        const upPill = document.createElement('button');
        upPill.type = 'button';
        upPill.className = 'pill danger adm-underpaid-pill';
        upPill.textContent = lang === 'ru'
          ? `НЕДОПЛАТА: -${underpaidInfo.shortfall} с. (${underpaidInfo.paidTotal}/${underpaidInfo.expectedAmt} с.)`
          : `НОРАСОӢ: -${underpaidInfo.shortfall} с. (${underpaidInfo.paidTotal}/${underpaidInfo.expectedAmt} с.)`;
        upPill.addEventListener('click', () => {
          showTab('payments');
          $('admUnderpaidSection')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
        pillsWrap.append(upPill);
      }

      if (m.aliya_enabled === true) {
        const aPill = document.createElement('span');
        aPill.className = 'pill';
        aPill.innerHTML = `${smIcon('sparkles', 12)}<span><i class="sm-inline-a11y">✦ </i>${t('aliyaActivePill')}</span>`;
        pillsWrap.append(aPill);
      }
      if (isProStorageActive(m)) {
        const pPill = document.createElement('span');
        pPill.className = 'pill';
        pPill.innerHTML = `${smIcon('save', 12)}<span><i class="sm-inline-a11y">💾 </i>${t('proStoragePill')}</span>`;
        pillsWrap.append(pPill);
      }

      const verifBadgeMap = {
        verified: lang === 'ru' ? 'Вериф.' : 'Тасдиқ',
        pending: lang === 'ru' ? 'Ожидает вериф.' : 'Интизор',
        rejected: lang === 'ru' ? 'Отклонён' : 'Радшуда',
        unverified: lang === 'ru' ? 'Не вериф.' : 'Бе тасдиқ',
      };
      const verifLabel = verifBadgeMap[m.verification_status || 'unverified'] || '';
      const quotaText = document.createElement('div');
      quotaText.style.marginTop = '4px';
      quotaText.textContent = lang === 'ru'
        ? `Устройства: ${activeDevCount}/${m.max_devices ?? 2} · Доп. роли: ${(m.extra_positions || []).length}/${m.max_extra_positions ?? 0} · ${verifLabel}`
        : `Дастгоҳҳо: ${activeDevCount}/${m.max_devices ?? 2} · Иловагӣ: ${(m.extra_positions || []).length}/${m.max_extra_positions ?? 0} · ${verifLabel}`;
      td3.append(pillsWrap, quotaText);
    } else {
      const noPayPill = document.createElement('span');
      noPayPill.className = 'pill warn';
      noPayPill.textContent = t('unpaidPill');
      pillsWrap.append(noPayPill);
      if (underpaidInfo) {
        const upPill = document.createElement('button');
        upPill.type = 'button';
        upPill.className = 'pill danger adm-underpaid-pill';
        upPill.textContent = lang === 'ru'
          ? `НЕДОПЛАТА: -${underpaidInfo.shortfall} с. (${underpaidInfo.paidTotal}/${underpaidInfo.expectedAmt} с.)`
          : `НОРАСОӢ: -${underpaidInfo.shortfall} с. (${underpaidInfo.paidTotal}/${underpaidInfo.expectedAmt} с.)`;
        upPill.addEventListener('click', () => {
          showTab('payments');
          $('admUnderpaidSection')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
        pillsWrap.append(upPill);
      }
      const regHint = document.createElement('div');
      regHint.style.marginTop = '4px';
      regHint.textContent = u?.created_at
        ? `${lang === 'ru' ? 'Регистрация' : 'Сабт'}: ${String(u.created_at).slice(0, 10)}`
        : '';
      td3.append(pillsWrap, regHint);
    }

    const td4 = document.createElement('td');
    const wrap = document.createElement('div');
    wrap.className = 'adm-row';
    wrap.style.marginTop = '0';

    const editUserBtn = document.createElement('button');
    editUserBtn.type = 'button';
    editUserBtn.className = 'btn sm';
    editUserBtn.textContent = t('editUser');
    editUserBtn.addEventListener('click', () => selectUserForPermissions(u, m, { openModal: true }));
    wrap.append(editUserBtn);

    td4.append(wrap);
    tr.append(td1, td2, td3, td4);
    return tr;
  }) : [emptyRow(4)]));

  // 2б. Активные устройства
  const devBody = $('devicesTbody');
  const activeDevices = deviceSessions.filter(d => d.is_active !== false);
  devBody.replaceChildren(...(activeDevices.length ? activeDevices.map(d => {
    const tr = document.createElement('tr');
    const u = userById(d.user_id);
    const m = memberships.find(x => x.user_id === d.user_id && x.organization_id === d.organization_id);
    const td1 = document.createElement('td');
    td1.textContent = `${u?.email || '—'} · ${orgShortName(d.organization_id)}`;
    const td2 = document.createElement('td');
    const pos = m?.primary_position ? formatPositionTitle(m.primary_position, lang) : roleDisplayLabel(m?.role);
    const kindIcon = smIcon(d.device_kind === 'mobile' ? 'smartphone' : 'monitor', 14);
    const kindText = d.device_kind === 'mobile' ? 'Моб.' : 'Комп.';
    td2.innerHTML = `<span style="display:inline-flex;align-items:center;gap:5px;">${kindIcon}<span></span></span>`;
    td2.querySelector('span > span').textContent = `${kindText} · ${d.device_label || 'Web'} · ${pos}`;
    const td3 = document.createElement('td');
    td3.textContent = (d.last_seen_at || '').replace('T', ' ').slice(0, 16);
    const td4 = document.createElement('td');
    const unlinkBtn = document.createElement('button');
    unlinkBtn.type = 'button';
    unlinkBtn.className = 'btn alt sm';
    unlinkBtn.textContent = t('unlinkDevice');
    unlinkBtn.addEventListener('click', async () => {
      const ok = await smConfirm({ title: t('unlinkDevice'),
        message: lang === 'ru' ? 'Отключить это устройство?' : 'Ин дастгоҳ ҷудо карда шавад?',
        confirmLabel: t('unlinkDevice'), cancelLabel: t('cancelBtn') });
      if (!ok) return;
      setBtnLoading(unlinkBtn, true);
      try {
        await client.adminResetUserDevices({ p_user_id: d.user_id, p_org_id: d.organization_id, p_device_id: d.device_id });
        setStatus(t('saved'));
        await refreshAll();
      } catch (err) {
        setStatus(formatDeviceActionError(err), 'error');
        setBtnLoading(unlinkBtn, false);
      }
    });
    td4.append(unlinkBtn);
    tr.append(td1, td2, td3, td4);
    return tr;
  }) : [emptyRow(4)]));

  // 3. Лицензии
  const licBody = $('licensesTbody');
  licBody.replaceChildren(...(licenses.length ? licenses.map(l => {
    const evalState = evaluateLicenseState({ ...l, configured: true });
    const usedAcc = memberships.filter(m => m.organization_id === l.organization_id && m.account_active !== false).length;
    const tr = document.createElement('tr');
    const td1 = document.createElement('td');
    td1.textContent = `${orgShortName(l.organization_id)} (${l.plan_code})`;
    const td2 = document.createElement('td');
    const pill = document.createElement('span');
    pill.className = `pill ${evalState.status === 'locked' ? 'danger' : evalState.status === 'grace' ? 'warn' : ''}`;
    const rem = evalState.status === 'grace' ? evalState.graceDaysLeft : evalState.daysLeft;
    pill.textContent = `${licenseStatusLabel(evalState.status)} (${rem} ${lang === 'ru' ? 'дн.' : 'рӯз'})`;
    td2.append(pill);
    const td3 = document.createElement('td');
    td3.textContent = lang === 'ru'
      ? `Логины: ${usedAcc}/${l.max_accounts ?? 1} · Роли: ${l.max_positions_per_account ?? 1} · Устр.: ${l.default_max_devices ?? 2}`
      : `Логинҳо: ${usedAcc}/${l.max_accounts ?? 1} · Вазифа: ${l.max_positions_per_account ?? 1} · Дастгоҳ: ${l.default_max_devices ?? 2}`;
    const td4 = document.createElement('td');
    td4.textContent = l.expires_at?.slice(0, 10) || '—';
    const td5 = document.createElement('td');
    const pickBtn = document.createElement('button');
    pickBtn.type = 'button';
    pickBtn.className = 'btn alt sm';
    pickBtn.textContent = t('editOrg');
    pickBtn.addEventListener('click', () => loadLicenseIntoForm(l));
    td5.append(pickBtn);
    tr.append(td1, td2, td3, td4, td5);
    return tr;
  }) : [emptyRow(5)]));

  // 4а. Базовый план и реквизиты
  if (plans[0] && !$('planTitleTg').value) {
    $('planCode').value = plans[0].code;
    $('planTitleTg').value = plans[0].title_tg;
    $('planTitleRu').value = plans[0].title_ru;
    $('planPrice').value = String(plans[0].price_tjs);
    $('planDays').value = String(plans[0].duration_days);
    $('planPhone').value = plans[0].recipient_phone;
  }

  // 4б. Индивидуальные тарифы должностей
  const tariffGroup = $('tariffGroupFilter').value;
  const tariffQ = $('tariffSearch').value.trim().toLowerCase();
  const filteredTariffs = roleTariffs.filter(rt => {
    if (tariffGroup !== 'all' && rt.group_code !== tariffGroup) return false;
    if (tariffQ) {
      const hay = `${rt.title_tg} ${rt.title_ru} ${rt.position_code}`.toLowerCase();
      if (!hay.includes(tariffQ)) return false;
    }
    return true;
  });

  const rtBody = $('roleTariffsTbody');
  rtBody.replaceChildren(...(filteredTariffs.length ? filteredTariffs.map(rt => {
    const tr = document.createElement('tr');
    const tdName = document.createElement('td');
    const st = document.createElement('strong');
    st.textContent = lang === 'ru' ? rt.title_ru : rt.title_tg;
    tdName.append(st);

    const makeNum = (val, step = '1', min = '0', max = '99999') => {
      const inp = document.createElement('input');
      inp.type = 'number';
      inp.step = step;
      inp.min = min;
      inp.max = max;
      inp.className = 'adm-num-sm';
      inp.value = String(val);
      return inp;
    };
    const makeCb = checked => {
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = checked !== false;
      return cb;
    };

    const baseInp = makeNum(Number(rt.base_price_tjs ?? 10).toFixed(2), '0.01', '0', '10000');
    const extraInp = makeNum(Number(rt.extra_price_tjs ?? 5).toFixed(2), '0.01', '0', '10000');
    const daysInp = makeNum(rt.duration_days ?? 30, '1', '1', '3650');
    const devInp = makeNum(rt.default_max_devices ?? 2, '1', '1', '40');
    const canLoginCb = makeCb(rt.can_receive_login !== false);
    const activeCb = makeCb(rt.is_active !== false);

    const tdBase = document.createElement('td'); tdBase.append(baseInp);
    const tdExtra = document.createElement('td'); tdExtra.append(extraInp);
    const tdDays = document.createElement('td'); tdDays.append(daysInp);
    const tdDev = document.createElement('td'); tdDev.append(devInp);
    const tdLogin = document.createElement('td'); tdLogin.append(canLoginCb);
    const tdAct = document.createElement('td'); tdAct.append(activeCb);

    const tdSave = document.createElement('td');
    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'btn sm';
    saveBtn.textContent = t('save');
    saveBtn.addEventListener('click', async () => {
      saveBtn.disabled = true;
      try {
        await client.adminUpsertRoleTariff({
          p_position_code: rt.position_code,
          p_base_price_tjs: Number(baseInp.value),
          p_extra_price_tjs: Number(extraInp.value),
          p_duration_days: Number(daysInp.value),
          p_default_max_devices: Number(devInp.value),
          p_can_receive_login: canLoginCb.checked,
          p_is_active: activeCb.checked,
        });
        setStatus(t('saved'));
        await refreshAll();
      } catch (err) {
        setStatus(err.message, 'error');
        saveBtn.disabled = false;
      }
    });
    tdSave.append(saveBtn);
    tr.append(tdName, tdBase, tdExtra, tdDays, tdDev, tdLogin, tdAct, tdSave);
    return tr;
  }) : [emptyRow(8)]));

  // 5. Платежи, Аналитика (SVG-графики) и Чёрный список
  renderPaymentsAndAnalytics();

  // 7. Менеджеры админки (только супер-админ)
  const mgrBody = $('managersTbody');
  if (mgrBody) {
    mgrBody.replaceChildren(...(adminManagers.length ? adminManagers.map(mgr => {
      const tr = document.createElement('tr');
      const td1 = document.createElement('td');
      const st = document.createElement('strong');
      st.textContent = mgr.full_name || mgr.login_name || '—';
      const sub = document.createElement('div');
      sub.className = 'adm-meta';
      sub.textContent = `${mgr.login_name || mgr.email || ''}${mgr.notes ? ` · ${mgr.notes}` : ''}`;
      td1.append(st, sub);

      const td2 = document.createElement('td');
      const pills = document.createElement('div');
      pills.className = 'adm-perm-pills';
      const perms = Array.isArray(mgr.permissions) ? mgr.permissions : [];
      for (const perm of perms) {
        const span = document.createElement('span');
        span.className = 'pill';
        span.textContent = t(PERM_LABEL_KEYS[perm] || perm);
        pills.append(span);
      }
      td2.append(pills);

      const td3 = document.createElement('td');
      td3.textContent = mgr.region_scope || t('mgrAllRegions');

      const td4 = document.createElement('td');
      const statusSpan = document.createElement('span');
      statusSpan.className = `pill${mgr.is_active === false ? ' danger' : ''}`;
      statusSpan.textContent = mgr.is_active === false ? t('disabledBadge') : t('activeBadge');
      td4.append(statusSpan);

      const td5 = document.createElement('td');
      const row = document.createElement('div');
      row.className = 'adm-row';
      row.style.marginTop = '0';
      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'btn alt sm';
      editBtn.textContent = t('editOrg');
      editBtn.addEventListener('click', () => {
        editingMgrUserId = mgr.user_id;
        mgrPasswordTouched = false;
        setMgrFormStatus('');
        $('mgrLogin').value = mgr.login_name || mgr.email || '';
        $('mgrLogin').disabled = true;
        $('mgrFullName').value = mgr.full_name || '';
        $('mgrPassword').value = '';
        $('mgrRegionScope').value = mgr.region_scope || '';
        $('mgrNotes').value = mgr.notes || '';
        $('mgrActive').checked = mgr.is_active !== false;
        selectedMgrPerms = new Set(Array.isArray(mgr.permissions) ? mgr.permissions : []);
        renderManagerControls();
        if ($('mgrResetBtn')) $('mgrResetBtn').hidden = false;
        $('managerForm')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn danger sm';
      delBtn.textContent = t('deleteOrg');
      delBtn.addEventListener('click', async () => {
        const ok = await smConfirm({
          title: t('deleteOrg'),
          message: t('confirmDeleteMgr').replace('{name}', mgr.full_name || mgr.login_name || ''),
          confirmLabel: t('deleteOrg'),
          cancelLabel: t('cancelEdit'),
          danger: true,
        });
        if (!ok) return;
        delBtn.disabled = true;
        try {
          await client.adminUsers({ action: 'delete_admin_manager', user_id: mgr.user_id });
          setStatus(t('deletedMgr'));
          if (editingMgrUserId === mgr.user_id) resetManagerForm();
          await refreshAll();
        } catch (err) {
          setStatus(err.message, 'error');
          delBtn.disabled = false;
        }
      });
      row.append(editBtn, delBtn);
      td5.append(row);

      tr.append(td1, td2, td3, td4, td5);
      return tr;
    }) : [emptyRow(5)]));
  }
}

function renderManagerControls() {
  const scopeSel = $('mgrRegionScope');
  if (scopeSel) {
    const prev = scopeSel.value;
    scopeSel.replaceChildren(
      new Option(t('mgrAllRegions'), ''),
      ...TAJIK_REGIONS.map(r => new Option(r, r)),
    );
    if (TAJIK_REGIONS.includes(prev)) scopeSel.value = prev;
  }
  const permsBox = $('mgrPermissionsBox');
  if (permsBox) {
    permsBox.replaceChildren(...MANAGER_PERM_KEYS.map(perm => {
      const lbl = document.createElement('label');
      lbl.className = 'adm-check';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.value = perm;
      cb.checked = selectedMgrPerms.has(perm);
      cb.addEventListener('change', () => {
        if (cb.checked) selectedMgrPerms.add(perm);
        else selectedMgrPerms.delete(perm);
      });
      const span = document.createElement('span');
      span.textContent = t(PERM_LABEL_KEYS[perm] || perm);
      lbl.append(cb, span);
      return lbl;
    }));
  }
}

function resetManagerForm({ keepStatus = false } = {}) {
  editingMgrUserId = null;
  mgrPasswordTouched = false;
  $('managerForm')?.reset();
  if ($('mgrLogin')) $('mgrLogin').disabled = false;
  if ($('mgrPassword')) $('mgrPassword').value = '';
  if ($('mgrActive')) $('mgrActive').checked = true;
  selectedMgrPerms = new Set(['orgs', 'verifications']);
  if ($('mgrResetBtn')) $('mgrResetBtn').hidden = true;
  if (!keepStatus) setMgrFormStatus('');
  if ($('admMgrLatinWarn')) $('admMgrLatinWarn').hidden = true;
  renderManagerControls();
}

function emptyRow(cols) {
  const tr = document.createElement('tr');
  const td = document.createElement('td');
  td.colSpan = cols;
  td.textContent = t('noRows');
  tr.append(td);
  return tr;
}

function escHtmlAdm(s) {
  return String(s ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));
}

function renderSvgHorizontalBars(title, entries, unit = 'с.') {
  if (!entries.length) {
    return `<div class="adm-chart-card"><h4>${escHtmlAdm(title)}</h4><p class="adm-meta">${escHtmlAdm(t('noRows'))}</p></div>`;
  }
  const top = entries.slice(0, 6);
  const maxVal = Math.max(1, ...top.map(e => e.value));
  const rowH = 28;
  const svgH = top.length * rowH + 8;
  const bars = top.map((e, idx) => {
    const y = 6 + idx * rowH;
    const barW = Math.max(6, Math.round((e.value / maxVal) * 150));
    const lbl = String(e.label || '—').slice(0, 22);
    return `
      <g transform="translate(0,${y})">
        <text x="0" y="15" font-size="11.5" fill="currentColor" opacity="0.88">${escHtmlAdm(lbl)}</text>
        <rect x="132" y="3" width="${barW}" height="16" rx="5" fill="#10b981" opacity="0.86"></rect>
        <text x="${138 + barW}" y="15" font-size="11" font-weight="700" fill="currentColor">${escHtmlAdm(e.display || `${Math.round(e.value)} ${unit}`)}</text>
      </g>
    `;
  }).join('');
  return `
    <div class="adm-chart-card">
      <h4>${escHtmlAdm(title)}</h4>
      <svg viewBox="0 0 340 ${svgH}" width="100%" height="${svgH}" role="img" aria-label="${escHtmlAdm(title)}">${bars}</svg>
    </div>
  `;
}

let receiptModalReturnFocus = null;
function closeReceiptPreviewModal() {
  const modal = $('admReceiptImageModal');
  if (!modal || modal.hidden) return;
  modal.hidden = true;
  const target = receiptModalReturnFocus;
  receiptModalReturnFocus = null;
  if (target && document.contains(target)) target.focus();
}

async function openReceiptPreviewModal(p) {
  const modal = $('admReceiptImageModal');
  const titleEl = $('admReceiptModalTitle');
  const metaEl = $('admReceiptModalMeta');
  const bodyEl = $('admReceiptModalBody');
  if (!modal || !bodyEl) return;
  if (modal.hidden) receiptModalReturnFocus = document.activeElement;
  modal.hidden = false;
  setTimeout(() => $('admReceiptModalCloseBtn')?.focus(), 10);
  if (titleEl) {
    titleEl.textContent = lang === 'ru' ? 'Чек оплаты' : 'Чеки пардохт';
  }
  const uObj = userById(p.submitted_by);
  const loginStr = p.user_login || displayLoginOfUser(uObj) || '—';
  if (metaEl) {
    metaEl.textContent = `${loginStr} · ${orgShortName(p.organization_id)} · ${p.amount_declared ?? '—'} ${p.currency || 'TJS'}${p.sender_account ? ` · Отпр.: ${p.sender_account}` : ''}${p.transaction_id ? ` · TX:${p.transaction_id}` : ''}`;
  }
  bodyEl.innerHTML = `<p class="adm-meta">${lang === 'ru' ? 'Загрузка чека…' : 'Боргирии чек…'}</p>`;
  try {
    const res = await client.adminGetPaymentReceiptImage(p.id);
    const dataUrl = typeof res === 'string' ? res : res?.receipt_image_base64 || '';
    const mime = String(res?.receipt_mime_type || '').toLowerCase();
    if (!dataUrl) {
      bodyEl.innerHTML = `<div style="padding:14px;text-align:left;width:100%"><p class="adm-meta">${lang === 'ru' ? 'Файл изображения не сохранён (старый чек). Текст OCR:' : 'Тасвири чек нигоҳ дошта нашудааст. Матни OCR:'}</p><pre style="white-space:pre-wrap;font-size:.82rem">${escHtmlAdm(p.ocr_text || '—')}</pre></div>`;
      return;
    }
    if (mime.includes('pdf') || dataUrl.startsWith('data:application/pdf')) {
      bodyEl.innerHTML = `<iframe src="${escHtmlAdm(dataUrl)}" title="PDF Receipt"></iframe>`;
    } else {
      bodyEl.innerHTML = `<img src="${escHtmlAdm(dataUrl)}" alt="Receipt">`;
    }
  } catch (err) {
    bodyEl.innerHTML = `<p class="adm-meta" style="color:var(--danger)">${escHtmlAdm(err?.message || 'Error')}</p>`;
  }
}

function buildPaymentReviewButtons(p, reqPkg, isRu) {
  const wrap = document.createElement('div');
  wrap.className = 'adm-row';
  wrap.style.marginTop = '0';
  wrap.style.flexWrap = 'wrap';
  const btnSpecs = SUBSCRIPTION_PERIOD_PACKAGES.map(pkg => ({
    months: pkg.months,
    days: pkg.days,
    label: pkg.months === 1
      ? `+1 ${isRu ? 'мес' : 'моҳ'} (${pkg.days}д)`
      : `+${pkg.months} ${isRu ? 'мес' : 'моҳ'} (-${pkg.discountPct}%)`,
    cls: pkg.months === reqPkg.months ? 'btn sm' : 'btn alt sm',
  }));
  btnSpecs.push({ months: 0, days: 0, label: t('reject'), cls: 'btn danger sm' });
  for (const spec of btnSpecs) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = spec.cls;
    b.textContent = spec.label;
    b.addEventListener('click', async () => {
      b.disabled = true;
      try {
        await client.adminReviewPayment({
          p_payment_id: p.id,
          p_decision: spec.days > 0 ? 'verified' : 'rejected',
          p_review_note: spec.days > 0 ? `Verified +${spec.days}d (${spec.months}m)` : 'Rejected by admin',
          p_extend_days: spec.days,
          p_plan_code: spec.months >= 12 ? 'annual' : 'monthly',
        });
        setStatus(t('saved'));
        await refreshAll();
      } catch (err) {
        setStatus(err.message, 'error');
        b.disabled = false;
      }
    });
    wrap.append(b);
  }
  return wrap;
}

function renderPaymentsAndAnalytics() {
  const payBody = $('paymentsTbody');
  if (!payBody) return;

  const isRu = lang === 'ru';
  if ($('admPayChartsHeading')) $('admPayChartsHeading').textContent = isRu ? 'Аналитика доходов и покупок (графики)' : 'Таҳлили даромад ва харидҳо (диаграммаҳо)';
  if ($('admPaySearchLabel')) $('admPaySearchLabel').textContent = isRu ? 'Поиск чека (логин, счёт/телефон отправителя, TX, школа)' : 'Ҷустуҷӯи чек (логин, рақами фиристанда, TX, мактаб)';
  if ($('admBlacklistTitle')) $('admBlacklistTitle').textContent = isRu ? 'Чёрный список и попытки мошенничества (3 страйка)' : 'Рӯйхати сиёҳ ва кӯшишҳои қаллобӣ (3 страйк)';
  if ($('admUnderpaidTitleText')) {
    $('admUnderpaidTitleText').textContent = isRu
      ? 'Аккаунты с недоплатой (отправили меньше стоимости тарифа)'
      : 'Ҳисобҳои кампулфиристода (Норасоии маблағ)';
  }
  if ($('admUnderpaidHint')) {
    $('admUnderpaidHint').textContent = isRu
      ? 'Пользователи ниже отправили меньше суммы тарифа. Им отправлено уведомление о точной сумме доплаты; после доплаты подписка активируется автоматически (либо вы можете принять решение вручную).'
      : 'Корбароне, ки аз арзиши тарофаи худ камтар пул гузаронидаанд. То пардохти маблағи боқимонда обунаашон ба таври худкор фаъол намешавад (ё шумо метавонед дастӣ қарор қабул кунед).';
  }
  if ($('admUnderpaidColUser')) $('admUnderpaidColUser').textContent = isRu ? 'Аккаунт / Логин' : 'Ҳисоб / Логин';
  if ($('admUnderpaidColTariff')) $('admUnderpaidColTariff').textContent = isRu ? 'Школа и Должность' : 'Мактаб ва Вазифа';
  if ($('admUnderpaidColShortfall')) $('admUnderpaidColShortfall').textContent = isRu ? 'Оплачено / Тариф / Не хватает' : 'Пардохт / Тарофа / Норасоӣ';
  if ($('admUnderpaidColActions')) $('admUnderpaidColActions').textContent = isRu ? 'Чек и Действия' : 'Чек ва Амалҳо';

  // Analytics KPIs & Charts
  const approvedList = payments.filter(p => p.status === 'verified');
  const pendingList = payments.filter(p => p.status === 'pending');
  const underpaidList = payments.filter(p => p.status === 'underpaid');
  const totalRev = approvedList.reduce((s, p) => s + (Number(p.amount_declared) || 0), 0);
  const overpaidCnt = payments.filter(p => {
    const exp = Number(p.expected_amount ?? p.ocr_payload?.expected_amount_tjs ?? p.ocr_payload?.expected_amount ?? 0);
    const paid = Number(p.amount_declared || 0);
    return exp > 0 && (paid - exp) > 2;
  }).length;
  const activeBlacklistCnt = blacklistRows.filter(b => b.is_blacklisted).length;

  const blBadge = $('admBlacklistCountBadge');
  if (blBadge) {
    blBadge.textContent = String(blacklistRows.length);
    blBadge.hidden = blacklistRows.length === 0;
  }

  const jumpUnderpaidBtn = $('admPayJumpUnderpaidBtn');
  const jumpUnderpaidBadge = $('admUnderpaidJumpBadge');
  if (jumpUnderpaidBtn) jumpUnderpaidBtn.hidden = underpaidList.length === 0;
  if (jumpUnderpaidBadge) jumpUnderpaidBadge.textContent = String(underpaidList.length);

  // Separate Dedicated Red Section for Underpaid Accounts
  const underpaidSec = $('admUnderpaidSection');
  const underpaidBody = $('underpaidTbody');
  const underpaidCntBadge = $('admUnderpaidCountBadge');
  if (underpaidCntBadge) underpaidCntBadge.textContent = String(underpaidList.length);
  if (underpaidSec && underpaidBody) {
    underpaidSec.hidden = underpaidList.length === 0;
    underpaidBody.replaceChildren(...underpaidList.map(p => {
      const tr = document.createElement('tr');
      tr.className = 'adm-row-underpaid';
      const uObj = userById(p.submitted_by);
      const loginStr = p.user_login || p.login_name || displayLoginOfUser(uObj) || '—';
      const fullStr = p.user_full_name || p.full_name || uObj?.full_name || '';

      const tdU = document.createElement('td');
      const headWrap = document.createElement('div');
      headWrap.style.cssText = 'display:flex;align-items:center;gap:7px;flex-wrap:wrap;';
      const dot = document.createElement('span');
      dot.className = 'adm-underpaid-acct-dot';
      dot.textContent = '!';
      const st = document.createElement('strong');
      st.textContent = loginStr;
      headWrap.append(dot, st);
      tdU.append(headWrap);
      if (fullStr) {
        const fn = document.createElement('div');
        fn.className = 'adm-meta';
        fn.textContent = fullStr;
        tdU.append(fn);
      }
      if (p.sender_account) {
        const sn = document.createElement('div');
        sn.className = 'adm-meta';
        sn.textContent = `${isRu ? 'Счёт/тел:' : 'Ҳисоб/тел:'} ${p.sender_account}`;
        tdU.append(sn);
      }
      if (p.created_at) {
        const dt = document.createElement('div');
        dt.className = 'adm-meta';
        dt.textContent = String(p.created_at).slice(0, 16).replace('T', ' ');
        tdU.append(dt);
      }

      const tdTariff = document.createElement('td');
      const orgLabel = p.organization_name || orgShortName(p.organization_id);
      const mainPos = (p.primary_position || p.ocr_payload?.primary_position)
        ? formatPositionTitle(p.primary_position || p.ocr_payload?.primary_position, lang)
        : '';
      const reqMonths = Number(p.months || p.ocr_payload?.months || 1);
      const reqPkg = getSubscriptionPackage(reqMonths);
      const orgStrong = document.createElement('strong');
      orgStrong.textContent = orgLabel;
      const posLine = document.createElement('div');
      posLine.className = 'adm-meta';
      posLine.textContent = `${mainPos || '—'} · ${reqPkg.months} ${isRu ? 'мес.' : 'моҳ'}${p.include_aliya ? ' · Алия AI' : ''}`;
      tdTariff.append(orgStrong, posLine);

      const tdMoney = document.createElement('td');
      const paidAmt = Number(p.amount_declared || 0);
      const acctSum = getActiveUnderpaidSummary(p.submitted_by, p.organization_id);
      const expAmt = Number(p.expected_amount ?? p.ocr_payload?.expected_amount_tjs ?? acctSum?.expectedAmt ?? 0);
      const creditedTotal = acctSum ? acctSum.paidTotal : paidAmt;
      const missingAmt = acctSum ? acctSum.shortfall : Math.max(0, Number((expAmt - paidAmt).toFixed(2)));
      const bd = document.createElement('div');
      bd.className = 'adm-shortfall-breakdown';
      bd.innerHTML = `
        <div>${isRu ? 'Чек:' : 'Чек:'} <strong>${paidAmt} ${escHtmlAdm(p.currency || 'TJS')}</strong>${acctSum && acctSum.count > 1 ? ` (${isRu ? 'всего внесено' : 'ҳамагӣ'}: ${creditedTotal} с.)` : ''}</div>
        <div>${isRu ? 'Тариф:' : 'Тарофа:'} <strong>${expAmt} TJS</strong></div>
        <div class="adm-shortfall-missing">${isRu ? `Не хватает доплатить: ${missingAmt} сомони` : `Намерасад: ${missingAmt} сомонӣ`}</div>
      `;
      tdMoney.append(bd);

      const tdAct = document.createElement('td');
      const vBtn = document.createElement('button');
      vBtn.type = 'button';
      vBtn.className = 'btn alt sm';
      vBtn.style.marginBottom = '6px';
      vBtn.textContent = isRu ? 'Посмотреть чек' : 'Дидани чек';
      vBtn.addEventListener('click', () => openReceiptPreviewModal(p));
      tdAct.append(vBtn, buildPaymentReviewButtons(p, reqPkg, isRu));

      tr.append(tdU, tdTariff, tdMoney, tdAct);
      return tr;
    }));
  }

  const kpiHost = $('admPaymentsKpis');
  if (kpiHost) {
    const kpis = [
      [`${totalRev.toFixed(0)} TJS`, isRu ? 'Одобрено всего' : 'Ҳамагӣ тасдиқшуда', false],
      [String(approvedList.length), isRu ? 'Оплаченных чеков' : 'Чекҳои тасдиқшуда', false],
      [String(underpaidList.length), isRu ? 'Недоплата (чеки)' : 'Норасоӣ (чекҳо)', underpaidList.length > 0],
      [String(pendingList.length), isRu ? 'Ожидают проверки' : 'Интизори тафтиш', false],
      [String(overpaidCnt), isRu ? 'Переплата (>2 с.)' : 'Барзиёд (>2 с.)', false],
      [String(activeBlacklistCnt), isRu ? 'В чёрном списке' : 'Дар рӯйхати сиёҳ', false],
    ];
    kpiHost.replaceChildren(...kpis.map(([val, lbl, isDanger]) => {
      const d = document.createElement('div');
      d.className = `adm-stat${isDanger ? ' is-danger-stat' : ''}`;
      d.innerHTML = `<strong>${escHtmlAdm(val)}</strong><span>${escHtmlAdm(lbl)}</span>`;
      return d;
    }));
  }

  const chartsHost = $('admPaymentsChartsGrid');
  if (chartsHost) {
    const byPos = new Map();
    const byOrg = new Map();
    let baseRev = 0;
    let aliyaRev = 0;
    let proRev = 0;

    for (const p of approvedList) {
      const amt = Number(p.amount_declared) || 0;
      const posCode = p.ocr_payload?.primary_position || 'school-teacher';
      const posLabel = formatPositionTitle(posCode, lang);
      byPos.set(posLabel, (byPos.get(posLabel) || 0) + amt);

      const orgLabel = p.organization_name || orgShortName(p.organization_id);
      byOrg.set(orgLabel, (byOrg.get(orgLabel) || 0) + amt);

      const months = Math.max(1, Number(p.ocr_payload?.months || 1));
      const aliyaPart = p.include_aliya ? Math.min(amt, 30 * months) : 0;
      const packs = Number(p.storage_pack_count || p.ocr_payload?.storage_pack_count || 0);
      const proPart = packs > 0 ? Math.min(Math.max(0, amt - aliyaPart), packs * 10 * months) : 0;
      aliyaRev += aliyaPart;
      proRev += proPart;
      baseRev += Math.max(0, amt - aliyaPart - proPart);
    }

    const posEntries = [...byPos.entries()].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value);
    const featEntries = [
      { label: isRu ? 'Подписка должности' : 'Обунаи вазифа', value: baseRev },
      { label: 'Алия AI', value: aliyaRev },
      { label: isRu ? 'Pro Хранилище' : 'Pro Ҳофиза', value: proRev },
    ].filter(e => e.value > 0);
    const orgEntries = [...byOrg.entries()].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value);

    chartsHost.innerHTML =
      renderSvgHorizontalBars(isRu ? 'По должностям (TJS)' : 'Аз рӯи вазифаҳо (TJS)', posEntries) +
      renderSvgHorizontalBars(isRu ? 'По функциям / модулям' : 'Аз рӯи функсияҳо', featEntries) +
      renderSvgHorizontalBars(isRu ? 'По организациям' : 'Аз рӯи ташкилотҳо', orgEntries);
  }

  // Filter & Sort Payments
  const q = paySearchQuery.trim().toLowerCase();
  const filteredPay = payments.filter(p => {
    const exp = Number(p.expected_amount ?? p.ocr_payload?.expected_amount ?? 0);
    const paid = Number(p.amount_declared || 0);
    const overpay = exp > 0 ? (paid - exp) : 0;
    if (payStatusFilter === 'overpaid') {
      if (overpay <= 2) return false;
    } else if (payStatusFilter !== 'all' && p.status !== payStatusFilter) {
      return false;
    }
    if (!q) return true;
    const uObj = userById(p.submitted_by);
    const loginStr = p.user_login || p.login_name || displayLoginOfUser(uObj) || '';
    const fullStr = p.user_full_name || p.full_name || uObj?.full_name || '';
    const orgStr = p.organization_name || orgShortName(p.organization_id);
    const hay = `${loginStr} ${fullStr} ${orgStr} ${p.region_name || ''} ${p.district_name || ''} ${p.sender_account || ''} ${p.transaction_id || ''} ${p.recipient_account || ''} ${p.provider_code || ''} ${p.ocr_text || ''}`.toLowerCase();
    return hay.includes(q);
  });

  filteredPay.sort((a, b) => {
    if (paySortOrder === 'oldest') return (Date.parse(a.created_at || '') || 0) - (Date.parse(b.created_at || '') || 0);
    if (paySortOrder === 'amount_desc') return (Number(b.amount_declared) || 0) - (Number(a.amount_declared) || 0);
    if (paySortOrder === 'amount_asc') return (Number(a.amount_declared) || 0) - (Number(b.amount_declared) || 0);
    return (Date.parse(b.created_at || '') || 0) - (Date.parse(a.created_at || '') || 0);
  });

  if ($('payCountInfo')) {
    $('payCountInfo').textContent = isRu
      ? `Показано чеков: ${filteredPay.length} из ${payments.length}`
      : `Намоиши чекҳо: ${filteredPay.length} аз ${payments.length}`;
  }

  payBody.replaceChildren(...(filteredPay.length ? filteredPay.map(p => {
    const tr = document.createElement('tr');
    if (p.status === 'underpaid') tr.className = 'adm-row-underpaid';
    const uObj = userById(p.submitted_by);
    const loginStr = p.user_login || p.login_name || displayLoginOfUser(uObj) || '—';
    const fullStr = p.user_full_name || p.full_name || uObj?.full_name || '';

    const tdUser = document.createElement('td');
    const loginTop = document.createElement('div');
    loginTop.style.cssText = 'display:flex;align-items:center;gap:6px;flex-wrap:wrap;';
    if (p.status === 'underpaid') {
      const dot = document.createElement('span');
      dot.className = 'adm-underpaid-acct-dot';
      dot.textContent = '!';
      loginTop.append(dot);
    }
    const stLogin = document.createElement('strong');
    stLogin.textContent = loginStr;
    loginTop.append(stLogin);
    tdUser.append(loginTop);
    if (fullStr) {
      const fDiv = document.createElement('div');
      fDiv.className = 'adm-meta';
      fDiv.textContent = fullStr;
      tdUser.append(fDiv);
    }
    if (p.sender_account) {
      const sDiv = document.createElement('div');
      sDiv.className = 'adm-meta';
      sDiv.textContent = `${isRu ? 'Счёт/тел:' : 'Ҳисоб/тел:'} ${p.sender_account}`;
      tdUser.append(sDiv);
    }
    if (p.created_at) {
      const dDiv = document.createElement('div');
      dDiv.className = 'adm-meta';
      dDiv.textContent = String(p.created_at).slice(0, 16).replace('T', ' ');
      tdUser.append(dDiv);
    }

    const td1 = document.createElement('td');
    const mainPos = p.ocr_payload?.primary_position ? formatPositionTitle(p.ocr_payload.primary_position, lang) : '';
    const extraCnt = Array.isArray(p.ocr_payload?.extra_positions) ? p.ocr_payload.extra_positions.length : 0;
    const reqMonths = Number(p.ocr_payload?.months || 1);
    const reqPkg = getSubscriptionPackage(reqMonths);
    const discInfo = reqPkg.discountPct > 0 ? ` (-${reqPkg.discountPct}%)` : '';
    const pkgInfo = ` · ${reqPkg.months} ${isRu ? 'мес.' : 'моҳ'}${discInfo}`;
    const packCnt = Number(p.storage_pack_count || p.ocr_payload?.storage_pack_count || 0);
    const proInfo = packCnt > 0 ? ` · Pro×${packCnt}` : '';
    const aliyaInfo = p.include_aliya ? ' · Алия AI' : '';
    const posStr = mainPos ? ` · ${mainPos}${extraCnt ? ` (+${extraCnt})` : ''}` : '';
    const orgLabel = p.organization_name || orgShortName(p.organization_id);
    const mainLine = document.createElement('div');
    mainLine.textContent = `${orgLabel} · ${p.provider_code} · ${p.amount_declared ?? '—'} ${p.currency}${posStr}${pkgInfo}${aliyaInfo}${proInfo}`;
    td1.append(mainLine);

    const exp = Number(p.expected_amount ?? p.ocr_payload?.expected_amount_tjs ?? p.ocr_payload?.expected_amount ?? 0);
    const paid = Number(p.amount_declared || 0);
    if (p.status === 'underpaid') {
      const acctSum = getActiveUnderpaidSummary(p.submitted_by, p.organization_id);
      const missingAmt = acctSum ? acctSum.shortfall : Math.max(0, Number((exp - paid).toFixed(2)));
      const shortPill = document.createElement('span');
      shortPill.className = 'pill danger';
      shortPill.style.marginTop = '4px';
      shortPill.textContent = isRu
        ? `НЕДОПЛАТА: тариф ${exp} с., не хватает ${missingAmt} с.`
        : `НОРАСОӢ: тарофа ${exp} с., намерасад ${missingAmt} с.`;
      td1.append(shortPill);
    } else if (exp > 0 && (paid - exp) > 2) {
      const overPill = document.createElement('span');
      overPill.className = 'pill warn';
      overPill.style.marginTop = '4px';
      overPill.textContent = isRu
        ? `+${(paid - exp).toFixed(2)} с. переплата (возврат: 907 972295)`
        : `+${(paid - exp).toFixed(2)} с. барзиёд (бозпас: 907 972295)`;
      td1.append(overPill);
    }

    const td2 = document.createElement('td');
    const hashEl = document.createElement('small');
    const txPart = p.transaction_id ? ` · TX:${p.transaction_id}` : '';
    const recPart = p.recipient_account ? ` · ->${p.recipient_account}` : '';
    const okPart = p.status_confirmed ? ' · OK' : '';
    const payStatusLabel = p.status === 'verified'
      ? (isRu ? 'Подтверждён' : 'Тасдиқшуда')
      : p.status === 'rejected'
        ? (isRu ? 'Отклонён' : 'Радшуда')
        : p.status === 'underpaid'
          ? (isRu ? 'Недоплата' : 'Норасоии пардохт')
          : (isRu ? 'Ожидает проверки' : 'Интизори тафтиш');
    hashEl.textContent = `${payStatusLabel}${txPart}${recPart}${okPart}`;
    const ocrEl = document.createElement('div');
    ocrEl.textContent = p.ocr_text ? p.ocr_text.slice(0, 140) : '—';
    td2.append(hashEl, ocrEl);

    const viewBtn = document.createElement('button');
    viewBtn.type = 'button';
    viewBtn.className = 'btn alt sm';
    viewBtn.style.marginTop = '5px';
    viewBtn.textContent = isRu ? 'Посмотреть чек' : 'Дидани чек';
    viewBtn.addEventListener('click', () => openReceiptPreviewModal(p));
    td2.append(viewBtn);

    const td3 = document.createElement('td');
    if (p.status === 'pending' || p.status === 'underpaid') {
      td3.append(buildPaymentReviewButtons(p, reqPkg, isRu));
    } else {
      td3.textContent = p.review_note || payStatusLabel;
    }
    tr.append(tdUser, td1, td2, td3);
    return tr;
  }) : [emptyRow(4)]));

  // Blacklist & Fraud Strikes Table
  const blBody = $('blacklistTbody');
  if (blBody) {
    blBody.replaceChildren(...(blacklistRows.length ? blacklistRows.map(row => {
      const tr = document.createElement('tr');
      const td1 = document.createElement('td');
      const st = document.createElement('strong');
      st.textContent = row.login_name || '—';
      td1.append(st);
      if (row.full_name) {
        const fn = document.createElement('div');
        fn.className = 'adm-meta';
        fn.textContent = row.full_name;
        td1.append(fn);
      }

      const td2 = document.createElement('td');
      const orgNames = Array.isArray(row.organizations)
        ? row.organizations.map(o => o.organization_name || o.name).filter(Boolean).join(', ')
        : row.organization_name || '';
      td2.textContent = orgNames || '—';

      const td3 = document.createElement('td');
      const pill = document.createElement('span');
      pill.className = `pill ${row.is_blacklisted ? 'danger' : 'warn'}`;
      pill.textContent = row.is_blacklisted
        ? (isRu ? `Заблокирован (${row.fraud_strike_count}/3)` : `Маҳкам (${row.fraud_strike_count}/3)`)
        : (isRu ? `Предупреждений: ${row.fraud_strike_count}/3` : `Огоҳӣ: ${row.fraud_strike_count}/3`);
      td3.append(pill);
      if (row.blacklist_reason) {
        const rDiv = document.createElement('div');
        rDiv.className = 'adm-meta';
        rDiv.textContent = row.blacklist_reason;
        td3.append(rDiv);
      }
      const strikes = Array.isArray(row.strikes) ? row.strikes : [];
      for (const s of strikes.slice(0, 3)) {
        const sLine = document.createElement('div');
        sLine.className = 'adm-meta';
        let reasonTxt = '';
        if (s.reason === 'duplicate_other_user') {
          reasonTxt = isRu
            ? `Чужой чек (уже отпр.: ${s.matched_user_login || '—'})`
            : `Чеки бегона (${s.matched_user_login || '—'})`;
        } else if (s.reason === 'wrong_recipient') {
          const gotRecip = s.details?.recipient_account || '—';
          reasonTxt = isRu
            ? `Перевод на чужой номер (${gotRecip} вместо 907972295)`
            : `Интиқол ба рақами бегона (${gotRecip} ба ҷои 907972295)`;
        } else {
          reasonTxt = isRu ? 'Старый чек до создания аккаунта' : 'Чеки пеш аз кушодани ҳисоб';
        }
        sLine.textContent = `• ${String(s.created_at || '').slice(0, 16).replace('T', ' ')} — ${reasonTxt}${s.transaction_id ? ` (TX:${s.transaction_id})` : ''}`;
        td3.append(sLine);
      }

      const td4 = document.createElement('td');
      const actWrap = document.createElement('div');
      actWrap.className = 'adm-row';
      actWrap.style.marginTop = '0';
      if (row.is_blacklisted || row.fraud_strike_count > 0) {
        const unbanBtn = document.createElement('button');
        unbanBtn.type = 'button';
        unbanBtn.className = 'btn sm';
        unbanBtn.textContent = isRu ? 'Разблокировать' : 'Кушодан';
        unbanBtn.addEventListener('click', async () => {
          unbanBtn.disabled = true;
          try {
            await client.adminSetBlacklistStatus({
              p_user_id: row.user_id,
              p_blacklisted: false,
              p_reset_strikes: true,
              p_note: 'Unblocked by admin',
            });
            setStatus(t('saved'));
            await refreshAll();
          } catch (err) {
            setStatus(err.message, 'error');
            unbanBtn.disabled = false;
          }
        });
        actWrap.append(unbanBtn);
      }
      if (!row.is_blacklisted) {
        const banBtn = document.createElement('button');
        banBtn.type = 'button';
        banBtn.className = 'btn danger sm';
        banBtn.textContent = isRu ? 'В чёрный список' : 'Ба рӯйхати сиёҳ';
        banBtn.addEventListener('click', async () => {
          banBtn.disabled = true;
          try {
            await client.adminSetBlacklistStatus({
              p_user_id: row.user_id,
              p_blacklisted: true,
              p_reset_strikes: false,
              p_note: 'Blacklisted manually by admin',
            });
            setStatus(t('saved'));
            await refreshAll();
          } catch (err) {
            setStatus(err.message, 'error');
            banBtn.disabled = false;
          }
        });
        actWrap.append(banBtn);
      }
      td4.append(actWrap);
      tr.append(td1, td2, td3, td4);
      return tr;
    }) : [emptyRow(4)]));
  }
}

for (const btn of document.querySelectorAll('.adm-tabs button')) {
  btn.addEventListener('click', () => showTab(btn.dataset.tab));
}

$('orgTypePreset').addEventListener('change', () => { renderOrgParentOptions(); renderDatalists(); });
$('orgRegion').addEventListener('input', () => { renderOrgParentOptions(); renderDatalists(); });
$('orgDistrict').addEventListener('input', () => { renderOrgParentOptions(); renderDatalists(); });
$('orgJamoat')?.addEventListener('input', renderDatalists);

$('filterRegion').addEventListener('change', () => {
  renderFilterSelects();
  renderTables();
});
$('filterDistrict').addEventListener('change', renderTables);
document.querySelectorAll('[data-org-kind]').forEach(button => button.addEventListener('click', () => {
  $('filterKind').value = button.dataset.orgKind;
  renderTables();
}));
$('filterSearch').addEventListener('input', renderTables);

$('tariffGroupFilter').addEventListener('change', renderTables);
$('tariffSearch').addEventListener('input', renderTables);

$('roleRegionFilter').addEventListener('change', () => {
  renderOrgSelects();
  renderPositionControls();
  const firstPos = $('rolePrimaryPos').value;
  if (firstPos) $('roleName').value = getRoleForPosition(firstPos);
});
$('roleModalOrgKindFilter')?.addEventListener('change', () => {
  renderOrgSelects();
  renderPositionControls();
  const firstPos = $('rolePrimaryPos').value;
  if (firstPos) $('roleName').value = getRoleForPosition(firstPos);
});
$('roleModalDistrictFilter')?.addEventListener('change', () => {
  renderOrgSelects();
  renderPositionControls();
  const firstPos = $('rolePrimaryPos').value;
  if (firstPos) $('roleName').value = getRoleForPosition(firstPos);
});
$('roleJumpCreateAuthorityBtn')?.addEventListener('click', () => {
  const kind = $('roleModalOrgKindFilter')?.value || 'maorif';
  const reg = $('roleRegionFilter')?.value || '';
  closeRoleEditorModal();
  showTab('orgs');
  if ($('orgTypePreset')) $('orgTypePreset').value = kind === 'raesat' ? 'raesat' : 'maorif';
  if (reg && $('orgRegion')) $('orgRegion').value = reg;
  renderOrgParentOptions();
  $('orgName')?.focus();
});
$('roleGenPassBtn')?.addEventListener('click', () => {
  const inp = $('roleTempPassword');
  if (!inp) return;
  inp.value = generateStrongPass();
  inp.type = 'text';
});
$('licRegionFilter').addEventListener('change', renderOrgSelects);

$('roleOrg').addEventListener('change', () => {
  renderOrgQuotaBanner();
  renderPositionControls();
  const firstPos = $('rolePrimaryPos').value;
  if (firstPos) $('roleName').value = getRoleForPosition(firstPos);
});

$('rolePrimaryPos').addEventListener('change', () => {
  const code = $('rolePrimaryPos').value;
  $('roleName').value = getRoleForPosition(code);
  const rt = roleTariffs.find(r => r.position_code === code);
  if (rt?.default_max_devices) $('roleMaxDevices').value = String(rt.default_max_devices);
  renderPositionControls();
});

$('roleUserPick').addEventListener('change', e => {
  const u = userById(e.target.value);
  if (!u) {
    resetRoleFormToCreateMode({ openModal: false });
    return;
  }
  const m = memberships.find(mm => mm.user_id === u.id) || null;
  selectUserForPermissions(u, m, { openModal: false });
});

const applyRoleUserSearch = () => {
  roleUserSearchQuery = ($('roleUserSearch')?.value || '').trim();
  renderTables();
};
$('roleUserSearchBtn')?.addEventListener('click', applyRoleUserSearch);
$('roleUserSearch')?.addEventListener('input', applyRoleUserSearch);
$('roleUserSearch')?.addEventListener('keydown', e => {
  if (e.key === 'Enter') {
    e.preventDefault();
    applyRoleUserSearch();
  }
});
$('roleUserSearchClearBtn')?.addEventListener('click', () => {
  if ($('roleUserSearch')) $('roleUserSearch').value = '';
  roleUserSearchQuery = '';
  renderTables();
  $('roleUserSearch')?.focus();
});
$('roleUserStatusFilter')?.addEventListener('change', e => {
  roleUserStatusFilter = e.target.value || 'all';
  renderTables();
});
$('roleOrgKindFilter')?.addEventListener('change', e => {
  roleOrgKindFilter = e.target.value || 'all';
  renderTables();
});
$('roleNewUserBtn')?.addEventListener('click', () => {
  resetRoleFormToCreateMode({ openModal: true, orgKindPreset: 'all' });
});
$('roleQuickMaorifBtn')?.addEventListener('click', () => {
  resetRoleFormToCreateMode({ openModal: true, orgKindPreset: 'maorif' });
});
$('roleQuickRaesatBtn')?.addEventListener('click', () => {
  resetRoleFormToCreateMode({ openModal: true, orgKindPreset: 'raesat' });
});
$('paySearchInput')?.addEventListener('input', e => {
  paySearchQuery = e.target.value || '';
  renderPaymentsAndAnalytics();
});
$('payStatusFilter')?.addEventListener('change', e => {
  payStatusFilter = e.target.value || 'all';
  renderPaymentsAndAnalytics();
});
$('paySortSelect')?.addEventListener('change', e => {
  paySortOrder = e.target.value || 'newest';
  renderPaymentsAndAnalytics();
});
$('admPayJumpUnderpaidBtn')?.addEventListener('click', () => {
  $('admUnderpaidSection')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
});
$('admPayJumpBlacklistBtn')?.addEventListener('click', () => {
  $('admBlacklistSection')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
});
$('admReceiptModalCloseBtn')?.addEventListener('click', closeReceiptPreviewModal);
$('admReceiptImageModal')?.addEventListener('click', e => {
  if (e.target === $('admReceiptImageModal')) closeReceiptPreviewModal();
});
$('roleSwitchToCreateBtn')?.addEventListener('click', () => {
  resetRoleFormToCreateMode({ openModal: true });
});
function selectedSubscriptionMembership() {
  return memberships.find(m => m.id === selectedRoleUser?.membershipId) || null;
}

$('roleTestSubscriptionBtn')?.addEventListener('click', async () => {
  const mem = selectedSubscriptionMembership();
  if (!mem) return;
  const next = !mem.subscription_test_locked;
  const ok = await smConfirm({
    title: lang === 'ru' ? 'Тестовая блокировка' : 'Маҳдудияти санҷишӣ',
    message: lang === 'ru'
      ? (next ? 'Показать пользователю экран оплаты? Реальный оплаченный срок сохранится.' : 'Снять тестовую блокировку? Реальный срок не изменится.')
      : (next ? 'Равзанаи пардохт ба корбар нишон дода шавад? Муҳлати воқеӣ нигоҳ дошта мешавад.' : 'Маҳдудияти санҷишӣ хомӯш карда шавад? Муҳлати воқеӣ тағйир намеёбад.'),
    confirmLabel: lang === 'ru' ? 'Подтвердить' : 'Тасдиқ', cancelLabel: t('cancelBtn'),
  });
  if (!ok) return;
  const btn = $('roleTestSubscriptionBtn'); btn.disabled = true;
  try {
    await client.adminControlPersonalSubscription({ p_membership_id: mem.id, p_action: 'test', p_test_locked: next });
    mem.subscription_test_locked = next;
    syncRoleEditorModeUi();
    const refreshed = await refreshAll();
    setRoleFormStatus(refreshed ? t('saved') : (lang === 'ru'
      ? 'Команда выполнена, но обновить список не удалось. Проверьте соединение и обновите страницу.'
      : 'Амалиёт иҷро шуд, вале рӯйхат нав нашуд. Пайвастро санҷида, саҳифаро нав кунед.'), refreshed ? '' : 'warn');
  } catch (err) { setRoleFormStatus(formatDeviceActionError(err), 'error'); }
  finally { btn.disabled = false; }
});

$('roleSetExpiryBtn')?.addEventListener('click', async () => {
  const mem = selectedSubscriptionMembership();
  if (!mem) return;
  const raw = $('roleSubscriptionExpiry').value;
  const parsed = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(raw) ? new Date(`${raw}:00+05:00`) : new Date(NaN);
  if (!Number.isFinite(parsed.getTime()) || new Date(parsed.getTime() + 5 * 3600000).toISOString().slice(0, 16) !== raw) {
    setRoleFormStatus(lang === 'ru' ? 'Укажите корректные дату и время.' : 'Сана ва вақти дурустро ворид кунед.', 'error'); return;
  }
  const ok = await smConfirm({
    title: lang === 'ru' ? 'Изменение реального срока' : 'Тағйири муҳлати воқеӣ',
    message: lang === 'ru'
      ? `Изменить РЕАЛЬНЫЙ оплаченный срок на ${raw.replace('T', ' ')} по времени Таджикистана? Это не тестовая блокировка.`
      : `Муҳлати ВОҚЕИИ пардохтшударо ба ${raw.replace('T', ' ')} бо вақти Тоҷикистон иваз мекунед? Ин санҷиши маҳдудият нест.`,
    confirmLabel: lang === 'ru' ? 'Изменить срок' : 'Тағйири муҳлат', cancelLabel: t('cancelBtn'), danger: true,
  });
  if (!ok) return;
  const btn = $('roleSetExpiryBtn'); btn.disabled = true;
  try {
    await client.adminControlPersonalSubscription({ p_membership_id: mem.id, p_action: 'set_expiry', p_expires_at: parsed.toISOString() });
    await refreshAll(); setRoleFormStatus(t('saved'));
  } catch (err) { setRoleFormStatus(err.message, 'error'); }
  finally { btn.disabled = false; }
});

$('roleModalCloseBtn')?.addEventListener('click', closeRoleEditorModal);
$('roleModalCancelBtn')?.addEventListener('click', closeRoleEditorModal);
$('roleEditorModal')?.addEventListener('click', e => {
  if (e.target === $('roleEditorModal')) closeRoleEditorModal();
});
$('roleEditorModal')?.addEventListener('keydown', e => trapModalFocus(e.currentTarget, e));
$('admReceiptImageModal')?.addEventListener('keydown', e => trapModalFocus(e.currentTarget, e));
window.addEventListener('keydown', e => {
  if (e.key !== 'Escape' || document.querySelector('.sm-dlg-backdrop')) return;
  if ($('roleEditorModal') && !$('roleEditorModal').hidden) {
    closeRoleEditorModal();
    return;
  }
  if ($('admReceiptImageModal') && !$('admReceiptImageModal').hidden) closeReceiptPreviewModal();
});
$('roleModalResetPassBtn')?.addEventListener('click', async () => {
  if (!selectedRoleUser?.userId) return;
  const btn = $('roleModalResetPassBtn');
  if (btn) btn.disabled = true;
  setRoleFormStatus('');
  try {
    const res = await client.adminUsers({ action: 'reset_password', user_id: selectedRoleUser.userId });
    showIssuedCredentials({
      ...res,
      organization_id: selectedRoleUser.orgId || $('roleOrg').value,
      primary_position: $('rolePrimaryPos').value,
      extra_positions: [...selectedExtraSet],
      max_devices: Number($('roleMaxDevices').value || 2),
    },{inModal:true});
    setStatus(t('saved'));
    setRoleFormStatus(t('saved'));
  } catch (err) {
    const msg = err?.message || 'Reset password failed';
    setRoleFormStatus(msg, 'error');
    setStatus(msg, 'error');
  } finally {
    if (btn) btn.disabled = false;
  }
});
$('roleModalResetDevBtn')?.addEventListener('click', async () => {
  if (!selectedRoleUser?.userId || !selectedRoleUser?.orgId) return;
  const ok = await smConfirm({
    title: t('resetDevices'),
    message: lang === 'ru' ? 'Отключить все устройства этого пользователя в выбранном учреждении?' : 'Ҳамаи дастгоҳҳои ин корбар дар муассисаи интихобшуда ҷудо карда шаванд?',
    confirmLabel: t('resetDevices'), cancelLabel: t('cancelBtn'),
  });
  if (!ok) return;
  const btn = $('roleModalResetDevBtn');
  if (btn) btn.disabled = true;
  setRoleFormStatus('');
  try {
    await client.adminResetUserDevices({
      p_user_id: selectedRoleUser.userId,
      p_org_id: selectedRoleUser.orgId,
      p_device_id: null,
    });
    const refreshed = await refreshAll();
    if (refreshed) {
      setStatus(t('saved'));
      setRoleFormStatus(t('saved'));
    } else {
      setRoleFormStatus(lang === 'ru' ? 'Команда выполнена, но список не обновился. Проверьте соединение и обновите страницу.' : 'Амалиёт иҷро шуд, вале рӯйхат нав нашуд. Пайвастро санҷида, саҳифаро нав кунед.', 'warn');
    }
  } catch (err) {
    const msg = formatDeviceActionError(err);
    setRoleFormStatus(msg, 'error');
    setStatus(msg, 'error');
  } finally {
    if (btn) btn.disabled = false;
  }
});
function formatDeviceActionError(err) {
  if (/failed to fetch|networkerror|load failed/i.test(String(err?.message || ''))) {
    return lang === 'ru'
      ? 'Нет ответа от сервера. Операция могла выполниться: обновите список устройств перед повторной попыткой.'
      : 'Аз сервер ҷавоб наомад. Амалиёт шояд иҷро шуд: пеш аз кӯшиши такрорӣ рӯйхати дастгоҳҳоро нав кунед.';
  }
  return formatActionError(err);
}

$('roleModalRemoveMembershipBtn')?.addEventListener('click', async () => {
  const mem = selectedSubscriptionMembership();
  if (!mem) return;
  const ok = await smConfirm({
    title: t('removeMembership'),
    message: lang === 'ru' ? 'Открепить пользователя от этого учреждения? Его доступ и подписка в нём будут удалены.' : 'Корбар аз ин муассиса ҷудо карда шавад? Дастрасӣ ва обунаи ӯ дар ин муассиса нест мешаванд.',
    confirmLabel: t('removeMembership'), cancelLabel: t('cancelBtn'), danger: true,
  });
  if (!ok) return;
  const btn = $('roleModalRemoveMembershipBtn'); btn.disabled = true;
  try {
    await client.adminRemoveMembership(mem.id);
    selectedRoleUser.membershipId = null; selectedRoleUser.orgId = null;
    await refreshAll(); setRoleFormStatus(t('saved'));
  } catch (err) { setRoleFormStatus(formatDeviceActionError(err), 'error'); }
  finally { btn.disabled = false; }
});

$('roleDeleteUserBtn')?.addEventListener('click', () => {
  if (!selectedRoleUser?.userId) return;
  const u = userById(selectedRoleUser.userId) || {
    id: selectedRoleUser.userId,
    email: selectedRoleUser.email,
    login_name: selectedRoleUser.loginName,
    full_name: selectedRoleUser.fullName,
  };
  confirmAndDeleteUser(u);
});
$('roleGrantFreeAccess')?.addEventListener('change', syncGrantDaysVisibility);
$('roleTesterPresetBtn')?.addEventListener('click', () => {
  if ($('roleAccountActive')) $('roleAccountActive').checked = true;
  if ($('roleGrantFreeAccess')) $('roleGrantFreeAccess').checked = true;
  if ($('roleGrantDays')) $('roleGrantDays').value = '365';
  if ($('roleAliyaEnabled')) $('roleAliyaEnabled').checked = true;
  if ($('roleProStorageEnabled')) $('roleProStorageEnabled').checked = true;
  if ($('roleMaxDevices') && Number($('roleMaxDevices').value || 0) < 2) {
    $('roleMaxDevices').value = '2';
  }
  syncGrantDaysVisibility();
  setRoleFormStatus(t('testerPresetApplied'));
});

$('orgGenCode').addEventListener('click', () => {
  $('orgCode').value = generateSchoolCode($('orgName').value, $('orgCode').value);
});
$('orgCancelEdit').addEventListener('click', resetOrgEditor);

$('copyAccessBtn').addEventListener('click', async () => {
  const txt = $('issuedAccessText').textContent;
  if (!txt) return;
  try {
    await navigator.clipboard.writeText(txt);
    setStatus(t('copiedCredentials'));
  } catch {
    setStatus(txt);
  }
});
$('closeAccessBtn').addEventListener('click', () => { $('issuedAccessCard').hidden = true; });

function applyWorkspaceAuthContext(ctx) {
  const perms = Array.isArray(ctx?.admin_permissions) ? ctx.admin_permissions : [];
  const isSuper = Boolean(ctx?.is_super_admin);
  const isMgr = Boolean(ctx?.is_admin_manager && perms.length > 0);
  if (!isSuper && !isMgr) return false;
  currentAdminUserId = ctx?.user_id || client.session?.user?.id || null;
  adminAccess = {
    isSuperAdmin: isSuper,
    isManager: isMgr,
    permissions: isSuper ? [...MANAGER_PERM_KEYS, 'managers'] : perms,
    regionScope: ctx?.admin_region_scope || null,
  };
  return true;
}

$('admLoginForm').addEventListener('submit', async e => {
  e.preventDefault();
  setStatus('');
  const btn = e.target.querySelector('button[type="submit"]');
  setBtnLoading(btn, true);
  try {
    await client.signIn($('loginEmail').value, $('loginPassword').value);
    $('loginPassword').value = '';
    const ctx = await client.getWorkspaceContext();
    if (!applyWorkspaceAuthContext(ctx)) {
      await client.signOut();
      setStatus(t('needSuperAdmin'), 'error');
      return;
    }
    $('admLoginCard').hidden = true;
    $('admWorkspace').hidden = false;
    $('signOutBtn').hidden = false;
    $('reloadBtn').hidden = false;
    setStatus(t('signedIn'));
    syncAdminSidebarAndAccess();
    await refreshAll();
  } catch (err) {
    setStatus(err.message, 'error');
  } finally {
    setBtnLoading(btn, false);
  }
});

$('signOutBtn').addEventListener('click', async () => {
  await client.signOut();
  currentAdminUserId = null;
  adminAccess = { isSuperAdmin: false, isManager: false, permissions: [], regionScope: null };
  closeRoleEditorModal();
  $('admLoginCard').hidden = false;
  $('admWorkspace').hidden = true;
  $('signOutBtn').hidden = true;
  $('reloadBtn').hidden = true;
  setStatus('');
});

$('admThemeToggle')?.addEventListener('click', () => {
  applyTheme(theme === 'dark' ? 'light' : 'dark');
});

$('admMenuToggle')?.addEventListener('click', () => {
  syncSidebarCollapsedState(!sidebarCollapsed);
});

$('admSidebarCollapseBtn')?.addEventListener('click', () => {
  syncSidebarCollapsedState(!sidebarCollapsed);
});

window.addEventListener('resize', () => {
  syncSidebarCollapsedState(sidebarCollapsed);
});

$('managerForm')?.addEventListener('submit', async e => {
  e.preventDefault();
  if (!adminAccess.isSuperAdmin) return;
  setMgrFormStatus('');
  const loginVal = $('mgrLogin')?.value?.trim() || '';
  const fullName = $('mgrFullName')?.value?.trim() || '';
  const passVal = $('mgrPassword')?.value?.trim() || '';
  if (!editingMgrUserId) {
    const parsed = normalizeLoginIdentifier(loginVal);
    if (!loginVal || !parsed.valid) {
      const msg = t('mgrErrInvalidLogin');
      setMgrFormStatus(msg, 'error');
      setStatus(msg, 'error');
      $('mgrLogin')?.focus();
      return;
    }
  }
  if (!fullName) {
    const msg = t('mgrErrFullName');
    setMgrFormStatus(msg, 'error');
    setStatus(msg, 'error');
    $('mgrFullName')?.focus();
    return;
  }
  if (passVal && passVal.length < 6) {
    const msg = t('mgrErrPassShort');
    setMgrFormStatus(msg, 'error');
    setStatus(msg, 'error');
    $('mgrPassword')?.focus();
    return;
  }
  const perms = [...selectedMgrPerms];
  if (!perms.length) {
    const msg = t('mgrErrNoPerms');
    setMgrFormStatus(msg, 'error');
    setStatus(msg, 'error');
    return;
  }
  const btn = $('mgrSaveBtn');
  setBtnLoading(btn, true);
  try {
    const res = await client.adminUsers({
      action: 'create_or_update_admin_manager',
      user_id: editingMgrUserId || undefined,
      login: loginVal || undefined,
      full_name: fullName,
      password: passVal || undefined,
      permissions: perms,
      region_scope: $('mgrRegionScope').value || null,
      is_active: $('mgrActive').checked,
      notes: $('mgrNotes').value.trim(),
    });
    if (res?.temporary_password && $('mgrIssuedCard') && $('mgrIssuedText')) {
      $('mgrIssuedText').textContent = `${t('mgrLogin')}: ${res.login_name || res.email}\n${t('tempPassword')}: ${res.temporary_password}`;
      $('mgrIssuedCard').hidden = false;
    } else if ($('mgrIssuedCard')) {
      $('mgrIssuedCard').hidden = true;
    }
    resetManagerForm({ keepStatus: true });
    setMgrFormStatus(t('mgrSaved'));
    setStatus(t('mgrSaved'));
    await refreshAll();
  } catch (err) {
    const msg = describeManagerError(err);
    setMgrFormStatus(msg, 'error');
    setStatus(msg, 'error');
  } finally {
    setBtnLoading(btn, false);
  }
});

$('mgrResetBtn')?.addEventListener('click', () => resetManagerForm());
$('mgrCopyAccessBtn')?.addEventListener('click', async () => {
  const txt = $('mgrIssuedText')?.textContent;
  if (!txt) return;
  try {
    await navigator.clipboard.writeText(txt);
    setMgrFormStatus(t('copiedCredentials'));
    setStatus(t('copiedCredentials'));
  } catch {
    setMgrFormStatus(txt);
  }
});
$('mgrCloseAccessBtn')?.addEventListener('click', () => {
  if ($('mgrIssuedCard')) $('mgrIssuedCard').hidden = true;
});

$('reloadBtn').addEventListener('click', refreshAll);

$('orgForm').addEventListener('submit', async e => {
  e.preventDefault();
  const preset = $('orgTypePreset').value;
  const { kind, authority_tier } = presetToKindTier(preset);
  const district = preset === 'raesat' ? null : (normalizeDistrictInput($('orgDistrict').value) || null);
  const jamoat = preset === 'school' ? ($('orgJamoat')?.value?.trim() || null) : null;
  const village = preset === 'school' ? ($('orgVillage')?.value?.trim() || null) : null;
  try {
    await client.adminUpsertOrganization({
      p_name: $('orgName').value.trim(),
      p_kind: kind,
      p_parent_id: preset === 'raesat' ? null : ($('orgParent').value || null),
      p_authority_tier: authority_tier,
      p_region_name: $('orgRegion').value.trim() || null,
      p_district_name: district,
      p_school_code: $('orgCode').value.trim() || null,
      p_org_id: editingOrgId || null,
      p_jamoat_name: jamoat,
      p_village_name: village,
    });
    resetOrgEditor();
    setStatus(t('saved'));
    await refreshAll();
  } catch (err) {
    setStatus(err.message, 'error');
  }
});

$('roleForm').addEventListener('submit', async e => {
  e.preventDefault();
  setRoleFormStatus('');
  const isSelectedMode = Boolean(selectedRoleUser?.userId);
  const loginValue = isSelectedMode ? selectedRoleUser.loginName : $('roleUserId').value.trim();
  const orgId = $('roleOrg').value;
  const primaryPos = $('rolePrimaryPos').value;
  const role = $('roleName').value;
  if (!orgId) {
    setRoleFormStatus(lang === 'ru' ? 'Выберите организацию/школу' : 'Ташкилот/мактабро интихоб кунед', 'error');
    return;
  }
  if (!primaryPos) {
    setRoleFormStatus(lang === 'ru' ? 'Выберите должность' : 'Вазифаро интихоб кунед', 'error');
    return;
  }
  const extraPositions = [...selectedExtraSet].filter(c => c !== primaryPos);
  const maxExtra = Math.max(extraPositions.length, Number($('roleMaxExtra').value || 0));
  const maxDevices = Math.max(1, Number($('roleMaxDevices').value || 2));
  const accountActive = $('roleAccountActive').checked;
  const aliyaEnabled = $('roleAliyaEnabled')?.checked === true;
  const proChecked = $('roleProStorageEnabled')?.checked === true;
  const storagePackCount = proChecked
    ? Math.max(1, Number(selectedRoleUser?.proPackCount || 0))
    : 0;
  const grantFreeChecked = $('roleGrantFreeAccess')?.checked === true;
  const grantDays = grantFreeChecked ? Number($('roleGrantDays')?.value ?? 365) : null;
  const fullName = $('roleFullName').value.trim();
  const password = isSelectedMode ? '' : $('roleTempPassword').value.trim();
  const resetPass = isSelectedMode ? false : $('roleResetPass').checked;

  const submitBtn = $('roleSubmitBtn');
  setBtnLoading(submitBtn, true);
  try {
    const res = await client.adminUsers({
      action: 'assign_or_create',
      ...(isSelectedMode
        ? { user_id: selectedRoleUser.userId }
        : (loginValue ? { login: loginValue } : {})),
      org_id: orgId,
      role,
      primary_position: primaryPos,
      extra_positions: extraPositions,
      max_extra_positions: maxExtra,
      max_devices: maxDevices,
      account_active: accountActive,
      aliya_enabled: aliyaEnabled,
      ...(grantDays !== null ? { grant_days: grantDays } : {}),
      storage_pack_count: storagePackCount,
      full_name: fullName,
      preferred_lang: lang,
      ...(password ? { password } : {}),
      reset_password: resetPass,
    });
    if (res?.created || res?.temporary_password) {
      showIssuedCredentials(res);
    } else {
      $('issuedAccessCard').hidden = true;
    }
    $('roleTempPassword').value = '';
    $('roleResetPass').checked = false;
    const savedLabel = res?.login_name || loginValue || fullName || '—';
    closeRoleEditorModal();
    setStatus(t('savedUserPerms').replace('{login}', savedLabel));
    await refreshAll();
  } catch (err) {
    const msg = formatActionError(err, 'Error');
    setRoleFormStatus(msg, 'error');
    setStatus(msg, 'error');
  } finally {
    setBtnLoading(submitBtn, false);
  }
});

$('licForm').addEventListener('submit', async e => {
  e.preventDefault();
  try {
    await client.adminSetLicense({
      p_org_id: $('licOrg').value,
      p_status: $('licStatus').value,
      p_plan_code: $('licPlan').value.trim() || 'standard',
      p_expires_at: new Date(`${$('licExpires').value}T23:59:59Z`).toISOString(),
      p_grace_days: Number($('licGraceDays').value || 30),
      p_notes: $('licNotes').value.trim(),
      p_max_accounts: Math.max(1, Number($('licMaxAccounts').value || 1)),
      p_max_positions_per_account: Math.max(1, Number($('licMaxPos').value || 1)),
      p_default_max_devices: Math.max(1, Number($('licDefaultDev').value || 2)),
    });
    setStatus(t('saved'));
    await refreshAll();
  } catch (err) {
    setStatus(err.message, 'error');
  }
});

$('licExpires').value = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);

$('sendRecoveryBtn').addEventListener('click', async () => {
  setStatus('');
  const email = $('loginEmail').value.trim();
  if (!email) return;
  try {
    await client.requestPasswordRecovery(email, location.href.split('#')[0]);
    setStatus(t('recoverySent'));
  } catch (err) {
    setStatus(err.message, 'error');
  }
});

$('admPasswordForm').addEventListener('submit', async e => {
  e.preventDefault();
  try {
    await client.updatePassword($('newPasswordInput').value);
    $('newPasswordInput').value = '';
    $('admPasswordCard').hidden = true;
    setStatus(t('saved'));
  } catch (err) {
    setStatus(err.message, 'error');
  }
});

$('planForm').addEventListener('submit', async e => {
  e.preventDefault();
  try {
    await client.adminUpsertSubscriptionPlan({
      p_code: $('planCode').value.trim(),
      p_title_tg: $('planTitleTg').value.trim(),
      p_title_ru: $('planTitleRu').value.trim(),
      p_price_tjs: Number($('planPrice').value),
      p_duration_days: Number($('planDays').value),
      p_recipient_phone: $('planPhone').value.trim(),
      p_supported_providers: ['amonat', 'dcity'],
      p_is_active: true,
    });
    setStatus(t('saved'));
    await refreshAll();
  } catch (err) {
    setStatus(err.message, 'error');
  }
});

(async function restoreUrlOrSession() {
  let authType = '';
  if (location.hash && location.hash.includes('access_token=')) {
    const params = new URLSearchParams(location.hash.slice(1));
    const accessToken = params.get('access_token');
    const refreshToken = params.get('refresh_token');
    authType = params.get('type') || '';
    if (accessToken) {
      client.setSession({ access_token: accessToken, refresh_token: refreshToken || '' });
      history.replaceState(null, '', location.pathname + location.search);
    }
  }
  if (!client.session?.access_token) return;
  try {
    const ctx = await client.getWorkspaceContext();
    if (applyWorkspaceAuthContext(ctx)) {
      $('admLoginCard').hidden = true;
      $('admWorkspace').hidden = false;
      $('signOutBtn').hidden = false;
      $('reloadBtn').hidden = false;
      if (authType === 'recovery' || authType === 'magiclink') $('admPasswordCard').hidden = false;
      setStatus(t('signedIn'));
      syncAdminSidebarAndAccess();
      await refreshAll();
    } else {
      await client.signOut();
      setStatus(t('needSuperAdmin'), 'error');
    }
  } catch {
    await client.signOut();
  }
})();

const hasCyrillic = v => /[\u0400-\u04FF]/.test(String(v || ''));
function wirePassEye(btnId, inpId) {
  const btn = $(btnId);
  if (!btn) return;
  const sync = () => {
    const shown = $(inpId)?.type === 'text';
    btn.innerHTML = smIcon(shown ? 'eyeOff' : 'eye', 16);
    btn.setAttribute('aria-label', shown ? 'Пинҳон кардани рамз' : 'Нишон додани рамз');
    btn.setAttribute('aria-pressed', String(shown));
  };
  sync();
  btn.addEventListener('click', () => {
    const inp = $(inpId);
    if (!inp) return;
    inp.type = inp.type === 'password' ? 'text' : 'password';
    sync();
  });
}
wirePassEye('toggleAdmLoginPassword', 'loginPassword');
wirePassEye('toggleAdmNewPassword', 'newPasswordInput');
wirePassEye('toggleRoleTempPassword', 'roleTempPassword');
wirePassEye('toggleMgrPassword', 'mgrPassword');
const syncAdmLoginWarn = () => {
  const w = $('admLoginLatinWarn');
  if (w) w.hidden = !(hasCyrillic($('loginEmail')?.value) || hasCyrillic($('loginPassword')?.value));
};
const syncAdmRoleWarn = () => {
  const w = $('admRoleLatinWarn');
  if (w) w.hidden = !(hasCyrillic($('roleUserId')?.value) || hasCyrillic($('roleTempPassword')?.value));
};
const syncAdmMgrWarn = () => {
  const w = $('admMgrLatinWarn');
  if (w) w.hidden = !(hasCyrillic($('mgrLogin')?.value) || hasCyrillic($('mgrPassword')?.value));
};
$('loginEmail')?.addEventListener('input', syncAdmLoginWarn);
$('loginPassword')?.addEventListener('input', syncAdmLoginWarn);
$('roleUserId')?.addEventListener('input', syncAdmRoleWarn);
$('roleTempPassword')?.addEventListener('input', syncAdmRoleWarn);
$('mgrLogin')?.addEventListener('input', syncAdmMgrWarn);
$('mgrPassword')?.addEventListener('input', () => {
  mgrPasswordTouched = true;
  syncAdmMgrWarn();
});

docsPanel = setupAdminDocumentsPanel({
  client,
  getLang: () => lang,
  setStatus,
});
applyTranslations();
showTab('orgs');

$('roleModalIssuedCopy')?.addEventListener('click',async()=>{try{await navigator.clipboard.writeText($('roleModalIssuedText').textContent);}catch{setRoleFormStatus(lang==='ru'?'Выделите и скопируйте данные.':'Маълумотро интихоб карда нусха бардоред.');}});
