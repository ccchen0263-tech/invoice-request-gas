/**
 * 測試用的假 Google 服務（假的試算表、快取、指令碼屬性…），只在電腦上跑測試時使用。
 * 這個資料夾不會、也不需要貼進 Apps Script。
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function makeSheet(name) {
  const data = []; // data[r][c]，從 0 開始
  const sheet = {
    _data: data,
    _name: name,
    hidden: false,
    getName: () => sheet._name,
    setName: n => { sheet._name = n; return sheet; },
    getLastRow: () => {
      for (let i = data.length - 1; i >= 0; i--) if ((data[i] || []).some(v => v !== '' && v !== undefined && v !== null)) return i + 1;
      return 0;
    },
    getMaxColumns: () => 60,
    getMaxRows: () => 1000,
    insertColumnsAfter: () => sheet,
    setFrozenRows: () => sheet,
    hideSheet: () => { sheet.hidden = true; return sheet; },
    appendRow: row => { const r = sheet.getLastRow(); data[r] = row.slice(); return sheet; },
    getRange: (row, col, nr, nc) => {
      nr = nr || 1; nc = nc || 1;
      const range = {
        getValues: () => {
          const out = [];
          for (let i = 0; i < nr; i++) {
            const line = [];
            for (let j = 0; j < nc; j++) { const v = (data[row - 1 + i] || [])[col - 1 + j]; line.push(v === undefined ? '' : v); }
            out.push(line);
          }
          return out;
        },
        setValues: vals => {
          for (let i = 0; i < nr; i++) {
            if (!data[row - 1 + i]) data[row - 1 + i] = [];
            for (let j = 0; j < nc; j++) data[row - 1 + i][col - 1 + j] = vals[i][j];
          }
          return range;
        },
        setValue: v => range.setValues([[v]]),
        setFontWeight: () => range, setBackground: () => range, setNumberFormat: () => range,
      };
      return range;
    },
  };
  return sheet;
}

function makeEnv() {
  const sheets = [makeSheet('工作表1')];
  const ss = {
    getSheetByName: n => sheets.find(s => s._name === n) || null,
    insertSheet: n => { const s = makeSheet(n); sheets.push(s); return s; },
    getSheets: () => sheets,
    setSpreadsheetTimeZone: () => {},
    setActiveSheet: () => {},
  };
  const cache = {};
  const props = {};
  const mails = [];
  const logs = [];
  let uuid = 0;
  const sandbox = {
    console,
    SpreadsheetApp: { getActiveSpreadsheet: () => ss, openById: () => ss },
    ScriptApp: { requireAllScopes: () => {}, AuthMode: { FULL: 'FULL' }, getService: () => ({ getUrl: () => 'https://example.invalid/exec' }) },
    HtmlService: {},
    DriveApp: { getFolderById: () => { throw new Error('測試環境沒有雲端硬碟'); }, getFileById: () => { throw new Error('測試環境沒有雲端硬碟'); } },
    MailApp: { sendEmail: m => { mails.push(m); } },
    Logger: { log: m => { logs.push(String(m)); } },
    LockService: { getScriptLock: () => ({ waitLock: () => {}, releaseLock: () => {} }) },
    CacheService: { getScriptCache: () => ({
      get: k => (k in cache ? cache[k] : null),
      put: (k, v) => { cache[k] = String(v); },
      remove: k => { delete cache[k]; },
      removeAll: ks => { ks.forEach(k => { delete cache[k]; }); },
    }) },
    PropertiesService: { getScriptProperties: () => ({
      getProperty: k => (k in props ? props[k] : null),
      setProperty: (k, v) => { props[k] = String(v); },
      deleteProperty: k => { delete props[k]; },
      getProperties: () => Object.assign({}, props),
    }) },
    Utilities: {
      getUuid: () => { uuid++; return crypto.createHash('md5').update('u' + uuid).digest('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5'); },
      DigestAlgorithm: { SHA_256: 'sha256' },
      Charset: { UTF_8: 'utf8' },
      computeDigest: (alg, text) => Array.from(crypto.createHash('sha256').update(String(text), 'utf8').digest()).map(b => (b > 127 ? b - 256 : b)),
      formatDate: d => d.toISOString().replace('T', ' ').slice(0, 16),
    },
  };
  return { sandbox, ss, sheets, cache, props, mails, logs };
}

/**
 * 載入程式。files：要載入的檔案（相對於專案根目錄）。
 * 回傳 { run(程式片段), env }；run 會在同一個環境裡執行並回傳結果。
 */
function load(files) {
  const env = makeEnv();
  const ctx = vm.createContext(env.sandbox);
  const root = path.join(__dirname, '..');
  files.forEach(f => { vm.runInContext(fs.readFileSync(path.join(root, f), 'utf8'), ctx, { filename: f }); });
  return { env, run: code => vm.runInContext(code, ctx) };
}

module.exports = { load };
