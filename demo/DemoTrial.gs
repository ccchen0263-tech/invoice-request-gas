/**
 * 發票申請系統（公版）── 公版展示環境專用：試用帳號
 * © 2026 Jessica 設計製作・版權所有｜官方 LINE：@527dgeop（https://line.me/R/ti/p/@527dgeop）
 *
 * ★★★ 自己部署使用的人：請「不要」把這個檔案貼進你的 Apps Script，也不要執行裡面的函式。★★★
 *
 * 這個檔案只給作者的「公版展示環境」用：執行 setupDemoTrialUser 之後，
 * 系統會多一個大家都知道密碼的管理者帳號（帳號 test、密碼 test1234），
 * 而且登入頁會直接把這組帳號密碼顯示出來，任何人都能進去看、進去改資料。
 * 放了真實資料的系統絕對不能這樣做。
 *
 * 用法（只在展示環境）：
 *   1. 在 Apps Script 編輯器「檔案」旁按 ＋ → 指令碼，命名 DemoTrial，貼上這個檔案的全部內容，儲存。
 *   2. 上方函式選單選 setupDemoTrialUser → 執行。
 *   要關掉：執行 removeDemoTrialUser。
 */

const DEMO_TRIAL_SECRET = { PASSWORD: 'test1234', NAME: '試用管理者' };

/** 【公版展示環境專用】建立試用帳號，並把「示範模式」開啟。自己部署使用的人請勿執行。 */
function setupDemoTrialUser() {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    if (!ss_().getSheetByName(SH.USER) || !ss_().getSheetByName(SH.SET)) throw new Error('請先執行 setup，再執行這個函式');
    let u = findUser_(DEMO_TRIAL.USER);
    if (u && !isTrialAccount_(u)) {
      throw new Error('系統裡已經有一個「' + u['帳號'] + '」帳號，而且不是試用帳號。為了不蓋掉別人的帳號，已經停止，什麼都沒有改。');
    }
    if (!u) u = { _row: sh_(SH.USER).getLastRow() + 1, '帳號': DEMO_TRIAL.USER, '建立時間': new Date(), '最後登入': '' };
    const salt = Utilities.getUuid();
    u['姓名'] = DEMO_TRIAL_SECRET.NAME;
    u['通路'] = '';
    u['角色'] = ADMIN_ROLE;
    u['鹽'] = salt;
    u['密碼雜湊'] = hash_(salt, DEMO_TRIAL_SECRET.PASSWORD);
    u['啟用'] = '是';
    u['來源'] = DEMO_TRIAL.SOURCE;
    u['核准人'] = '';
    writeRow_(SH.USER, u);

    demoSetSetting_(DEMO_TRIAL.SETTING, '是');
    PropertiesService.getScriptProperties().setProperty(DEMO_TRIAL.PROP, DEMO_TRIAL_SECRET.PASSWORD);
    CacheService.getScriptCache().removeAll(['lock_' + DEMO_TRIAL.USER, 'fail_' + DEMO_TRIAL.USER]);
    log_(null, '開啟示範模式', '建立公版試用帳號 ' + DEMO_TRIAL.USER);
  } finally {
    lock.releaseLock();
  }
  const msg = '示範模式已開啟。\n試用帳號：' + DEMO_TRIAL.USER + '（管理者）\n登入頁現在會公開顯示這組帳號密碼。\n'
    + '注意：這個系統從現在起任何人都能用管理者身分進來，請勿放任何真實資料。\n要關掉請執行 removeDemoTrialUser。';
  Logger.log(msg);
  return msg;
}

/** 關閉示範模式：登入頁不再顯示，試用帳號停用並換成沒有人知道的密碼。 */
function removeDemoTrialUser() {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    PropertiesService.getScriptProperties().deleteProperty(DEMO_TRIAL.PROP);
    demoSetSetting_(DEMO_TRIAL.SETTING, '否');
    const u = findUser_(DEMO_TRIAL.USER);
    if (isTrialAccount_(u)) {
      const salt = Utilities.getUuid();
      u['鹽'] = salt;
      u['密碼雜湊'] = hash_(salt, randPw_() + Utilities.getUuid());
      u['啟用'] = '否';
      writeRow_(SH.USER, u);
    }
    log_(null, '關閉示範模式', '公版試用帳號已停用');
  } finally {
    lock.releaseLock();
  }
  const msg = '示範模式已關閉，試用帳號已停用。\n提醒：示範期間別人可能新增過其他帳號或改過資料，請到「系統管理 → 帳號」檢查一次。';
  Logger.log(msg);
  return msg;
}

function demoSetSetting_(key, value) {
  const rows = rowsToObjs_(SH.SET, readAll_(SH.SET));
  let r = rows.find(x => x['項目'] === key);
  if (!r) r = { _row: sh_(SH.SET).getLastRow() + 1, '項目': key, '說明': '作者的公版展示環境專用。自己部署使用請保持「否」，不要改' };
  r['值'] = value;
  writeRow_(SH.SET, r);
}
