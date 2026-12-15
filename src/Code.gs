/**
 * 發票申請系統（公版）v2.5
 * 原始碼與安裝說明：https://github.com/ccchen0263-tech/invoice-request-gas
 * © 2026 Jessica 設計製作・版權所有｜官方 LINE：@527dgeop（https://line.me/R/ti/p/@527dgeop）
 * 依 LICENSE 條款，使用、修改或再散布時，須保留系統畫面上的著作權與作者標示。
 * 後端：Google 試算表　前端：Apps Script 網頁
 *
 * 第一次使用：在編輯器上方選「setup」→ 按「執行」→ 授權
 *             執行完在「執行記錄」會看到管理者帳號與臨時密碼。
 * 忘記管理者密碼：執行 resetAdminPassword，看執行記錄的新密碼。
 */

const CONFIG = {
  // 建議從試算表「擴充功能 → Apps Script」建立專案（綁定式），這裡留空即可，程式會自動使用所在的試算表。
  // 只有在「獨立的 Apps Script 專案」才需要填：試算表網址 /d/ 和 /edit 中間那一段。
  SPREADSHEET_ID: '',
  TZ: 'Asia/Taipei',
  TOKEN_SEC: 6 * 60 * 60,   // 登入有效 6 小時
  DEVICE_DAYS: 30,          // 記住這台裝置：30 天內自動登入（每次使用會再延長）
  MAX_FAIL: 5,              // 密碼錯 5 次
  LOCK_SEC: 10 * 60,        // 鎖 10 分鐘
  ID_PREFIX: 'INV-',
  MAX_FILE_MB: 5,          // 發票圖檔單檔上限
  FILE_FOLDER: '發票申請_發票圖檔',
  LIST_LIMIT: 300,
};

const SH = { REQ: '申請單', CH: '通路清單', USER: '帳號', SET: '設定', LOG: '操作紀錄', SIGN: '帳號申請', ROLE: '角色權限' };

const HEADERS = {
  '申請單': ['申請編號', '申請時間', '申請人帳號', '申請人姓名', '通路', '匯款人類型', '統一編號', '發票抬頭',
    '匯款時間', '匯款帳號後五碼', '匯款金額', '發票寄送方式', '手機條碼載具', 'Email', '活動名稱', '活動日期',
    '現場備註', '狀態', '對帳人', '對帳時間', '發票號碼', '發票開立日期', '會計備註', '最後更新時間', '最後更新人',
    '案件編號', '物件總金額', '本次開發票', '發票金額', '發票圖檔', '申請附件', '接手人帳號', '接手人姓名', '接手紀錄',
    '退費狀態', '退費類型', '退費金額', '退費原因', '退費申請人', '退費申請時間', '折讓金額', '折讓單號',
    '刪除前狀態', '刪除人', '刪除時間', '刪除原因',
    '退款日期', '退款基準金額', '手續費', '匯費', '實退金額', '退款備註', '退款經手人'],
  '通路清單': ['通路名稱', '啟用'],
  '帳號': ['帳號', '姓名', '通路', '角色', '鹽', '密碼雜湊', '啟用', '建立時間', '最後登入', '來源', '核准人'],
  '帳號申請': ['申請編號', '申請時間', '帳號', '姓名', '手機', 'Email', '希望通路', '申請說明', '鹽', '密碼雜湊',
    '狀態', '審核人', '審核時間', '核准角色', '核准通路', '審核意見', '申請類型', '對應帳號'],
  '角色權限': ['角色', '說明', '資料範圍', '新增申請', '對帳', '開立發票', '退回留言', '作廢折讓', '退款', '刪除還原',
    '指定接手人', '看報表', '帳號審核', '匯出Excel', '系統管理', '內建', '啟用'],
  '設定': ['項目', '值', '說明'],
  '操作紀錄': ['時間', '帳號', '姓名', '動作', '內容'],
};

/**
 * 職務角色權限（存在「角色權限」工作表，管理者可在網頁新增、修改）
 * 資料範圍：自己＝自己申請或接手的；同通路＝同一個通路的；全部＝所有通路
 */
const PERMS = [
  { key: 'submit', col: '新增申請', label: '新增申請、追加匯款' },
  { key: 'check', col: '對帳', label: '確認入帳（對帳）' },
  { key: 'issue', col: '開立發票', label: '開立發票、修改發票、上傳發票圖檔' },
  { key: 'comment', col: '退回留言', label: '退回申請、留言給申請人' },
  { key: 'voidAllow', col: '作廢折讓', label: '發票作廢、折讓、駁回退費申請' },
  { key: 'refund', col: '退款', label: '登記退款（客人取消）' },
  { key: 'del', col: '刪除還原', label: '刪除與還原申請' },
  { key: 'assign', col: '指定接手人', label: '指定接手人' },
  { key: 'report', col: '看報表', label: '看報表' },
  { key: 'signup', col: '帳號審核', label: '審核忘記密碼申請（新帳號只有系統管理者能核准）' },
  { key: 'export', col: '匯出Excel', label: '匯出 Excel（含客戶個資，請謹慎開放）' },
  { key: 'admin', col: '系統管理', label: '系統管理（帳號、角色、通路、設定、紀錄）' },
];
const SCOPES = ['自己', '同通路', '全部'];
const ADMIN_ROLE = '管理者';
const DEFAULT_ROLES = [
  // 角色, 說明, 範圍, 新增, 對帳, 開立, 退回留言, 作廢折讓, 退款, 刪除, 接手, 報表, 帳號審核, 匯出, 系統管理
  ['現場人員', '送出申請，只看自己的', '自己', 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  ['通路主管', '看同通路全部申請，可指定接手人、看報表', '同通路', 1, 0, 0, 0, 0, 0, 0, 1, 1, 0, 0, 0],
  ['會計', '處理所有申請', '全部', 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0],
  [ADMIN_ROLE, '全部權限（內建，不能修改）', '全部', 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
];
/** 通用單位：不固定在某個通路，到處支援的人員；送申請時可以自己選通路 */
const GENERAL = '通用';
const ST = { PENDING: '待審核', CHECKED: '已對帳', ISSUED: '已開立', RETURNED: '退回', VOID: '作廢', DELETED: '已刪除', REFUNDED: '已退款' };

/* ========== 網頁入口 ========== */
function doGet() {
  let company = '';
  try { company = settings_()['公司名稱'] || ''; } catch (e) {}
  return HtmlService.createHtmlOutputFromFile('index')
    .setTitle((company ? company + ' ' : '') + '發票申請系統')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

/* ========== 第一次建置 ========== */
function setup() {
  // 授權時若有權限沒勾到（例如雲端硬碟），這行會重新跳出授權視窗
  ScriptApp.requireAllScopes(ScriptApp.AuthMode.FULL);
  const ss = ss_();
  try { ss.setSpreadsheetTimeZone(CONFIG.TZ); } catch (e) {}

  // 空白的「工作表1」直接改名為「申請單」
  if (!ss.getSheetByName(SH.REQ)) {
    const sheets = ss.getSheets();
    if (sheets.length === 1 && sheets[0].getLastRow() === 0) sheets[0].setName(SH.REQ);
  }

  Object.keys(HEADERS).forEach(name => {
    const s = ss.getSheetByName(name) || ss.insertSheet(name);
    const h = HEADERS[name];
    if (s.getMaxColumns() < h.length) s.insertColumnsAfter(s.getMaxColumns(), h.length - s.getMaxColumns());
    if (s.getLastRow() === 0) {
      s.getRange(1, 1, 1, h.length).setValues([h]);
    } else {
      const cur = s.getRange(1, 1, 1, h.length).getValues()[0].map(String);
      h.forEach((t, i) => {
        if (cur[i] && cur[i] !== t) throw new Error('工作表「' + name + '」第 ' + (i + 1) + ' 欄標題應為「' + t + '」，目前是「' + cur[i] + '」。請勿調整欄位順序。');
        if (!cur[i]) s.getRange(1, i + 1).setValue(t);
      });
    }
    s.getRange(1, 1, 1, h.length).setFontWeight('bold').setBackground('#eef2f7');
    s.setFrozenRows(1);
  });

  // 欄位格式：會有開頭 0 的欄位設成純文字；日期欄設日期格式
  fmtCols_(SH.REQ, ['申請人帳號', '統一編號', '匯款帳號後五碼', '手機條碼載具', '發票號碼', '案件編號', '接手人帳號'], '@');
  fmtCols_(SH.REQ, ['申請時間', '匯款時間', '對帳時間', '最後更新時間'], 'yyyy-mm-dd hh:mm');
  fmtCols_(SH.REQ, ['活動日期', '發票開立日期'], 'yyyy-mm-dd');
  fmtCols_(SH.REQ, ['匯款金額', '物件總金額', '發票金額', '退費金額', '折讓金額', '退款基準金額', '手續費', '匯費', '實退金額'], '#,##0');
  fmtCols_(SH.REQ, ['退款日期'], 'yyyy-mm-dd');
  fmtCols_(SH.REQ, ['退費申請時間', '刪除時間'], 'yyyy-mm-dd hh:mm');
  fmtCols_(SH.USER, ['帳號'], '@');
  fmtCols_(SH.SIGN, ['帳號', '手機'], '@');
  fmtCols_(SH.SIGN, ['申請時間', '審核時間'], 'yyyy-mm-dd hh:mm');
  fmtCols_(SH.LOG, ['時間'], 'yyyy-mm-dd hh:mm:ss');

  // 預設資料（只在空白時寫入）
  if (readAll_(SH.SET).length === 0) {
    sh_(SH.SET).getRange(2, 1, 2, 3).setValues([
      ['公司名稱', '（請填公司名稱）', '顯示在網頁標題'],
      ['會計通知Email', '', '有新申請時寄信通知，多個用逗號分隔；空白＝不通知'],
    ]);
  }
  if (readAll_(SH.SET).map(r => String(r[0])).indexOf('發票圖檔資料夾') < 0) {
    sh_(SH.SET).appendRow(['發票圖檔資料夾', '', '貼上雲端硬碟資料夾網址；空白＝自動在試算表旁邊建立資料夾']);
  }
  if (readAll_(SH.SET).map(r => String(r[0])).indexOf(DEMO_TRIAL.SETTING) < 0) {
    sh_(SH.SET).appendRow([DEMO_TRIAL.SETTING, '否', '作者的公版展示環境專用。自己部署使用請保持「否」，不要改']);
  }
  if (readAll_(SH.ROLE).length === 0) {
    sh_(SH.ROLE).getRange(2, 1, DEFAULT_ROLES.length, HEADERS[SH.ROLE].length).setValues(DEFAULT_ROLES.map(r =>
      [r[0], r[1], r[2]].concat(r.slice(3).map(v => v ? '是' : '否')).concat(['是', '是'])));
  }
  if (readAll_(SH.CH).length === 0) {
    sh_(SH.CH).getRange(2, 1, 3, 2).setValues([['門市', '是'], ['官網', '是'], ['展場', '是']]);
  }

  let msg = '建置完成。';
  if (readAll_(SH.USER).length === 0) {
    const pw = randPw_();
    const salt = Utilities.getUuid();
    sh_(SH.USER).getRange(2, 1, 1, HEADERS[SH.USER].length)
      .setValues([['admin', '系統管理者', '', '管理者', salt, hash_(salt, pw), '是', new Date(), '', '建置', '']]);
    msg += '\n管理者帳號：admin\n臨時密碼：' + pw + '\n請登入後立刻按「修改密碼」，並且不要把密碼寫在任何文件裡。';
  }

  try { msg += '\n發票圖檔資料夾：' + folder_().getName(); } catch (e) { msg += '\n（發票圖檔資料夾無法使用：' + e.message + '）'; }

  const s1 = ss.getSheetByName(SH.REQ);
  ss.setActiveSheet(s1);
  [SH.USER, SH.LOG, SH.SIGN, SH.ROLE].forEach(n => { try { ss.getSheetByName(n).hideSheet(); } catch (e) {} });

  Logger.log(msg);
  return msg;
}

/** 忘記管理者密碼時，在編輯器執行這個函式 */
function resetAdminPassword() {
  const users = users_();
  const admin = users.find(u => String(u['帳號']).toLowerCase() === 'admin') || users.find(u => u['角色'] === '管理者' && !isTrialAccount_(u));
  if (!admin) throw new Error('找不到管理者帳號，請先執行 setup');
  const pw = randPw_();
  const salt = Utilities.getUuid();
  const s = sh_(SH.USER);
  s.getRange(admin._row, col_(SH.USER, '鹽') + 1, 1, 2).setValues([[salt, hash_(salt, pw)]]);
  s.getRange(admin._row, col_(SH.USER, '啟用') + 1).setValue('是');
  CacheService.getScriptCache().remove('lock_' + String(admin['帳號']).toLowerCase());
  log_(null, '重設管理者密碼', String(admin['帳號']));
  Logger.log('帳號：' + admin['帳號'] + '\n新臨時密碼：' + pw);
}

/**
 * 交付前清空測試資料後，在編輯器執行這個函式，讓編號從 INV-000001 重新開始。
 * 安全機制：「申請單」還有任何資料時不會執行。
 */
function resetInvoiceNumber() {
  const n = reqs_().length;
  if (n) throw new Error('「申請單」還有 ' + n + ' 筆資料，請先清空再執行（正式上線後請勿執行）');
  PropertiesService.getScriptProperties().deleteProperty('INV_SEQ');
  log_(null, '編號歸零', '申請單已清空，下一筆從 ' + CONFIG.ID_PREFIX + '000001 開始');
  Logger.log('完成：下一筆申請編號從 ' + CONFIG.ID_PREFIX + '000001 開始');
}

/* ========== 公版試用帳號（只有作者的公版展示環境會用到） ========== */
/**
 * 自己部署使用的人：這一段平常完全不會作用，不用理它，也不用改。
 *
 * 試用帳號只會由另一個檔案 demo/DemoTrial.gs 裡的 setupDemoTrialUser 建立，
 * 那個檔案「不在」安裝步驟要貼的三個檔案裡，所以照 README 安裝的系統裡沒有那個函式，
 * 不會多出任何大家都知道密碼的帳號。
 *
 * 示範模式要同時符合兩件事才算開啟：
 *   1.「設定」工作表的「示範模式」是「是」（setup 預設寫「否」）
 *   2. 指令碼屬性裡有展示專用函式留下的記號（只改試算表的格子不會開啟；複製試算表也不會帶過去）
 */
const DEMO_TRIAL = { USER: 'test', SETTING: '示範模式', SOURCE: '公版試用帳號', PROP: 'DEMO_TRIAL_PUBLIC_PW' };

/** 展示專用函式留下的記號（內容是要公開顯示在登入頁的試用密碼）；沒有就是空字串 */
function demoTrialPw_() {
  try { return String(PropertiesService.getScriptProperties().getProperty(DEMO_TRIAL.PROP) || ''); } catch (e) { return ''; }
}

function demoMode_() {
  try { return !!demoTrialPw_() && settings_()[DEMO_TRIAL.SETTING] === '是'; } catch (e) { return false; }
}

/** 這一列是不是展示專用函式建立的試用帳號（只看資料，不管示範模式有沒有開） */
function isTrialAccount_(u) {
  return !!u && String(u['帳號']).trim().toLowerCase() === DEMO_TRIAL.USER && String(u['來源']) === DEMO_TRIAL.SOURCE;
}

/** 示範模式下受保護的試用帳號。非示範模式一律 false：剛好叫 test 的一般帳號不受任何限制 */
function isTrialUser_(u) { return isTrialAccount_(u) && demoMode_(); }

/** 登入頁要不要顯示試用帳密：示範模式開啟，而且試用帳號真的存在、啟用、是管理者、密碼也對得上，才回傳 */
function trialForLogin_() {
  try {
    if (!demoMode_()) return null;
    const u = findUser_(DEMO_TRIAL.USER);
    if (!isTrialAccount_(u) || u['啟用'] !== '是' || !perms_(u).isAdmin) return null;
    const pw = demoTrialPw_();
    if (hash_(String(u['鹽']), pw) !== String(u['密碼雜湊'])) return null;
    return { username: String(u['帳號']), password: pw };
  } catch (e) { return null; }
}

/** 登入頁用（不需登入）：一般部署一律回傳 null */
function apiTrialInfo() { return trialForLogin_(); }

/* ========== 登入 ========== */
function apiLogin(username, password, remember) {
  username = String(username || '').trim();
  if (!username || !password) throw new Error('請輸入帳號和密碼');
  const key = username.toLowerCase();
  const cache = CacheService.getScriptCache();
  const u = findUser_(username);
  // 公版試用帳號：只有示範模式開著才能登入；密碼是公開的，所以不計錯誤次數、不鎖定（避免被人故意鎖住）
  const trialAcc = !!u && isTrialAccount_(u);
  const trialOn = trialAcc && demoMode_();
  if (!trialOn && cache.get('lock_' + key)) throw new Error('密碼錯誤次數過多，請 10 分鐘後再試');

  if (!u || u['啟用'] !== '是' || (trialAcc && !trialOn) || hash_(String(u['鹽']), String(password)) !== String(u['密碼雜湊'])) {
    if (trialOn) throw new Error('帳號或密碼錯誤');
    const n = Number(cache.get('fail_' + key) || 0) + 1;
    if (n >= CONFIG.MAX_FAIL) {
      cache.put('lock_' + key, '1', CONFIG.LOCK_SEC);
      cache.remove('fail_' + key);
      log_({ '帳號': username, '姓名': '' }, '登入鎖定', '密碼連續錯誤 ' + n + ' 次');
      throw new Error('密碼錯誤次數過多，帳號鎖定 10 分鐘');
    }
    cache.put('fail_' + key, String(n), CONFIG.LOCK_SEC);
    throw new Error('帳號或密碼錯誤（再錯 ' + (CONFIG.MAX_FAIL - n) + ' 次會鎖定 10 分鐘）');
  }
  cache.remove('fail_' + key);
  const token = newSession_(u);
  sh_(SH.USER).getRange(u._row, col_(SH.USER, '最後登入') + 1).setValue(new Date());
  log_(u, '登入', remember ? '記住這台裝置' : '');
  cleanDevices_();
  return { token: token, boot: boot_(u), deviceToken: remember ? issueDevice_(u) : '' };
}

/** 記住裝置：用存在瀏覽器的裝置憑證換一個新的登入 */
function apiResume(deviceToken) {
  if (!deviceToken) throw new Error('DEVICE_INVALID');
  const props = PropertiesService.getScriptProperties();
  const k = devKey_(deviceToken);
  const raw = props.getProperty(k);
  if (!raw) throw new Error('DEVICE_INVALID');
  const d = JSON.parse(raw);
  const u = findUser_(d.u);
  // 帳號停用、密碼被修改或重設、超過期限 → 失效，需要重新輸入密碼
  if (!u || u['啟用'] !== '是' || String(u['密碼雜湊']).slice(0, 16) !== d.p || d.exp < Date.now() || (isTrialAccount_(u) && !demoMode_())) {
    props.deleteProperty(k);
    throw new Error('DEVICE_INVALID');
  }
  d.exp = Date.now() + CONFIG.DEVICE_DAYS * 86400000;
  props.setProperty(k, JSON.stringify(d));
  return { token: newSession_(u), boot: boot_(u) };
}

function newSession_(u) {
  const token = Utilities.getUuid() + Utilities.getUuid();
  CacheService.getScriptCache().put('tok_' + token, JSON.stringify({ username: u['帳號'] }), CONFIG.TOKEN_SEC);
  return token;
}

function devKey_(t) { return 'dev_' + hash_('device', String(t)).slice(0, 40); }

function issueDevice_(u) {
  const t = Utilities.getUuid() + Utilities.getUuid();
  PropertiesService.getScriptProperties().setProperty(devKey_(t),
    JSON.stringify({ u: String(u['帳號']), p: String(u['密碼雜湊']).slice(0, 16), exp: Date.now() + CONFIG.DEVICE_DAYS * 86400000 }));
  return t;
}

/** 清掉過期的裝置記錄 */
function cleanDevices_() {
  try {
    const props = PropertiesService.getScriptProperties();
    const all = props.getProperties();
    Object.keys(all).forEach(k => {
      if (k.indexOf('dev_') !== 0) return;
      try { if (JSON.parse(all[k]).exp < Date.now()) props.deleteProperty(k); } catch (e) { props.deleteProperty(k); }
    });
  } catch (e) {}
}

function apiBoot(token) { return boot_(auth_(token)); }

function apiLogout(token, deviceToken) {
  if (token) CacheService.getScriptCache().remove('tok_' + token);
  if (deviceToken) PropertiesService.getScriptProperties().deleteProperty(devKey_(deviceToken));
  return true;
}

function apiChangePassword(token, oldPw, newPw) {
  const u = auth_(token);
  if (isTrialUser_(u)) throw new Error('這是公版試用帳號，密碼是固定的，不能修改');
  if (hash_(String(u['鹽']), String(oldPw || '')) !== String(u['密碼雜湊'])) throw new Error('目前密碼不正確');
  checkPw_(newPw);
  setPw_(u._row, newPw);
  log_(u, '修改密碼', '');
  return true;
}

/* ========== 申請單 ========== */
function apiSubmit(token, d, confirmDup) {
  const u = auth_(token);
  need_(perms_(u).can.submit);
  const o = validateReq_(d, u);
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  let rec;
  try {
    const all = reqs_();
    let caseId = '';
    if (d.caseId) {
      const base = visibleRows_(all, u).find(r => caseOf_(r) === String(d.caseId) && r['狀態'] !== ST.DELETED);
      if (!base) throw new Error('找不到要追加匯款的案件 ' + d.caseId + '，或您沒有權限');
      caseId = caseOf_(base);
    }
    // 通用單位的人員：新案件自己選通路；追加匯款沿用原案件的通路
    const base0 = caseId ? all.find(r => caseOf_(r) === caseId) : null;
    const channel = base0 && isGeneral_(u) ? String(base0['通路']) : chanFor_(u, d.channel);
    const warns = [];
    const dups = dupOf_(all, o, null);
    if (dups.length) warns.push('已有相同「後五碼＋金額＋匯款日期」的申請：\n' + dups.join('\n'));
    if (caseId) { const over = overTotal_(all, caseId, o, null); if (over) warns.push(over); }
    if (warns.length && !confirmDup) return { needConfirm: true, msgs: warns };

    // 編號規則：案件編號 INV-000012；同案件第 1 筆匯款 INV-000012-1、第 2 筆 INV-000012-2…
    const props = PropertiesService.getScriptProperties();
    let seq = null, id;
    if (caseId) {
      let n = all.filter(r => caseOf_(r) === caseId).length + 1;
      while (all.some(r => r['申請編號'] === caseId + '-' + n)) n++;
      id = caseId + '-' + n;
    } else {
      let maxInSheet = 0;
      all.forEach(r => {
        const m = caseOf_(r).match(/(\d+)/);
        if (m) maxInSheet = Math.max(maxInSheet, Number(m[1]));
      });
      seq = Math.max(Number(props.getProperty('INV_SEQ') || 0), maxInSheet) + 1;
      caseId = CONFIG.ID_PREFIX + ('000000' + seq).slice(-6);
      id = caseId + '-1';
    }
    const isAppend = !!d.caseId;
    const now = new Date();
    rec = {
      '申請編號': id, '申請時間': now, '申請人帳號': u['帳號'], '申請人姓名': u['姓名'], '通路': channel,
      '狀態': ST.PENDING, '最後更新時間': now, '最後更新人': u['姓名'], '案件編號': caseId,
    };
    applyReq_(rec, o);
    const s = sh_(SH.REQ);
    s.getRange(s.getLastRow() + 1, 1, 1, HEADERS[SH.REQ].length).setValues([toRow_(SH.REQ, rec)]);
    SpreadsheetApp.flush();
    if (seq !== null) props.setProperty('INV_SEQ', String(seq));
    log_(u, isAppend ? '追加匯款' : '新增申請', id + '｜案件 ' + caseId + '｜' + o.amount + '/' + o.total + '｜' + o.activity);
  } finally {
    lock.releaseLock();
  }
  notify_(rec, false);
  return { ok: true, id: rec['申請編號'], caseId: rec['案件編號'] };
}

/** 被退回的申請，修改後重新送出 */
function apiResubmit(token, id, d, confirmDup) {
  const u = auth_(token);
  const o = validateReq_(d, u);
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  let r;
  try {
    const all = reqs_();
    r = all.find(x => x['申請編號'] === id);
    if (!r) throw new Error('找不到申請單 ' + id);
    need_(canTouchApply_(u, r));
    if (r['狀態'] !== ST.RETURNED) throw new Error('只有「退回」的申請單可以修改重送（目前狀態：' + r['狀態'] + '）');
    const warns = [];
    const dups = dupOf_(all, o, id);
    if (dups.length) warns.push('已有相同「後五碼＋金額＋匯款日期」的申請：\n' + dups.join('\n'));
    const over = overTotal_(all, caseOf_(r), o, id);
    if (over) warns.push(over);
    if (warns.length && !confirmDup) return { needConfirm: true, msgs: warns };
    applyReq_(r, o);
    if (isGeneral_(u) && String(r['申請人帳號']).toLowerCase() === String(u['帳號']).toLowerCase() && d.channel !== undefined) r['通路'] = chanFor_(u, d.channel);
    if (!r['案件編號']) r['案件編號'] = id;
    r['狀態'] = ST.PENDING;
    r['會計備註'] = appendNote_(r['會計備註'], '現場已修改重送');
    r['最後更新時間'] = new Date();
    r['最後更新人'] = u['姓名'];
    writeRow_(SH.REQ, r);
    log_(u, '修改重送', id);
  } finally {
    lock.releaseLock();
  }
  notify_(r, true);
  return { ok: true, id: id };
}

function apiList(token, f) {
  const u = auth_(token);
  const p = perms_(u);
  f = f || {};
  // 已刪除的申請：一般列表與彙總都不顯示；會計／管理者可用「已刪除」篩選查看
  const allRows = visibleRows_(reqs_(), u).map(reqOut_);
  const all = allRows.filter(x => x.status !== ST.DELETED);
  const deletedRows = allRows.filter(x => x.status === ST.DELETED);

  // 依案件（物件）彙總：用看得到的全部資料計算，不受篩選影響
  const caseMap = {};
  all.forEach(x => {
    let c = caseMap[x.caseId];
    if (!c) c = caseMap[x.caseId] = { caseId: x.caseId, name: '', channel: x.channel, total: 0, applied: 0, confirmed: 0, pending: 0, invoiced: 0, notInvoiced: 0, allowance: 0, refunded: 0, fees: 0, count: 0, applicants: [], lastRemit: '', _latest: '' };
    c.count++;
    if (x.createdAt >= c._latest) {
      c._latest = x.createdAt; c.total = x.total; c.name = x.activity;
      c.prefill = { type: x.type, taxId: x.taxId, title: x.title, delivery: x.delivery, carrier: x.carrier, email: x.email,
        activity: x.activity, activityDate: x.activityDate, total: x.total };
    }
    if (x.refundDate) { c.refunded += x.refundNet; c.fees += x.refundFee + x.refundWire; }
    if (x.status !== ST.RETURNED && x.status !== ST.VOID && x.status !== ST.REFUNDED) {
      c.applied += x.amount;
      if (x.status === ST.PENDING) c.pending += x.amount; else c.confirmed += x.amount;
      if (x.status === ST.CHECKED) c.notInvoiced += x.amount;
      if (x.status === ST.ISSUED) { c.invoiced += x.invoiceAmount === '' ? x.amount : x.invoiceAmount; c.allowance += x.allowance; }
    }
    if (c.applicants.indexOf(x.applicantName) < 0) c.applicants.push(x.applicantName);
    if (x.remitTime > c.lastRemit) c.lastRemit = x.remitTime;
  });
  Object.keys(caseMap).forEach(k => { const c = caseMap[k]; c.remain = c.total - c.applied; delete c._latest; });

  const applicants = [];
  all.forEach(x => { if (!applicants.some(a => a.username === x.applicant)) applicants.push({ username: x.applicant, name: x.applicantName }); });

  let list = f.status === ST.DELETED ? deletedRows : all;
  if (f.channel && p.viewAll) list = list.filter(x => x.channel === f.channel);
  if (f.applicant) list = list.filter(x => x.applicant.toLowerCase() === String(f.applicant).toLowerCase());
  if (f.item) {
    const it = String(f.item).toLowerCase().trim();
    list = list.filter(x => x.activity.toLowerCase().indexOf(it) >= 0 || x.caseId.toLowerCase() === it);
  }
  if (f.caseId) list = list.filter(x => x.caseId === f.caseId);
  const dateOf = x => (f.dateField === 'created' ? x.createdAt : x.remitTime).slice(0, 10);
  if (f.from) list = list.filter(x => dateOf(x) >= f.from);
  if (f.to) list = list.filter(x => dateOf(x) <= f.to);
  if (f.keyword) {
    const k = String(f.keyword).toLowerCase().trim();
    list = list.filter(x => [x.id, x.caseId, x.title, x.taxId, x.last5, x.applicantName, x.activity, x.invoiceNo, x.email, x.carrier, x.amount]
      .join(' ').toLowerCase().indexOf(k) >= 0);
  }
  const counts = { '全部': list.length };
  Object.keys(ST).forEach(k => { counts[ST[k]] = 0; });
  list.forEach(x => { counts[x.status] = (counts[x.status] || 0) + 1; });
  counts['退費待處理'] = list.filter(x => x.refundStatus === '待處理').length;
  counts[ST.DELETED] = deletedRows.length;
  if (f.status === '退費待處理') list = list.filter(x => x.refundStatus === '待處理');
  else if (f.status) list = list.filter(x => x.status === f.status);
  list.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
  const sum = list.reduce((t, x) => t + (x.status === ST.RETURNED || x.status === ST.VOID || x.status === ST.REFUNDED ? 0 : x.amount), 0);

  const seen = {};
  const cases = [];
  list.forEach(x => { if (!seen[x.caseId]) { seen[x.caseId] = 1; cases.push(caseMap[x.caseId]); } });
  cases.sort((a, b) => b.lastRemit.localeCompare(a.lastRemit));

  return {
    list: f.exportAll && p.can.export ? list : list.slice(0, CONFIG.LIST_LIMIT), total: list.length, sum: sum, counts: counts, limit: CONFIG.LIST_LIMIT,
    cases: cases, applicants: applicants,
  };
}

/**
 * 儀表板：會計、管理者看全部；通路主管只看自己通路。期間依「匯款日期」。
 * f: { from: 'yyyy-MM-dd', to: 'yyyy-MM-dd', channel }
 */
function apiDashboard(token, f) {
  const u = auth_(token);
  const p = perms_(u);
  need_(p.can.report);
  f = f || {};
  let rows = visibleRows_(reqs_(), u).map(reqOut_).filter(x => x.status !== ST.DELETED);
  if (f.channel && p.viewAll) rows = rows.filter(x => x.channel === f.channel);
  const day = x => x.remitTime.slice(0, 10);
  const inP = rows.filter(x => (!f.from || day(x) >= f.from) && (!f.to || day(x) <= f.to));
  const live = x => x.status !== ST.RETURNED && x.status !== ST.VOID && x.status !== ST.REFUNDED;
  const invAmt = x => x.status === ST.ISSUED ? (x.invoiceAmount === '' ? x.amount : x.invoiceAmount) : 0;
  const sum = (arr, fn) => arr.reduce((t, x) => t + fn(x), 0);

  const kpi = {
    count: inP.length,
    applied: sum(inP.filter(live), x => x.amount),
    confirmed: sum(inP.filter(x => x.status === ST.CHECKED || x.status === ST.ISSUED), x => x.amount),
    invoiced: sum(inP, invAmt),
    pendingCount: inP.filter(x => x.status === ST.PENDING).length,
    pendingAmount: sum(inP.filter(x => x.status === ST.PENDING), x => x.amount),
    notInvoiced: sum(inP.filter(x => x.status === ST.CHECKED), x => x.amount),
    returnedCount: inP.filter(x => x.status === ST.RETURNED).length,
    refundPending: inP.filter(x => x.refundStatus === '待處理').length,
    allowance: sum(inP.filter(x => x.status === ST.ISSUED), x => x.allowance),
    refunded: sum(inP, x => x.refundNet),
    fees: sum(inP, x => x.refundFee + x.refundWire),
  };

  // 各通路、各申請人
  const group = (keyFn) => {
    const m = {};
    inP.forEach(x => {
      const k = keyFn(x);
      const g = m[k] || (m[k] = { name: k, count: 0, amount: 0, invoiced: 0, pending: 0 });
      g.count++;
      if (live(x)) g.amount += x.amount;
      g.invoiced += invAmt(x);
      if (x.status === ST.PENDING) g.pending++;
    });
    return Object.keys(m).map(k => m[k]).sort((a, b) => b.amount - a.amount);
  };
  const byChannel = group(x => x.channel || '（未指定）');
  const byApplicant = group(x => x.handlerName ? x.handlerName + '（接手）' : x.applicantName).slice(0, 15);

  // 狀態分布
  const status = {};
  inP.forEach(x => { status[x.status] = (status[x.status] || 0) + 1; });

  // 近 12 個月趨勢（不受期間篩選）
  const months = [];
  const now = new Date();
  for (let i = 11; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    months.push(Utilities.formatDate(d, CONFIG.TZ, 'yyyy-MM'));
  }
  const trend = months.map(ym => {
    const m = rows.filter(x => x.remitTime.slice(0, 7) === ym);
    return { ym: ym, amount: sum(m.filter(live), x => x.amount), invoiced: sum(m, invAmt), count: m.length };
  });

  // 尚未收齊的物件（不受期間篩選）
  const cases = {};
  rows.forEach(x => {
    const c = cases[x.caseId] || (cases[x.caseId] = { caseId: x.caseId, name: x.activity, channel: x.channel, total: 0, applied: 0, refunded: 0, lastRemit: '', owner: x.handlerName || x.applicantName, _t: '' });
    if (x.createdAt >= c._t) { c._t = x.createdAt; c.total = x.total; c.name = x.activity; c.owner = x.handlerName || x.applicantName; }
    if (live(x)) c.applied += x.amount;
    c.refunded += x.refundNet;
    if (x.remitTime > c.lastRemit) c.lastRemit = x.remitTime;
  });
  const openCases = Object.keys(cases).map(k => cases[k])
    .filter(c => c.total - c.applied > 0 && !(c.applied === 0 && c.refunded > 0))
    .map(c => ({ caseId: c.caseId, name: c.name, channel: c.channel, owner: c.owner, total: c.total, applied: c.applied, remain: c.total - c.applied, lastRemit: c.lastRemit }))
    .sort((a, b) => b.remain - a.remain);

  // 超過 3 天還沒處理的申請
  const old = Utilities.formatDate(new Date(Date.now() - 3 * 86400000), CONFIG.TZ, 'yyyy-MM-dd HH:mm');
  const stale = rows.filter(x => x.status === ST.PENDING && x.createdAt < old)
    .map(x => ({ id: x.id, name: x.activity, applicant: x.handlerName || x.applicantName, createdAt: x.createdAt, amount: x.amount }))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  return {
    kpi: kpi, byChannel: byChannel, byApplicant: byApplicant, status: status, trend: trend,
    openCases: openCases.slice(0, 30), openTotal: openCases.reduce((t, c) => t + c.remain, 0), openCount: openCases.length,
    stale: stale.slice(0, 30), staleCount: stale.length,
    scope: p.viewAll ? (f.channel || '全部通路') : u['通路'],
  };
}

/* ========== 通用單位 ========== */
function isGeneral_(u) { return String(u['通路']) === GENERAL; }
/** 申請單要記在哪個通路：一般人員＝自己的通路；通用人員＝自己選（不選就記「通用」） */
function chanFor_(u, ch) {
  if (!isGeneral_(u)) return String(u['通路']);
  ch = String(ch || '').trim();
  if (!ch || ch === GENERAL) return GENERAL;
  if (channels_().filter(c => c.enabled).map(c => c.name).indexOf(ch) < 0) throw new Error('通路「' + ch + '」不存在或已停用');
  return ch;
}

/* ========== 帳號申請（新同仁自己填，會計／管理者審核） ========== */
/** 登入頁用：公司名稱和可選的通路（不需登入） */
function apiPublicInfo() {
  return { company: settings_()['公司名稱'] || '', channels: channels_().filter(c => c.enabled).map(c => c.name), general: GENERAL };
}

function pendingSignup_(username) {
  const k = String(username).toLowerCase();
  return rowsToObjs_(SH.SIGN, readAll_(SH.SIGN)).find(x => x['狀態'] === '待審核' && x['申請類型'] !== '重設密碼' && String(x['帳號']).toLowerCase() === k) || null;
}

/** 新同仁送出帳號申請（不需登入） */
function apiSignup(d) {
  d = d || {};
  const cache = CacheService.getScriptCache();
  const n = Number(cache.get('signup_count') || 0);
  if (n >= 30) throw new Error('目前申請的人太多，請 1 小時後再試，或直接聯絡管理者');
  const username = String(d.username || '').trim();
  if (!/^[A-Za-z0-9._-]{3,30}$/.test(username)) throw new Error('帳號限 3～30 個英文、數字或 . _ -');
  const name = String(d.name || '').trim().slice(0, 30);
  if (!name) throw new Error('請填姓名');
  const phone = String(d.phone || '').replace(/[\s-]/g, '');
  if (!/^09\d{8}$/.test(phone)) throw new Error('手機請填 09 開頭的 10 碼數字');
  const email = String(d.email || '').trim();
  if (email && !isEmail_(email)) throw new Error('Email 格式錯誤');
  let ch = String(d.channel || '').trim();
  if (ch && ch !== GENERAL && channels_().filter(c => c.enabled).map(c => c.name).indexOf(ch) < 0) throw new Error('請重新選擇所屬通路');
  if (!ch) ch = GENERAL;
  checkPw_(d.password);
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  let id;
  try {
    if (findUser_(username)) throw new Error('這個帳號已經有人使用，請換一個');
    if (pendingSignup_(username)) throw new Error('這個帳號已經送出申請，正在等待審核');
    const rows = rowsToObjs_(SH.SIGN, readAll_(SH.SIGN));
    if (rows.filter(x => x['狀態'] === '待審核').length >= 100) throw new Error('待審核的申請太多，請聯絡管理者');
    id = 'ACC-' + Utilities.formatDate(new Date(), CONFIG.TZ, 'yyMMddHHmmss') + '-' + Math.floor(Math.random() * 90 + 10);
    const salt = Utilities.getUuid();
    const rec = {
      _row: sh_(SH.SIGN).getLastRow() + 1, '申請編號': id, '申請時間': new Date(), '帳號': username, '姓名': safe_(name),
      '手機': phone, 'Email': email, '希望通路': ch, '申請說明': safe_(String(d.note || '').trim().slice(0, 200)),
      '鹽': salt, '密碼雜湊': hash_(salt, String(d.password)), '狀態': '待審核', '申請類型': '新帳號',
    };
    writeRow_(SH.SIGN, rec);
    log_({ '帳號': username, '姓名': name }, '帳號申請', id + '｜' + ch);
  } finally {
    lock.releaseLock();
  }
  cache.put('signup_count', String(n + 1), 3600);
  try {
    const to = settings_()['會計通知Email'];
    if (to) {
      let url = '';
      try { url = ScriptApp.getService().getUrl() || ''; } catch (e) {}
      MailApp.sendEmail({ to: to, subject: '【發票申請系統】新的帳號申請：' + name + '（' + ch + '）',
        body: '有新同仁申請帳號：\n帳號：' + username + '\n姓名：' + name + '\n希望通路：' + ch + '\n\n請登入系統，到「帳號審核」核准或駁回：' + url });
    }
  } catch (e) { log_(null, '寄信失敗', String(e && e.message || e)); }
  return { ok: true, id: id };
}

/**
 * 忘記帳號或密碼：填姓名、手機、新密碼（記得帳號就填），審核的人確認身分後核准，新密碼直接生效
 */
function apiResetRequest(d) {
  d = d || {};
  const cache = CacheService.getScriptCache();
  const n = Number(cache.get('signup_count') || 0);
  if (n >= 30) throw new Error('目前申請的人太多，請 1 小時後再試，或直接聯絡管理者');
  const username = String(d.username || '').trim();
  const name = String(d.name || '').trim().slice(0, 30);
  if (!name) throw new Error('請填姓名');
  const phone = String(d.phone || '').replace(/[\s-]/g, '');
  if (!/^09\d{8}$/.test(phone)) throw new Error('手機請填 09 開頭的 10 碼數字');
  checkPw_(d.password);
  // 找對應的帳號：有填帳號就用帳號，沒填就用姓名比對（只比對啟用中的）
  let target = '';
  if (username) { const t = findUser_(username); if (t) target = String(t['帳號']); }
  else {
    const m = users_().filter(x => x['啟用'] === '是' && String(x['姓名']).replace(/^'/, '') === name);
    if (m.length === 1) target = String(m[0]['帳號']);
  }
  if (target && isTrialUser_(findUser_(target))) throw new Error('這是公版試用帳號，密碼是固定的，不能重設');
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  let id;
  try {
    const rows = rowsToObjs_(SH.SIGN, readAll_(SH.SIGN));
    if (rows.filter(x => x['狀態'] === '待審核').length >= 100) throw new Error('待審核的申請太多，請聯絡管理者');
    // 同一個帳號（或同姓名＋手機）只留最新一筆待審核的重設申請
    rows.filter(x => x['狀態'] === '待審核' && x['申請類型'] === '重設密碼'
      && ((target && x['對應帳號'] === target) || (String(x['手機']) === phone && String(x['姓名']).replace(/^'/, '') === name)))
      .forEach(x => { x['狀態'] = '已取消'; x['審核意見'] = '同仁重新送出了新的申請'; x['鹽'] = ''; x['密碼雜湊'] = ''; writeRow_(SH.SIGN, x); });
    id = 'PWD-' + Utilities.formatDate(new Date(), CONFIG.TZ, 'yyMMddHHmmss') + '-' + Math.floor(Math.random() * 90 + 10);
    const salt = Utilities.getUuid();
    writeRow_(SH.SIGN, {
      _row: sh_(SH.SIGN).getLastRow() + 1, '申請編號': id, '申請時間': new Date(), '帳號': username, '姓名': safe_(name),
      '手機': phone, 'Email': '', '希望通路': '', '申請說明': safe_(String(d.note || '').trim().slice(0, 200)),
      '鹽': salt, '密碼雜湊': hash_(salt, String(d.password)), '狀態': '待審核', '申請類型': '重設密碼', '對應帳號': target,
    });
    log_({ '帳號': username || '(忘記帳號)', '姓名': name }, '忘記密碼申請', id + (target ? '｜對應 ' + target : '｜找不到對應帳號'));
  } finally {
    lock.releaseLock();
  }
  cache.put('signup_count', String(n + 1), 3600);
  try {
    const to = settings_()['會計通知Email'];
    if (to) MailApp.sendEmail({ to: to, subject: '【發票申請系統】忘記密碼申請：' + name,
      body: name + '（手機 ' + phone + '）申請重設密碼。\n請先打電話確認是本人，再登入系統到「帳號審核」核准。' });
  } catch (e) { log_(null, '寄信失敗', String(e && e.message || e)); }
  return { ok: true, id: id };
}

function signOut_(x) {
  return {
    type: String(x['申請類型'] || '新帳號'), target: String(x['對應帳號'] || ''),
    id: String(x['申請編號']), createdAt: fmt_(x['申請時間']), username: String(x['帳號']), name: String(x['姓名']),
    phone: String(x['手機']), email: String(x['Email']), channel: String(x['希望通路']), note: String(x['申請說明']),
    status: String(x['狀態']), reviewer: String(x['審核人']), reviewedAt: fmt_(x['審核時間']),
    role: String(x['核准角色']), approvedChannel: String(x['核准通路']), reviewNote: String(x['審核意見']),
  };
}

/** 帳號審核清單：會計、管理者 */
function apiSignupList(token) {
  const u = auth_(token);
  need_(perms_(u).can.signup);
  const rows = rowsToObjs_(SH.SIGN, readAll_(SH.SIGN)).filter(x => x['申請編號']).map(signOut_);
  const isAdmin = perms_(u).isAdmin;
  return {
    canApproveNew: isAdmin,
    pending: rows.filter(x => x.status === '待審核'),
    done: rows.filter(x => x.status !== '待審核').reverse().slice(0, 100),
    channels: channels_().filter(c => c.enabled).map(c => c.name),
    general: GENERAL,
    roles: isAdmin ? roleNames_() : [],
    users: users_().filter(x => x['啟用'] === '是' && roleWithin_(u, x['角色'])).map(x => ({ username: String(x['帳號']), name: String(x['姓名']).replace(/^'/, ''), channel: String(x['通路']), role: String(x['角色']) })),
  };
}

/**
 * 核准或駁回帳號申請（可一次多筆）
 * items: [{ id, role, channel }]；action: '核准' | '駁回'；note: 意見（駁回必填）
 * 會計只能核准「現場人員／通路主管」；「會計／管理者」只有管理者能給
 */
function apiSignupReview(token, items, action, note) {
  const me = auth_(token);
  const p = perms_(me);
  need_(p.can.signup);
  if (action !== '核准' && action !== '駁回') throw new Error('動作錯誤');
  note = String(note || '').trim().slice(0, 300);
  if (action === '駁回' && !note) throw new Error('駁回請寫原因，讓申請人知道要怎麼處理');
  if (!items || !items.length) throw new Error('請勾選要處理的申請');
  const chNames = channels_().filter(c => c.enabled).map(c => c.name).concat([GENERAL]);
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  const done = [], errs = [];
  try {
    const rows = rowsToObjs_(SH.SIGN, readAll_(SH.SIGN));
    items.forEach(it => {
      const r = rows.find(x => x['申請編號'] === it.id);
      try {
        if (!r) throw new Error('找不到');
        if (r['狀態'] !== '待審核') throw new Error('已經處理過（' + r['狀態'] + '）');
        if (action === '核准' && r['申請類型'] === '重設密碼') {
          const t = findUser_(it.target || r['對應帳號']);
          if (!t) throw new Error('請選擇要重設密碼的帳號');
          if (isTrialUser_(t)) throw new Error('「' + t['帳號'] + '」是公版試用帳號，密碼是固定的，不能重設');
          if (isTrialUser_(me) && roleDef_(t['角色']).can.admin) throw new Error('試用帳號不能重設系統管理者的密碼');
          if (!roleWithin_(me, t['角色'])) throw new Error('「' + t['帳號'] + '」的權限比你大，請由管理者處理');
          if (t['啟用'] !== '是') throw new Error('帳號 ' + t['帳號'] + ' 已停用，請先到系統管理啟用');
          sh_(SH.USER).getRange(t._row, col_(SH.USER, '鹽') + 1, 1, 2).setValues([[r['鹽'], r['密碼雜湊']]]);
          CacheService.getScriptCache().remove('lock_' + String(t['帳號']).toLowerCase());
          r['對應帳號'] = String(t['帳號']);
          r['核准角色'] = String(t['角色']);
          r['核准通路'] = String(t['通路']);
          r['狀態'] = '已核准';
        } else if (r['申請類型'] !== '重設密碼' && !p.isAdmin) {
          throw new Error('新帳號（設定權限）只有系統管理者可以' + action);
        } else if (action === '核准') {
          const role = String(it.role || '現場人員');
          if (roleNames_().indexOf(role) < 0) throw new Error('角色「' + role + '」不存在或已停用');
          if (!roleWithin_(me, role)) throw new Error('你不能核准比自己權限大的角色「' + role + '」');
          if (isTrialUser_(me) && roleDef_(role).can.admin) throw new Error('試用帳號不能核准有「系統管理」權限的帳號');
          const ch = String(it.channel || r['希望通路'] || GENERAL);
          if (chNames.indexOf(ch) < 0) throw new Error('通路「' + ch + '」不存在或已停用');
          if (findUser_(r['帳號'])) throw new Error('帳號 ' + r['帳號'] + ' 已經存在');
          writeRow_(SH.USER, {
            _row: sh_(SH.USER).getLastRow() + 1, '帳號': String(r['帳號']), '姓名': r['姓名'], '通路': ch, '角色': role,
            '鹽': r['鹽'], '密碼雜湊': r['密碼雜湊'], '啟用': '是', '建立時間': new Date(), '最後登入': '',
            '來源': '自行申請 ' + r['申請編號'], '核准人': me['姓名'],
          });
          r['核准角色'] = role;
          r['核准通路'] = ch;
          r['狀態'] = '已核准';
        } else {
          r['狀態'] = '已駁回';
        }
        r['審核人'] = me['姓名'];
        r['審核時間'] = new Date();
        r['審核意見'] = safe_(note);
        if (action === '核准') { r['鹽'] = ''; r['密碼雜湊'] = '(已轉入帳號)'; } // 駁回的保留，讓申請人能用密碼查詢原因
        writeRow_(SH.SIGN, r);
        log_(me, (r['申請類型'] === '重設密碼' ? '重設密碼' : '帳號申請') + action, r['申請編號'] + '｜' + (r['對應帳號'] || r['帳號']) + (action === '核准' ? '｜' + r['核准角色'] + '｜' + r['核准通路'] : '') + (note ? '｜' + note : ''));
        done.push(String(r['對應帳號'] || r['帳號']));
      } catch (e) {
        errs.push((r ? r['帳號'] : it.id) + '：' + e.message);
      }
    });
  } finally {
    lock.releaseLock();
  }
  const out = apiSignupList(token);
  out.done_ = done;
  out.errors = errs;
  return out;
}

/** 申請人查詢自己的申請結果（輸入帳號＋申請時設的密碼） */
function apiSignupStatus(username, password) {
  const k = String(username || '').trim().toLowerCase();
  const cache = CacheService.getScriptCache();
  const fk = 'sfail_' + k;
  if (Number(cache.get(fk) || 0) >= CONFIG.MAX_FAIL) throw new Error('錯誤次數過多，請 10 分鐘後再試');
  const rows = rowsToObjs_(SH.SIGN, readAll_(SH.SIGN)).filter(x => x['狀態'] !== '已取消'
    && (String(x['帳號']).toLowerCase() === k || String(x['對應帳號']).toLowerCase() === k || String(x['手機']) === k));
  const last = rows[rows.length - 1];
  if (!last) throw new Error('查不到申請（可以輸入帳號或手機號碼）');
  if (last['狀態'] === '已核准') return { status: '已核准', msg: '已核准' + (last['申請類型'] === '重設密碼' ? '，密碼已改成你申請時設的新密碼' : '') + '。帳號是「' + (last['對應帳號'] || last['帳號']) + '」，請直接登入。' };
  if (hash_(String(last['鹽']), String(password)) !== String(last['密碼雜湊'])) {
    cache.put(fk, String(Number(cache.get(fk) || 0) + 1), CONFIG.LOCK_SEC);
    throw new Error('帳號或密碼錯誤');
  }
  if (last['狀態'] === '待審核') return { status: '待審核', msg: '還在等待審核，請稍候或聯絡會計、管理者。' };
  return { status: '已駁回', msg: '申請被駁回。原因：' + String(last['審核意見'] || '（未填）') + '\n可以依照說明修改後重新申請。' };
}

/** 依權限過濾：會計／管理者看全部、通路主管看同通路、現場人員看自己 */
function visibleRows_(rows, u) {
  const p = perms_(u);
  if (!p.can.del) rows = rows.filter(r => r['狀態'] !== ST.DELETED); // 已刪除的只有「刪除還原」權限看得到
  if (p.viewAll) return rows;
  const me = String(u['帳號']).toLowerCase();
  return rows.filter(r => String(r['申請人帳號']).toLowerCase() === me
    || String(r['接手人帳號']).toLowerCase() === me
    || (p.viewChannel && r['通路'] === u['通路']));
}

/** 這筆申請在不在這個人的資料範圍內 */
function inScope_(u, r) { return visibleRows_([r], u).length === 1; }

/** 可以指定接手人：有「指定接手人」權限，且申請在自己的資料範圍內 */
function canAssign_(u, r) {
  return perms_(u).can.assign && inScope_(u, r);
}

/** 可以被指定接手的人（啟用中的現場人員、通路主管；主管只能選同通路） */
function apiAssignees(token) {
  const u = auth_(token);
  const p = perms_(u);
  need_(p.can.assign);
  return users_().filter(x => x['啟用'] === '是' && roleDef_(x['角色']).can.submit
    && (p.viewAll || x['通路'] === u['通路']))
    .map(x => ({ username: String(x['帳號']), name: String(x['姓名']), channel: String(x['通路']), role: String(x['角色']) }));
}

/**
 * 指定接手人：d.caseId（整個案件）或 d.fromUser（某位同事的所有申請）；d.toUser 空白＝取消指定
 */
function apiAssign(token, d) {
  const u = auth_(token);
  const p = perms_(u);
  need_(p.can.assign);
  d = d || {};
  let t = null;
  if (d.toUser) {
    t = findUser_(d.toUser);
    if (!t || t['啟用'] !== '是') throw new Error('找不到這位同事，或帳號已停用');
    if (!p.viewAll && t['通路'] !== u['通路']) throw new Error('你只能指定同通路的同事');
  }
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const all = reqs_();
    let sel;
    if (d.caseId) sel = all.filter(r => caseOf_(r) === String(d.caseId));
    // 一次轉全部：目前由這位同事負責的申請（他自己送出且沒轉給別人的，加上他接手中的）
    else if (d.fromUser) sel = all.filter(r => String(r['接手人帳號'] || r['申請人帳號']).toLowerCase() === String(d.fromUser).toLowerCase());
    else throw new Error('請指定案件或同事');
    sel = sel.filter(r => canAssign_(u, r));
    if (!sel.length) throw new Error('沒有可以指定的申請（可能不在你的通路）');
    const now = new Date();
    sel.forEach(r => {
      // 接手紀錄永久保留：原本處理的人 → 新接手人（由誰指定）
      const from = String(r['接手人姓名'] || r['申請人姓名']);
      const to = t ? String(t['姓名']) : String(r['申請人姓名']) + '（取消接手，回到原申請人）';
      r['接手紀錄'] = appendNote_(r['接手紀錄'], from + ' → ' + to + '（由 ' + u['姓名'] + ' 指定）');
      r['接手人帳號'] = t ? String(t['帳號']) : '';
      r['接手人姓名'] = t ? String(t['姓名']) : '';
      r['最後更新時間'] = now;
      r['最後更新人'] = u['姓名'];
      writeRow_(SH.REQ, r);
    });
    log_(u, '指定接手人', (d.caseId ? '案件 ' + d.caseId : '同事 ' + d.fromUser) + '｜' + sel.length + ' 筆｜→ ' + (t ? t['帳號'] : '取消'));
    return { count: sel.length, toName: t ? String(t['姓名']) : '' };
  } finally {
    lock.releaseLock();
  }
}

/**
 * 會計處理：對帳／開立／修改發票／退回／作廢
 * 開立時可把同案件「已入帳、本次不開發票」的匯款一起併入這張發票（payload.mergeIds）
 */
function apiProcess(token, id, action, payload) {
  const u = auth_(token);
  payload = payload || {};
  const needPerm = { '對帳': 'check', '開立': 'issue', '修改發票': 'issue', '退回': 'comment', '意見': 'comment',
    '作廢': 'voidAllow', '折讓': 'voidAllow', '駁回退費': 'voidAllow', '退款': 'refund', '刪除': 'del', '還原': 'del' };
  if (!needPerm[action]) throw new Error('未知的操作');
  need_(perms_(u).can[needPerm[action]]);
  const allowed = {
    '對帳': [ST.PENDING],
    '開立': [ST.PENDING, ST.CHECKED],
    '修改發票': [ST.ISSUED],
    '退回': [ST.PENDING, ST.CHECKED],
    '作廢': [ST.ISSUED],
    '意見': [ST.PENDING, ST.CHECKED, ST.ISSUED, ST.RETURNED, ST.VOID],
    '折讓': [ST.ISSUED],
    '駁回退費': [ST.ISSUED],
    '刪除': [ST.PENDING, ST.CHECKED, ST.RETURNED, ST.VOID],
    '退款': [ST.PENDING, ST.CHECKED, ST.VOID, ST.ISSUED],
    '還原': [ST.DELETED],
  };
  if (!allowed[action]) throw new Error('未知的操作');
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const all = reqs_();
    const r = all.find(x => x['申請編號'] === id);
    if (!r) throw new Error('找不到申請單 ' + id);
    need_(inScope_(u, r));
    if (action === '刪除' && r['狀態'] === ST.ISSUED) throw new Error('這筆已開立發票，請先「作廢」才能刪除');
    if (allowed[action].indexOf(r['狀態']) < 0) {
      throw new Error('目前狀態是「' + r['狀態'] + '」，不能執行「' + action + '」。可能已有其他人處理，請重新整理。');
    }
    const now = new Date();
    const note = String(payload.note || payload.reason || '').trim().slice(0, 300);
    const touched = [r];

    if (action === '折讓') {
      // 部分退費：登記折讓單（可多次，金額累計）
      const amt = Number(String(payload.allowanceAmount || '').replace(/[,\s]/g, ''));
      const base = invoiceBase_(r);
      const done = Number(r['折讓金額']) || 0;
      if (!Number.isInteger(amt) || amt <= 0) throw new Error('請填折讓金額（正整數）');
      if (done + amt > base) throw new Error('折讓金額合計 $' + (done + amt).toLocaleString() + ' 超過發票金額 $' + base.toLocaleString());
      const no = String(payload.allowanceNo || '').trim().slice(0, 30);
      const day = String(payload.allowanceDate || '');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error('請填折讓日期');
      r['折讓金額'] = done + amt;
      r['折讓單號'] = [String(r['折讓單號'] || ''), no].filter(Boolean).join('、');
      if (r['退費狀態'] === '待處理') r['退費狀態'] = '已完成';
      r['會計備註'] = appendNote_(r['會計備註'], '折讓：$' + amt.toLocaleString() + '（' + day + (no ? '，單號 ' + no : '') + '）' + (note ? '｜' + note : ''));

    } else if (action === '退款') {
      // 客人取消：記錄實際退回的錢（可扣手續費、匯費）
      if (r['退款日期']) throw new Error('這筆已經登記過退款');
      if (r['狀態'] === ST.ISSUED && !(Number(r['折讓金額']) > 0)) throw new Error('這筆已開立發票：全額退款請先「作廢」，部分退款請先「登記折讓」，再登記退款');
      const num = v => Number(String(v === undefined || v === null ? '' : v).replace(/[,\s]/g, '') || 0);
      const baseAmt = num(payload.refundBase), fee = num(payload.fee), wire = num(payload.wireFee);
      [baseAmt, fee, wire].forEach(v => { if (!Number.isInteger(v) || v < 0) throw new Error('金額請填 0 或正整數'); });
      if (baseAmt <= 0) throw new Error('請填退款基準金額');
      const maxBase = r['狀態'] === ST.ISSUED ? Number(r['折讓金額']) : Number(r['匯款金額']);
      if (baseAmt > maxBase) throw new Error('退款基準金額不能超過 $' + maxBase.toLocaleString() + (r['狀態'] === ST.ISSUED ? '（已折讓金額）' : '（匯款金額）'));
      const net = baseAmt - fee - wire;
      if (net < 0) throw new Error('手續費加匯費不能超過退款基準金額');
      const day = String(payload.refundDate || '');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error('請填退款日期');
      r['退款日期'] = Utilities.parseDate(day, CONFIG.TZ, 'yyyy-MM-dd');
      r['退款基準金額'] = baseAmt;
      r['手續費'] = fee;
      r['匯費'] = wire;
      r['實退金額'] = net;
      r['退款備註'] = note;
      r['退款經手人'] = u['姓名'];
      if (r['狀態'] !== ST.ISSUED) r['狀態'] = ST.REFUNDED;
      r['會計備註'] = appendNote_(r['會計備註'], '退款：$' + baseAmt.toLocaleString() + ' − 手續費 $' + fee.toLocaleString() + ' − 匯費 $' + wire.toLocaleString()
        + ' ＝ 實退 $' + net.toLocaleString() + '（' + day + '）' + (note ? '｜' + note : ''));

    } else if (action === '刪除') {
      // 標記刪除：資料完整保留，可以還原
      if (!note) throw new Error('請填寫刪除原因');
      r['刪除前狀態'] = r['狀態'];
      r['狀態'] = ST.DELETED;
      r['刪除人'] = u['姓名'];
      r['刪除時間'] = now;
      r['刪除原因'] = note;
      r['會計備註'] = appendNote_(r['會計備註'], '刪除（' + u['姓名'] + '）：' + note);

    } else if (action === '還原') {
      r['狀態'] = r['刪除前狀態'] || ST.PENDING;
      r['刪除前狀態'] = '';
      r['會計備註'] = appendNote_(r['會計備註'], '還原為「' + r['狀態'] + '」（' + u['姓名'] + '）' + (note ? '：' + note : ''));

    } else if (action === '駁回退費') {
      if (r['退費狀態'] !== '待處理') throw new Error('這筆沒有待處理的退費申請');
      if (!note) throw new Error('請填寫駁回原因');
      r['退費狀態'] = '已駁回';
      r['會計備註'] = appendNote_(r['會計備註'], '駁回退費申請：' + note);

    } else if (action === '意見') {
      // 只留言、不改狀態：例如請現場補資料，申請人點開就看得到
      if (!note) throw new Error('請填寫意見內容');
      r['會計備註'] = appendNote_(r['會計備註'], '意見（' + u['姓名'] + '）：' + note);

    } else if (action === '對帳') {
      r['狀態'] = ST.CHECKED;
      r['對帳人'] = u['姓名'];
      r['對帳時間'] = now;
      if (note) r['會計備註'] = appendNote_(r['會計備註'], '對帳：' + note);

    } else if (action === '開立' || action === '修改發票') {
      const inv = String(payload.invoiceNo || '').toUpperCase().replace(/[\s-]/g, '');
      if (!/^[A-Z]{2}\d{8}$/.test(inv)) throw new Error('發票號碼格式錯誤，應為 2 個英文字母＋8 碼數字，例如 AB12345678');
      const day = String(payload.invoiceDate || '');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error('請填發票開立日期');
      const amt = Number(String(payload.invoiceAmount || '').replace(/[,\s]/g, ''));
      if (!Number.isInteger(amt) || amt <= 0) throw new Error('請填發票金額（正整數）');
      const caseId = caseOf_(r);

      // 這張發票涵蓋的其他列
      let group = [];
      if (action === '開立') {
        const ids = (payload.mergeIds || []).map(String);
        group = ids.map(mid => {
          const m = all.find(x => x['申請編號'] === mid);
          if (!m || caseOf_(m) !== caseId) throw new Error(mid + ' 不屬於同一個案件，不能併入');
          if (m['狀態'] !== ST.CHECKED || m['發票號碼']) throw new Error(mid + ' 必須是「已對帳」且尚未開發票，才能併入');
          return m;
        });
      } else {
        const oldInv = String(r['發票號碼']).toUpperCase();
        group = all.filter(x => x !== r && caseOf_(x) === caseId && String(x['發票號碼']).toUpperCase() === oldInv && x['狀態'] === ST.ISSUED);
      }
      const inGroup = x => x === r || group.indexOf(x) >= 0;
      const used = all.find(x => !inGroup(x) && x['狀態'] !== ST.VOID && String(x['發票號碼']).toUpperCase() === inv);
      if (used) throw new Error('發票號碼 ' + inv + ' 已用在 ' + used['申請編號'] + '，請確認是否輸入錯誤');

      const invDate = Utilities.parseDate(day, CONFIG.TZ, 'yyyy-MM-dd');
      r['狀態'] = ST.ISSUED;
      r['發票號碼'] = inv;
      r['發票開立日期'] = invDate;
      r['發票金額'] = amt;
      if (!r['對帳人']) { r['對帳人'] = u['姓名']; r['對帳時間'] = now; }
      const tag = action === '開立' ? '開立' : '修改發票';
      r['會計備註'] = appendNote_(r['會計備註'], tag + '：' + inv + '，$' + amt.toLocaleString()
        + (group.length && action === '開立' ? '，併入 ' + group.map(g => g['申請編號']).join('、') : '') + (note ? '｜' + note : ''));
      group.forEach(g => {
        g['狀態'] = ST.ISSUED;
        g['發票號碼'] = inv;
        g['發票開立日期'] = invDate;
        g['發票金額'] = 0;
        if (action === '開立') g['會計備註'] = appendNote_(g['會計備註'], '併入 ' + id + ' 的發票 ' + inv);
        g['最後更新時間'] = now;
        g['最後更新人'] = u['姓名'];
        touched.push(g);
      });

    } else {
      if (!note) throw new Error('請填寫' + action + '原因');
      r['狀態'] = action === '退回' ? ST.RETURNED : ST.VOID;
      r['會計備註'] = appendNote_(r['會計備註'], action + '：' + note);
      if (action === '作廢') {
        // 客人全額退費：同一張發票併入的匯款也一起作廢
        // 其他原因作廢（例如抬頭開錯）：併入的匯款退回「已對帳」等待重新開立
        const isRefund = r['退費狀態'] === '待處理' && r['退費類型'] === '作廢';
        if (r['退費狀態'] === '待處理') r['退費狀態'] = '已完成';
        const inv = String(r['發票號碼']).toUpperCase();
        all.filter(x => x !== r && caseOf_(x) === caseOf_(r) && x['狀態'] === ST.ISSUED && String(x['發票號碼']).toUpperCase() === inv)
          .forEach(g => {
            if (isRefund) {
              g['狀態'] = ST.VOID;
              g['會計備註'] = appendNote_(g['會計備註'], '客人全額退費，隨 ' + id + ' 的發票 ' + inv + ' 一起作廢');
              g['最後更新時間'] = now;
              g['最後更新人'] = u['姓名'];
              touched.push(g);
              return;
            }
            g['狀態'] = ST.CHECKED;
            g['會計備註'] = appendNote_(g['會計備註'], '發票 ' + inv + ' 已隨 ' + id + ' 作廢，待重新開立');
            g['發票號碼'] = '';
            g['發票開立日期'] = '';
            g['發票金額'] = '';
            g['最後更新時間'] = now;
            g['最後更新人'] = u['姓名'];
            touched.push(g);
          });
      }
    }
    r['最後更新時間'] = now;
    r['最後更新人'] = u['姓名'];
    touched.forEach(x => writeRow_(SH.REQ, x));
    log_(u, action, id + (r['發票號碼'] ? '｜' + r['發票號碼'] : '') + (touched.length > 1 ? '｜連動 ' + touched.slice(1).map(x => x['申請編號']).join('、') : '') + (note ? '｜' + note : ''));
    return reqOut_(r);
  } finally {
    lock.releaseLock();
  }
}

/** 申請人回覆會計的意見（不改狀態） */
function apiReply(token, id, text) {
  const u = auth_(token);
  const note = String(text || '').trim().slice(0, 300);
  if (!note) throw new Error('請填寫回覆內容');
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const r = visibleRows_(reqs_(), u).find(x => x['申請編號'] === id);
    if (!r) throw new Error('找不到申請單，或您沒有權限');
    need_(canTouchApply_(u, r));
    r['會計備註'] = appendNote_(r['會計備註'], '回覆（' + u['姓名'] + '）：' + note);
    r['最後更新時間'] = new Date();
    r['最後更新人'] = u['姓名'];
    writeRow_(SH.REQ, r);
    log_(u, '回覆意見', id + '｜' + note);
    return reqOut_(r);
  } finally {
    lock.releaseLock();
  }
}

/** 這張發票的金額（併入別筆的列回傳 0） */
function invoiceBase_(r) {
  return r['發票金額'] === '' || r['發票金額'] === null ? (Number(r['匯款金額']) || 0) : (Number(r['發票金額']) || 0);
}

/**
 * 現場申請退費：type '作廢'（全額退費，發票作廢）或 '折讓'（部分退費，開折讓單）
 * 申請後由會計到開票平台處理，再回系統按「作廢」或「完成折讓」
 */
function apiRefundRequest(token, id, d) {
  const u = auth_(token);
  d = d || {};
  const type = d.type === '作廢' ? '作廢' : d.type === '折讓' ? '折讓' : '';
  if (!type) throw new Error('請選擇全額退費（作廢）或部分退費（折讓）');
  const reason = String(d.reason || '').trim().slice(0, 300);
  if (!reason) throw new Error('請填寫退費原因');
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  let r;
  try {
    const all = reqs_();
    r = visibleRows_(all, u).find(x => x['申請編號'] === id);
    if (!r) throw new Error('找不到申請單，或您沒有權限');
    need_(canTouchApply_(u, r));
    if (r['狀態'] !== ST.ISSUED) throw new Error('只有「已開立」的發票可以申請退費');
    if (r['退費狀態'] === '待處理') throw new Error('這筆已經有待處理的退費申請');
    const base = invoiceBase_(r);
    if (base === 0) {
      const main = all.find(x => x !== r && caseOf_(x) === caseOf_(r) && String(x['發票號碼']) === String(r['發票號碼']) && invoiceBase_(x) > 0);
      throw new Error('這筆已併入 ' + (main ? main['申請編號'] : '同案件另一筆') + ' 的發票，請在那一筆申請退費');
    }
    const left = base - (Number(r['折讓金額']) || 0);
    let amt = left;
    if (type === '折讓') {
      amt = Number(String(d.amount || '').replace(/[,\s]/g, ''));
      if (!Number.isInteger(amt) || amt <= 0) throw new Error('請填退費金額（正整數）');
      if (amt > left) throw new Error('退費金額不能超過可折讓金額 $' + left.toLocaleString());
    }
    r['退費狀態'] = '待處理';
    r['退費類型'] = type;
    r['退費金額'] = amt;
    r['退費原因'] = reason;
    r['退費申請人'] = u['姓名'];
    r['退費申請時間'] = new Date();
    r['會計備註'] = appendNote_(r['會計備註'], '申請退費（' + (type === '作廢' ? '全額，發票作廢' : '部分，折讓') + ' $' + amt.toLocaleString() + '，' + u['姓名'] + '）：' + reason);
    r['最後更新時間'] = new Date();
    r['最後更新人'] = u['姓名'];
    writeRow_(SH.REQ, r);
    log_(u, '申請退費', id + '｜' + type + '｜' + amt + '｜' + reason);
  } finally {
    lock.releaseLock();
  }
  try {
    const to = settings_()['會計通知Email'];
    if (to) MailApp.sendEmail({ to: to, subject: '【發票申請】退費申請 ' + id + '｜' + (type === '作廢' ? '作廢' : '折讓') + ' $' + Number(r['退費金額']).toLocaleString(),
      body: '申請編號：' + id + '\n發票號碼：' + r['發票號碼'] + '\n類型：' + type + '\n金額：' + Number(r['退費金額']).toLocaleString() + '\n申請人：' + u['姓名'] + '\n\n詳細內容請登入系統查看。' });
  } catch (e) { log_(null, '寄信失敗', String(e && e.message || e)); }
  return reqOut_(r);
}

/** 某個案件看得到的所有匯款（開發票時用來挑選要併入的匯款） */
function apiCaseRows(token, caseId) {
  const u = auth_(token);
  return visibleRows_(reqs_(), u).filter(r => caseOf_(r) === String(caseId) && r['狀態'] !== ST.DELETED).map(reqOut_)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/* ========== 發票圖檔（存在試算表旁邊的雲端硬碟資料夾，不公開分享） ========== */
/** kind：'invoice' 會計上傳的發票圖檔；'apply' 現場申請時夾帶的附件照片 */
function apiUploadFile(token, id, name, mime, base64, kind) {
  const u = auth_(token);
  kind = kind === 'apply' ? 'apply' : 'invoice';
  const col = kind === 'apply' ? '申請附件' : '發票圖檔';
  if (!/^(image\/(png|jpeg|gif|webp|heic|heif)|application\/pdf)$/.test(String(mime))) throw new Error('只接受圖片（JPG、PNG、HEIC）或 PDF');
  const bytes = Utilities.base64Decode(String(base64));
  if (bytes.length > CONFIG.MAX_FILE_MB * 1024 * 1024) throw new Error('檔案超過 ' + CONFIG.MAX_FILE_MB + 'MB，請壓縮後再上傳');
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const r = reqs_().find(x => x['申請編號'] === id);
    if (!r) throw new Error('找不到申請單 ' + id);
    need_(kind === 'apply' ? canTouchApply_(u, r) : perms_(u).can.issue && inScope_(u, r));
    const safeName = String(name || 'file').replace(/[\\/:*?"<>|]/g, '_').slice(-80);
    const prefix = kind === 'apply' ? id + '_附件_' : id + (r['發票號碼'] ? '_' + r['發票號碼'] : '') + '_';
    const file = folder_().createFile(Utilities.newBlob(bytes, mime, prefix + safeName));
    const ids = fileIds_(r[col]);
    ids.push(file.getId());
    r[col] = ids.map(fileUrl_).join('\n');
    r['最後更新時間'] = new Date();
    r['最後更新人'] = u['姓名'];
    writeRow_(SH.REQ, r);
    log_(u, kind === 'apply' ? '上傳申請附件' : '上傳發票圖檔', id + '｜' + safeName);
    return reqOut_(r);
  } finally {
    lock.releaseLock();
  }
}

/** 讀取圖檔（先檢查這個人看得到這筆申請） */
function apiGetFile(token, id, fileId) {
  const u = auth_(token);
  const r = visibleRows_(reqs_(), u).find(x => x['申請編號'] === id);
  if (!r) throw new Error('找不到申請單，或您沒有權限');
  if (fileIds_(r['發票圖檔']).concat(fileIds_(r['申請附件'])).indexOf(fileId) < 0) throw new Error('找不到這個檔案');
  const f = DriveApp.getFileById(fileId);
  const b = f.getBlob();
  return { name: f.getName(), mime: b.getContentType(), data: Utilities.base64Encode(b.getBytes()) };
}

/** 刪除圖檔（移到垃圾桶，30 天內可從雲端硬碟救回） */
function apiRemoveFile(token, id, fileId) {
  const u = auth_(token);
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const r = reqs_().find(x => x['申請編號'] === id);
    if (!r) throw new Error('找不到申請單 ' + id);
    const col = fileIds_(r['申請附件']).indexOf(fileId) >= 0 ? '申請附件' : '發票圖檔';
    need_(col === '申請附件' ? canTouchApply_(u, r) : perms_(u).can.issue && inScope_(u, r));
    const ids = fileIds_(r[col]);
    if (ids.indexOf(fileId) < 0) throw new Error('找不到這個檔案');
    try { DriveApp.getFileById(fileId).setTrashed(true); } catch (e) {}
    r[col] = ids.filter(x => x !== fileId).map(fileUrl_).join('\n');
    r['最後更新時間'] = new Date();
    r['最後更新人'] = u['姓名'];
    writeRow_(SH.REQ, r);
    log_(u, col === '申請附件' ? '移除申請附件' : '移除發票圖檔', id);
    return reqOut_(r);
  } finally {
    lock.releaseLock();
  }
}

/** 圖檔存放資料夾：優先用「設定」的發票圖檔資料夾；空白時自動在試算表旁邊建立 */
function folder_() {
  const raw = String(settings_()['發票圖檔資料夾'] || '').trim();
  if (raw) {
    const fid = folderIdOf_(raw);
    if (!fid) throw new Error('「發票圖檔資料夾」格式錯誤，請貼上雲端硬碟資料夾網址');
    try { return DriveApp.getFolderById(fid); } catch (e) { throw new Error('無法開啟設定的發票圖檔資料夾（ID：' + fid + '）。原因：' + e.message); }
  }
  const props = PropertiesService.getScriptProperties();
  const fid = props.getProperty('FILE_FOLDER_ID');
  if (fid) { try { const f = DriveApp.getFolderById(fid); if (!f.isTrashed()) return f; } catch (e) {} }
  const parents = DriveApp.getFileById(ss_().getId()).getParents();
  const parent = parents.hasNext() ? parents.next() : DriveApp.getRootFolder();
  const it = parent.getFoldersByName(CONFIG.FILE_FOLDER);
  const folder = it.hasNext() ? it.next() : parent.createFolder(CONFIG.FILE_FOLDER);
  props.setProperty('FILE_FOLDER_ID', folder.getId());
  return folder;
}

/* ========== 系統管理（管理者） ========== */
/** 申請附件：會計／管理者，或申請人本人可以上傳、移除 */
function canTouchApply_(u, r) {
  const me = String(u['帳號']).toLowerCase();
  return (perms_(u).canProcess && inScope_(u, r))
    || String(r['申請人帳號']).toLowerCase() === me
    || String(r['接手人帳號']).toLowerCase() === me
    || (perms_(u).viewChannel && r['通路'] === u['通路']);
}
function folderIdOf_(s) { const m = String(s || '').match(/folders\/([-\w]{20,})/) || String(s || '').match(/^([-\w]{20,})$/); return m ? m[1] : ''; }
function fileIds_(v) { return String(v || '').match(/[-\w]{25,}/g) || []; }
function fileUrl_(id) { return 'https://drive.google.com/file/d/' + id + '/view'; }

function apiAdminData(token) {
  const u = auth_(token);
  need_(perms_(u).isAdmin);
  const all = users_();
  const demo = all.some(isTrialAccount_) && demoMode_();
  return {
    users: all.map(x => ({
      username: String(x['帳號']), name: String(x['姓名']), channel: String(x['通路']), role: String(x['角色']),
      enabled: x['啟用'] === '是', lastLogin: fmt_(x['最後登入']), trial: demo && isTrialAccount_(x),
      source: String(x['來源'] || ''), approver: String(x['核准人'] || ''),
    })),
    channels: channels_(),
    settings: settings_(),
    roles: roleNames_(),
    roleDefs: roleRows_().map(roleOut_),
    perms: PERMS.map(x => ({ key: x.key, col: x.col, label: x.label })),
    scopes: SCOPES,
    adminRole: ADMIN_ROLE,
    general: GENERAL,
  };
}

/** 匯出 Excel 時留下紀錄（資料由瀏覽器產生檔案，這裡只記誰匯出了什麼） */
function apiLogExport(token, what, count) {
  const u = auth_(token);
  need_(perms_(u).can.export);
  log_(u, '匯出Excel', String(what || '').slice(0, 200) + '｜' + (Number(count) || 0) + ' 筆');
  return true;
}

/* ========== 職務角色與權限 ========== */
let ROLE_CACHE = null;
function roleRows_() {
  if (ROLE_CACHE) return ROLE_CACHE;
  let rows = [];
  try { rows = rowsToObjs_(SH.ROLE, readAll_(SH.ROLE)).filter(r => r['角色']); } catch (e) {}
  if (!rows.length) { // 還沒執行 setup 時，用預設值
    rows = DEFAULT_ROLES.map(d => {
      const o = { '角色': d[0], '說明': d[1], '資料範圍': d[2], '內建': '是', '啟用': '是' };
      PERMS.forEach((p, i) => { o[p.col] = d[3 + i] ? '是' : '否'; });
      return o;
    });
  }
  ROLE_CACHE = rows;
  return rows;
}
function roleOut_(r) {
  const can = {};
  PERMS.forEach(p => { can[p.key] = r['角色'] === ADMIN_ROLE || r[p.col] === '是'; });
  return {
    name: String(r['角色']), desc: String(r['說明'] || ''),
    scope: r['角色'] === ADMIN_ROLE ? '全部' : (SCOPES.indexOf(r['資料範圍']) >= 0 ? String(r['資料範圍']) : '自己'),
    can: can, builtin: r['內建'] === '是', enabled: r['啟用'] !== '否',
  };
}
function roleDef_(name) {
  const r = roleRows_().find(x => String(x['角色']) === String(name));
  if (!r) { const can = {}; PERMS.forEach(p => { can[p.key] = false; }); return { name: String(name), scope: '自己', can: can, enabled: false }; }
  return roleOut_(r);
}
function roleNames_() { return roleRows_().map(roleOut_).filter(r => r.enabled).map(r => r.name); }

/** 角色 name 的權限是否都在 u 的權限以內（避免沒有系統管理權限的人給出更大的權限） */
function roleWithin_(u, name) {
  const me = perms_(u);
  if (me.isAdmin) return true;
  const r = roleDef_(name);
  if (!r.enabled) return false;
  if (SCOPES.indexOf(r.scope) > SCOPES.indexOf(me.scope)) return false;
  return PERMS.every(p => !r.can[p.key] || me.can[p.key]);
}

/** 管理者新增或修改職務角色 */
function apiSaveRole(token, d) {
  const me = auth_(token);
  need_(perms_(me).isAdmin);
  d = d || {};
  const name = String(d.name || '').trim().slice(0, 20);
  if (!name || /[,，、=+@\-]/.test(name.charAt(0)) || /[,，、]/.test(name)) throw new Error('請填角色名稱（不可含逗號）');
  if (name === ADMIN_ROLE) throw new Error('「' + ADMIN_ROLE + '」是內建角色，固定擁有全部權限，不能修改');
  if (SCOPES.indexOf(d.scope) < 0) throw new Error('請選擇資料範圍');
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    ROLE_CACHE = null;
    const rows = rowsToObjs_(SH.ROLE, readAll_(SH.ROLE));
    let r = rows.find(x => String(x['角色']) === name);
    if (d.isNew) {
      if (r) throw new Error('角色「' + name + '」已經存在');
      r = { _row: sh_(SH.ROLE).getLastRow() + 1, '角色': name, '內建': '否' };
    } else if (!r) throw new Error('找不到角色「' + name + '」');
    const enabled = d.enabled !== false;
    if (!enabled) {
      const n = users_().filter(x => x['啟用'] === '是' && x['角色'] === name).length;
      if (n) throw new Error('還有 ' + n + ' 個啟用中的帳號使用「' + name + '」，請先把他們改成其他角色，再停用');
    }
    r['說明'] = safe_(String(d.desc || '').trim().slice(0, 60));
    r['資料範圍'] = d.scope;
    PERMS.forEach(p => { r[p.col] = d.can && d.can[p.key] ? '是' : '否'; });
    r['系統管理'] = '否'; // 系統管理只給內建的「管理者」，避免權限外流
    r['啟用'] = enabled ? '是' : '否';
    writeRow_(SH.ROLE, r);
    ROLE_CACHE = null;
    log_(me, d.isNew ? '新增角色' : '修改角色', name + '｜' + d.scope + '｜' + PERMS.filter(p => r[p.col] === '是').map(p => p.col).join('、') + '｜' + r['啟用']);
  } finally {
    lock.releaseLock();
  }
  return apiAdminData(token);
}

function apiSaveUser(token, d) {
  const me = auth_(token);
  need_(perms_(me).isAdmin);
  const username = String(d.username || '').trim();
  if (!/^[A-Za-z0-9._-]{3,30}$/.test(username)) throw new Error('帳號限 3～30 個英文、數字或 . _ -');
  const name = String(d.name || '').trim().slice(0, 30);
  if (!name) throw new Error('請填姓名');
  if (roleNames_().indexOf(d.role) < 0) throw new Error('請選擇角色（角色不存在或已停用）');
  const rd = roleDef_(d.role);
  const chNames = channels_().map(c => c.name).concat([GENERAL]);
  const channel = String(d.channel || '');
  if (rd.scope !== '全部' && chNames.indexOf(channel) < 0) throw new Error('「' + d.role + '」的資料範圍不是全部，必須選擇通路（不固定的人請選「' + GENERAL + '」）');
  if (channel && chNames.indexOf(channel) < 0) throw new Error('通路不存在');
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const users = users_();
    let u = users.find(x => String(x['帳號']).toLowerCase() === username.toLowerCase());
    if (d.isNew) {
      if (u) throw new Error('帳號已存在');
      checkPw_(d.password);
      if (pendingSignup_(username)) throw new Error('這個帳號已有待審核的帳號申請，請到「帳號審核」處理');
      u = { _row: sh_(SH.USER).getLastRow() + 1, '帳號': username, '建立時間': new Date(), '來源': '管理者建立', '核准人': me['姓名'] };
    } else {
      if (!u) throw new Error('找不到帳號');
      if (isTrialUser_(u)) throw new Error('「' + u['帳號'] + '」是公版試用帳號，示範模式下不能修改、停用、改權限或改密碼');
      if (d.password) checkPw_(d.password);
    }
    // 公開的試用帳號不能新增或修改有「系統管理」權限的帳號（避免有人留下自己的管理者後門）
    if (isTrialUser_(me) && (rd.can.admin || (!d.isNew && roleDef_(u['角色']).can.admin))) throw new Error('試用帳號不能新增或修改有「系統管理」權限的帳號，其他帳號可以照常操作');
    // 示範模式關閉後，留下來的試用帳號被管理者重新設定密碼，就變回一般帳號
    if (!d.isNew && d.password && isTrialAccount_(u)) u['來源'] = '管理者建立';
    const isSelf = String(u['帳號']).toLowerCase() === String(me['帳號']).toLowerCase();
    if (isSelf && (!d.enabled || !rd.can.admin)) throw new Error('不能停用自己，或移除自己的系統管理權限');
    u['姓名'] = name;
    u['通路'] = channel;
    u['角色'] = d.role;
    u['啟用'] = d.enabled ? '是' : '否';
    if (d.password) {
      u['鹽'] = Utilities.getUuid();
      u['密碼雜湊'] = hash_(u['鹽'], String(d.password));
    }
    writeRow_(SH.USER, u);
    log_(me, d.isNew ? '新增帳號' : '修改帳號', username + '｜' + d.role + '｜' + channel + '｜' + u['啟用'] + (d.password ? '｜已設定密碼' : ''));
  } finally {
    lock.releaseLock();
  }
  return apiAdminData(token);
}

function apiSaveChannel(token, d) {
  const u = auth_(token);
  need_(perms_(u).isAdmin);
  const name = String(d.name || '').trim().slice(0, 30);
  if (!name || /[,，、]/.test(name)) throw new Error('請填通路名稱（不可含逗號）');
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const rows = rowsToObjs_(SH.CH, readAll_(SH.CH));
    let c = rows.find(x => String(x['通路名稱']) === name);
    if (!c) c = { _row: sh_(SH.CH).getLastRow() + 1, '通路名稱': name };
    c['啟用'] = d.enabled ? '是' : '否';
    writeRow_(SH.CH, c);
    log_(u, '儲存通路', name + '｜' + c['啟用']);
  } finally {
    lock.releaseLock();
  }
  return apiAdminData(token);
}

function apiSaveSettings(token, d) {
  const u = auth_(token);
  need_(perms_(u).isAdmin);
  const emails = String(d['會計通知Email'] || '').split(/[,，;\s]+/).filter(Boolean);
  emails.forEach(e => { if (!isEmail_(e)) throw new Error('Email 格式錯誤：' + e); });
  const folderRaw = String(d['發票圖檔資料夾'] || '').trim();
  if (isTrialUser_(u)) {
    // 公開的試用帳號不能改「信要寄給誰」和「檔案存到哪個資料夾」，避免展示環境被拿去亂寄信、亂存檔
    const cur = settings_();
    if (emails.join(',') !== String(cur['會計通知Email'] || '') || folderRaw !== String(cur['發票圖檔資料夾'] || '')) {
      throw new Error('試用帳號不能修改「會計通知 Email」和「發票圖檔資料夾」，公司名稱可以改');
    }
  }
  if (folderRaw) {
    const fid = folderIdOf_(folderRaw);
    if (!fid) throw new Error('發票圖檔資料夾請貼上雲端硬碟資料夾網址');
    try { DriveApp.getFolderById(fid).getName(); } catch (e) { throw new Error('無法開啟這個資料夾，請確認網址正確，且你有編輯權限'); }
  }
  const vals = { '公司名稱': String(d['公司名稱'] || '').trim().slice(0, 50), '會計通知Email': emails.join(','), '發票圖檔資料夾': folderRaw };
  const rows = rowsToObjs_(SH.SET, readAll_(SH.SET));
  Object.keys(vals).forEach(k => {
    let r = rows.find(x => x['項目'] === k);
    if (!r) { r = { _row: sh_(SH.SET).getLastRow() + 1, '項目': k, '說明': '' }; rows.push(r); }
    r['值'] = vals[k];
    writeRow_(SH.SET, r);
  });
  log_(u, '修改設定', JSON.stringify(vals));
  return apiAdminData(token);
}

function apiLogs(token) {
  const u = auth_(token);
  need_(perms_(u).isAdmin);
  const rows = readAll_(SH.LOG);
  return rows.slice(-300).reverse().map(r => ({ time: fmt_(r[0], 'yyyy-MM-dd HH:mm:ss'), user: String(r[1]), name: String(r[2]), action: String(r[3]), detail: String(r[4]) }));
}

/* ========== 內部：權限 ========== */
function auth_(token) {
  if (!token) throw new Error('SESSION_EXPIRED');
  const raw = CacheService.getScriptCache().get('tok_' + token);
  if (!raw) throw new Error('SESSION_EXPIRED');
  const u = findUser_(JSON.parse(raw).username);
  if (!u || u['啟用'] !== '是') throw new Error('SESSION_EXPIRED');
  if (isTrialAccount_(u) && !demoMode_()) throw new Error('SESSION_EXPIRED'); // 示範模式關閉後，試用帳號立刻失效
  return u;
}

function perms_(u) {
  const d = roleDef_(u['角色']);
  const c = d.can;
  return {
    role: d.name,
    scope: d.scope,
    can: c,
    viewAll: d.scope === '全部',
    viewChannel: d.scope === '同通路',
    // 有任何一項會計處理權限（對帳、開票、退回留言、作廢折讓、退款、刪除）
    canProcess: !!(c.check || c.issue || c.comment || c.voidAllow || c.refund || c.del),
    isAdmin: !!c.admin,
  };
}

function need_(ok) { if (!ok) throw new Error('您沒有權限執行此操作'); }

function boot_(u) {
  const p = perms_(u);
  let pending = 0;
  if (p.can.signup) { try { pending = rowsToObjs_(SH.SIGN, readAll_(SH.SIGN)).filter(x => x['狀態'] === '待審核' && (p.isAdmin || x['申請類型'] === '重設密碼')).length; } catch (e) {} }
  return {
    user: { username: String(u['帳號']), name: String(u['姓名']), channel: String(u['通路']), role: String(u['角色']) },
    perms: p,
    trial: isTrialAccount_(u), // 能登入的試用帳號一定是在示範模式下（auth_ 已檢查）
    general: GENERAL,
    isGeneral: isGeneral_(u),
    pendingSignups: pending,
    company: settings_()['公司名稱'] || '',
    channels: channels_().filter(c => c.enabled).map(c => c.name),
  };
}

/* ========== 內部：檢查規則 ========== */
function validateReq_(d, u) {
  d = d || {};
  const e = [];
  const o = {};
  o.wantInvoice = d.wantInvoice === false || d.wantInvoice === '否' ? '否' : '是';
  const need = o.wantInvoice === '是';   // 本次不開發票時，發票資料可以之後再補
  o.type = d.type;
  if (o.type !== '公司' && o.type !== '個人') e.push('請選擇匯款人類型');
  o.taxId = String(d.taxId || '').replace(/\s/g, '');
  o.title = String(d.title || '').trim().slice(0, 100);
  if (o.type === '公司') {
    if ((need || o.taxId) && !checkTaxId_(o.taxId)) e.push('統一編號錯誤（須 8 碼數字，且通過檢查碼）');
    if (need && !o.title) e.push('請填發票抬頭');
  } else {
    o.taxId = '';
    o.title = '';
  }

  const rt = String(d.remitTime || '').replace('T', ' ').slice(0, 16);
  o.remitTime = null;
  if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(rt)) {
    e.push('請填匯款時間');
  } else {
    o.remitTime = Utilities.parseDate(rt, CONFIG.TZ, 'yyyy-MM-dd HH:mm');
    if (o.remitTime.getTime() > Date.now() + 10 * 60 * 1000) e.push('匯款時間不能晚於現在');
  }
  o.remitDay = rt.slice(0, 10);

  o.last5 = String(d.last5 || '').trim();
  if (!/^\d{5}$/.test(o.last5)) e.push('匯款帳號後五碼須為 5 碼數字');

  o.amount = Number(String(d.amount || '').replace(/[,\s]/g, ''));
  if (!Number.isInteger(o.amount) || o.amount <= 0 || o.amount > 99999999) e.push('本次匯款金額須為正整數');

  const tRaw = String(d.total || '').replace(/[,\s]/g, '');
  o.total = tRaw === '' ? o.amount : Number(tRaw);
  if (!Number.isInteger(o.total) || o.total <= 0 || o.total > 99999999) e.push('物件總金額須為正整數');
  else if (Number.isInteger(o.amount) && o.total < o.amount) e.push('物件總金額不能小於本次匯款金額');

  o.delivery = d.delivery || '';
  if (o.delivery !== '手機條碼載具' && o.delivery !== 'Email' && (need || o.delivery)) e.push('請選擇發票寄送方式');
  if (o.type === '公司' && o.delivery === '手機條碼載具') e.push('公司（打統編）的發票不能存入手機條碼載具，請改選 Email');

  o.carrier = o.type === '公司' ? '' : String(d.carrier || '').trim().toUpperCase();
  o.email = String(d.email || '').trim();
  if (need && o.type !== '公司' && o.delivery === '手機條碼載具' && !o.carrier) e.push('請填手機條碼載具');
  if (o.carrier && !/^\/[0-9A-Z+\-.]{7}$/.test(o.carrier)) e.push('手機條碼載具格式錯誤（/ 開頭共 8 碼，例如 /ABC1234）');
  if (need && o.delivery === 'Email' && !o.email) e.push('請填 Email');
  if (o.email && !isEmail_(o.email)) e.push('Email 格式錯誤');

  o.activity = String(d.activity || '').trim().slice(0, 60);
  if (!o.activity) e.push('請填活動名稱（或個人客戶名稱）');
  o.activityDate = String(d.activityDate || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(o.activityDate)) e.push('請填活動日期');

  o.note = String(d.note || '').trim().slice(0, 500);
  if (e.length) throw new Error(e.join('\n'));
  return o;
}

function applyReq_(r, o) {
  r['匯款人類型'] = o.type;
  r['統一編號'] = o.taxId;
  r['發票抬頭'] = o.title;
  r['匯款時間'] = o.remitTime;
  r['匯款帳號後五碼'] = o.last5;
  r['匯款金額'] = o.amount;
  r['物件總金額'] = o.total;
  r['發票寄送方式'] = o.delivery;
  r['手機條碼載具'] = o.carrier;
  r['Email'] = o.email;
  r['活動名稱'] = o.activity;
  r['活動日期'] = o.activityDate ? Utilities.parseDate(o.activityDate, CONFIG.TZ, 'yyyy-MM-dd') : '';
  r['現場備註'] = o.note;
  r['本次開發票'] = o.wantInvoice;
}

/** 同一組「後五碼＋金額＋匯款日期」已有申請（作廢的不算） */
function dupOf_(all, o, excludeId) {
  return all.filter(r => r['申請編號'] !== excludeId
    && r['狀態'] !== ST.VOID && r['狀態'] !== ST.DELETED && r['狀態'] !== ST.REFUNDED
    && pad_(r['匯款帳號後五碼'], 5) === o.last5
    && Number(r['匯款金額']) === o.amount
    && fmt_(r['匯款時間'], 'yyyy-MM-dd') === o.remitDay)
    .map(r => r['申請編號'] + '（' + r['申請人姓名'] + '，' + r['狀態'] + '）');
}

/** 同一案件累計申請金額超過總金額時，回傳提醒文字（退回、作廢的不算） */
function overTotal_(all, caseId, o, excludeId) {
  const used = all.filter(r => caseOf_(r) === caseId && r['申請編號'] !== excludeId
    && r['狀態'] !== ST.VOID && r['狀態'] !== ST.RETURNED && r['狀態'] !== ST.DELETED && r['狀態'] !== ST.REFUNDED)
    .reduce((t, r) => t + (Number(r['匯款金額']) || 0), 0);
  if (used + o.amount <= o.total) return '';
  return '這個物件之前已申請 $' + used.toLocaleString() + '，加上這次 $' + o.amount.toLocaleString()
    + '，共 $' + (used + o.amount).toLocaleString() + '，超過物件總金額 $' + o.total.toLocaleString() + '。';
}

function caseOf_(r) { return String(r['案件編號'] || r['申請編號']); }

/** 營利事業統一編號檢查碼（財政部 2023 年起新規則：可被 5 整除） */
function checkTaxId_(id) {
  if (!/^\d{8}$/.test(id)) return false;
  const w = [1, 2, 1, 2, 1, 2, 4, 1];
  let sum = 0;
  for (let i = 0; i < 8; i++) {
    const p = Number(id[i]) * w[i];
    sum += Math.floor(p / 10) + (p % 10);
  }
  if (sum % 5 === 0) return true;
  return id[6] === '7' && (sum + 1) % 5 === 0;
}

function isEmail_(s) { return /^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/.test(s); }

function checkPw_(pw) {
  if (!pw || String(pw).length < 8) throw new Error('密碼至少 8 個字元');
}

/* ========== 內部：資料存取 ========== */
function ss_() {
  let ss = null;
  try { ss = SpreadsheetApp.getActiveSpreadsheet(); } catch (e) {}
  if (ss) return ss;
  if (!CONFIG.SPREADSHEET_ID) throw new Error('找不到試算表：請從試算表的「擴充功能 → Apps Script」建立專案，或在 CONFIG.SPREADSHEET_ID 填入試算表 ID');
  return SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID);
}

function sh_(name) {
  const s = ss_().getSheetByName(name);
  if (!s) throw new Error('找不到工作表「' + name + '」，請先在 Apps Script 編輯器執行 setup');
  return s;
}

function col_(name, header) {
  const i = HEADERS[name].indexOf(header);
  if (i < 0) throw new Error('欄位不存在：' + header);
  return i;
}

function readAll_(name) {
  const s = sh_(name);
  const n = s.getLastRow() - 1;
  if (n <= 0) return [];
  return s.getRange(2, 1, n, HEADERS[name].length).getValues();
}

function rowsToObjs_(name, rows) {
  const h = HEADERS[name];
  return rows.map((r, i) => {
    const o = { _row: i + 2 };
    h.forEach((k, j) => { o[k] = r[j]; });
    return o;
  });
}

function toRow_(name, o) {
  return HEADERS[name].map(k => {
    const v = o[k];
    if (v === undefined || v === null) return '';
    if (typeof v === 'string') return safe_(v);
    return v;
  });
}

function writeRow_(name, o) {
  sh_(name).getRange(o._row, 1, 1, HEADERS[name].length).setValues([toRow_(name, o)]);
}

function reqs_() { return rowsToObjs_(SH.REQ, readAll_(SH.REQ)).filter(r => r['申請編號']); }

function users_() { return rowsToObjs_(SH.USER, readAll_(SH.USER)).filter(u => u['帳號']); }

function findUser_(username) {
  const k = String(username || '').trim().toLowerCase();
  return users_().find(u => String(u['帳號']).trim().toLowerCase() === k) || null;
}

function setPw_(row, pw) {
  const salt = Utilities.getUuid();
  sh_(SH.USER).getRange(row, col_(SH.USER, '鹽') + 1, 1, 2).setValues([[salt, hash_(salt, String(pw))]]);
}

function channels_() {
  return rowsToObjs_(SH.CH, readAll_(SH.CH)).filter(c => c['通路名稱'])
    .map(c => ({ name: String(c['通路名稱']), enabled: c['啟用'] === '是' }));
}

function settings_() {
  const m = {};
  readAll_(SH.SET).forEach(r => { if (r[0]) m[String(r[0])] = String(r[1]); });
  return m;
}

function reqOut_(r) {
  return {
    id: String(r['申請編號']),
    createdAt: fmt_(r['申請時間']),
    applicant: String(r['申請人帳號']),
    applicantName: String(r['申請人姓名']),
    channel: String(r['通路']),
    type: String(r['匯款人類型']),
    taxId: r['統一編號'] === '' ? '' : pad_(r['統一編號'], 8),
    title: String(r['發票抬頭']),
    remitTime: fmt_(r['匯款時間']),
    last5: r['匯款帳號後五碼'] === '' ? '' : pad_(r['匯款帳號後五碼'], 5),
    amount: Number(r['匯款金額']) || 0,
    total: Number(r['物件總金額']) || Number(r['匯款金額']) || 0,
    caseId: caseOf_(r),
    wantInvoice: r['本次開發票'] === '否' ? '否' : '是',
    invoiceAmount: r['發票金額'] === '' ? '' : Number(r['發票金額']),
    files: fileIds_(r['發票圖檔']),
    attachments: fileIds_(r['申請附件']),
    delivery: String(r['發票寄送方式']),
    carrier: String(r['手機條碼載具']),
    email: String(r['Email']),
    activity: String(r['活動名稱']),
    activityDate: fmt_(r['活動日期'], 'yyyy-MM-dd'),
    note: String(r['現場備註']),
    status: String(r['狀態']),
    checker: String(r['對帳人']),
    checkedAt: fmt_(r['對帳時間']),
    invoiceNo: String(r['發票號碼']),
    invoiceDate: fmt_(r['發票開立日期'], 'yyyy-MM-dd'),
    accNote: String(r['會計備註']),
    updatedAt: fmt_(r['最後更新時間']),
    updatedBy: String(r['最後更新人']),
    handler: String(r['接手人帳號'] || ''),
    handlerName: String(r['接手人姓名'] || ''),
    handoverLog: String(r['接手紀錄'] || ''),
    refundStatus: String(r['退費狀態'] || ''),
    refundType: String(r['退費類型'] || ''),
    refundAmount: Number(r['退費金額']) || 0,
    refundReason: String(r['退費原因'] || ''),
    refundBy: String(r['退費申請人'] || ''),
    refundAt: fmt_(r['退費申請時間']),
    allowance: Number(r['折讓金額']) || 0,
    allowanceNo: String(r['折讓單號'] || ''),
    deletedBy: String(r['刪除人'] || ''),
    deletedAt: fmt_(r['刪除時間']),
    deleteReason: String(r['刪除原因'] || ''),
    refundDate: fmt_(r['退款日期'], 'yyyy-MM-dd'),
    refundBase: Number(r['退款基準金額']) || 0,
    refundFee: Number(r['手續費']) || 0,
    refundWire: Number(r['匯費']) || 0,
    refundNet: Number(r['實退金額']) || 0,
    refundNote: String(r['退款備註'] || ''),
    refundStaff: String(r['退款經手人'] || ''),
  };
}

/* ========== 內部：工具 ========== */
function fmt_(v, pattern) {
  if (v instanceof Date) return Utilities.formatDate(v, CONFIG.TZ, pattern || 'yyyy-MM-dd HH:mm');
  return v === null || v === undefined ? '' : String(v);
}

function pad_(v, n) { const s = String(v); return s.length < n && /^\d+$/.test(s) ? ('00000000' + s).slice(-n) : s; }

/** 避免輸入內容被試算表當成公式 */
function safe_(s) {
  s = String(s);
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}

function appendNote_(old, text) {
  const line = '[' + fmt_(new Date(), 'MM/dd HH:mm') + '] ' + text;
  return old ? String(old) + '\n' + line : line;
}

function hash_(salt, pw) {
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, salt + '|' + pw, Utilities.Charset.UTF_8);
  return bytes.map(b => ('0' + (b & 0xff).toString(16)).slice(-2)).join('');
}

function randPw_() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  const hex = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
  let s = '';
  for (let i = 0; i < 12; i++) s += chars[parseInt(hex.substr(i * 2, 2), 16) % chars.length];
  return s;
}

function fmtCols_(name, headers, format) {
  const s = sh_(name);
  const rows = Math.max(s.getMaxRows() - 1, 1);
  headers.forEach(h => s.getRange(2, col_(name, h) + 1, rows, 1).setNumberFormat(format));
}

function log_(u, action, detail) {
  try {
    sh_(SH.LOG).appendRow([new Date(), u ? String(u['帳號']) : '(系統)', u ? String(u['姓名'] || '') : '', action, safe_(String(detail || ''))]);
  } catch (e) {}
}

/** 有新申請時寄信給會計（設定頁「會計通知Email」空白就不寄） */
function notify_(r, isResubmit) {
  try {
    const to = settings_()['會計通知Email'];
    if (!to || !r) return;
    let url = '';
    try { url = ScriptApp.getService().getUrl() || ''; } catch (e) {}
    MailApp.sendEmail({
      to: to,
      subject: '【發票申請】' + (isResubmit ? '修改重送 ' : '新申請 ') + r['申請編號'] + '｜' + r['通路'] + '｜$' + Number(r['匯款金額']).toLocaleString(),
      body: [
        '申請編號：' + r['申請編號'],
        '通路／申請人：' + r['通路'] + '／' + r['申請人姓名'],
        '匯款人類型：' + r['匯款人類型'],
        '本次匯款金額：' + Number(r['匯款金額']).toLocaleString() + '（物件總金額 ' + Number(r['物件總金額'] || r['匯款金額']).toLocaleString() + '）',
        '案件編號：' + caseOf_(r),
        '本次開發票：' + (r['本次開發票'] || '是'),
        '活動：' + r['活動名稱'],
        '',
        '詳細資料請登入系統查看：' + url,
      ].join('\n'),
    });
  } catch (e) {
    log_(null, '寄信失敗', String(e && e.message || e));
  }
}
