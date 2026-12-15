/**
 * 公版試用帳號的測試。在專案根目錄執行：node --test tests/
 * 用假的試算表驗證：建立、登入、保護、關閉後失效，以及「一般部署不會有試用帳號」。
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { load } = require('./gas-mock');

const CORE = ['src/Code.gs'];
const DEMO = ['src/Code.gs', 'demo/DemoTrial.gs'];
const TRIAL_PW = 'test' + '1234';

function boot(files) {
  const app = load(files);
  app.call = (fn, ...args) => { app.env.sandbox.__args = args; return app.run(fn + '(...__args)'); };
  app.call('setup');
  app.adminPw = app.env.logs.join('\n').match(/臨時密碼：(\S+)/)[1];
  app.setting = k => app.call('settings_')[k];
  app.userRow = name => app.call('findUser_', name);
  return app;
}
function demoApp() {
  const app = boot(DEMO);
  app.call('setupDemoTrialUser');
  return app;
}
const user = (o) => Object.assign({ isNew: false, username: 'test', name: '試用管理者', role: '管理者', channel: '', password: '', enabled: true }, o);

/* ---------- 一般部署（照 README 只貼 src 裡的檔案） ---------- */

test('一般部署：src 裡沒有試用密碼，也沒有建立試用帳號的函式', () => {
  const srcDir = path.join(__dirname, '..', 'src');
  fs.readdirSync(srcDir).forEach(f => {
    const text = fs.readFileSync(path.join(srcDir, f), 'utf8');
    assert.ok(text.indexOf(TRIAL_PW) < 0, f + ' 不應該出現試用密碼');
    assert.ok(text.indexOf('function setupDemoTrialUser') < 0, f + ' 不應該有 setupDemoTrialUser');
  });
  const app = boot(CORE);
  assert.strictEqual(app.run('typeof setupDemoTrialUser'), 'undefined');
});

test('一般部署：setup 後示範模式是「否」、沒有 test 帳號、登入頁不顯示、test 登不進去', () => {
  const app = boot(CORE);
  assert.strictEqual(app.setting('示範模式'), '否');
  assert.strictEqual(app.userRow('test'), null);
  assert.strictEqual(app.call('apiTrialInfo'), null);
  assert.throws(() => app.call('apiLogin', 'test', TRIAL_PW, false), /帳號或密碼錯誤/);
  assert.ok(app.call('apiLogin', 'admin', app.adminPw, false).token);
});

test('一般部署：只把試算表的「示範模式」改成「是」，不會開啟任何東西', () => {
  const app = boot(DEMO);
  app.call('demoSetSetting_', '示範模式', '是');
  assert.strictEqual(app.call('demoMode_'), false);
  assert.strictEqual(app.call('apiTrialInfo'), null);
  assert.throws(() => app.call('apiLogin', 'test', TRIAL_PW, false), /帳號或密碼錯誤/);
});

test('非示範模式：剛好叫 test 的一般帳號不顯示、不受限制、可以正常修改', () => {
  const app = boot(CORE);
  const admin = app.call('apiLogin', 'admin', app.adminPw, false).token;
  app.call('apiSaveUser', admin, user({ isNew: true, name: '王小明', role: '現場人員', channel: '門市', password: 'abcd' + '5678' }));
  assert.strictEqual(app.call('apiTrialInfo'), null);
  const t = app.call('apiLogin', 'test', 'abcd' + '5678', false);
  assert.strictEqual(t.boot.trial, false);
  app.call('apiChangePassword', t.token, 'abcd' + '5678', 'newpass' + '999');
  app.call('apiSaveUser', admin, user({ name: '王小明', role: '會計', enabled: false }));
  assert.strictEqual(app.userRow('test')['啟用'], '否');
  assert.strictEqual(app.userRow('test')['角色'], '會計');
});

test('正式的密碼規則沒有放寬：少於 8 碼仍然不行', () => {
  const app = boot(CORE);
  const admin = app.call('apiLogin', 'admin', app.adminPw, false).token;
  assert.throws(() => app.call('apiSaveUser', admin, user({ isNew: true, username: 'amy', name: 'Amy', role: '現場人員', channel: '門市', password: 'test123' })), /至少 8/);
});

/* ---------- 公版展示環境（另外貼了 demo/DemoTrial.gs 並執行 setupDemoTrialUser） ---------- */

test('展示環境：建立試用帳號（管理者、密碼雜湊保存）、開啟示範模式、登入頁顯示', () => {
  const app = demoApp();
  const u = app.userRow('test');
  assert.strictEqual(u['角色'], '管理者');
  assert.strictEqual(u['啟用'], '是');
  assert.strictEqual(u['來源'], '公版試用帳號');
  assert.match(String(u['密碼雜湊']), /^[0-9a-f]{64}$/);
  assert.ok(app.env.sheets.every(s => JSON.stringify(s._data).indexOf(TRIAL_PW) < 0), '試算表裡不應該有明碼');
  assert.strictEqual(app.setting('示範模式'), '是');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(app.call('apiTrialInfo'))), { username: 'test', password: TRIAL_PW });
});

test('展示環境：重複執行不會多出第二個 test 帳號', () => {
  const app = demoApp();
  app.call('setupDemoTrialUser');
  assert.strictEqual(app.call('users_').filter(u => String(u['帳號']).toLowerCase() === 'test').length, 1);
});

test('展示環境：已有別人的 test 帳號時拒絕執行，不蓋掉', () => {
  const app = boot(DEMO);
  const admin = app.call('apiLogin', 'admin', app.adminPw, false).token;
  app.call('apiSaveUser', admin, user({ isNew: true, name: '王小明', role: '現場人員', channel: '門市', password: 'abcd' + '5678' }));
  assert.throws(() => app.call('setupDemoTrialUser'), /不是試用帳號/);
  assert.strictEqual(app.userRow('test')['角色'], '現場人員');
  assert.strictEqual(app.call('demoMode_'), false);
  assert.strictEqual(app.call('apiTrialInfo'), null);
});

test('展示環境：試用帳號能登入、是管理者、可以照常改資料', () => {
  const app = demoApp();
  const r = app.call('apiLogin', 'test', TRIAL_PW, false);
  assert.strictEqual(r.boot.perms.isAdmin, true);
  assert.strictEqual(r.boot.trial, true);
  assert.ok(app.call('apiAdminData', r.token).users.find(x => x.username === 'test').trial);
  app.call('apiSaveChannel', r.token, { name: '快閃店', enabled: true });
  app.call('apiSaveUser', r.token, user({ isNew: true, username: 'amy', name: 'Amy', role: '會計', channel: '', password: 'abcd' + '5678' }));
  app.call('apiSaveSettings', r.token, { '公司名稱': '示範公司', '會計通知Email': '', '發票圖檔資料夾': '' });
  assert.strictEqual(app.setting('公司名稱'), '示範公司');
  assert.strictEqual(app.setting('示範模式'), '是');
});

test('展示環境：試用帳號不能被改名、停用、降權、改密碼（自己或其他管理者都不行）', () => {
  const app = demoApp();
  const t = app.call('apiLogin', 'test', TRIAL_PW, false).token;
  const admin = app.call('apiLogin', 'admin', app.adminPw, false).token;
  const before = JSON.stringify(app.userRow('test'));
  [t, admin].forEach(tok => {
    assert.throws(() => app.call('apiSaveUser', tok, user({ name: '改名' })), /試用帳號/);
    assert.throws(() => app.call('apiSaveUser', tok, user({ enabled: false })), /試用帳號/);
    assert.throws(() => app.call('apiSaveUser', tok, user({ role: '現場人員', channel: '門市' })), /試用帳號/);
    assert.throws(() => app.call('apiSaveUser', tok, user({ password: 'hacked' + '999' })), /試用帳號/);
    assert.throws(() => app.call('apiSaveUser', tok, user({ username: 'TEST', password: 'hacked' + '999' })), /試用帳號/);
  });
  assert.throws(() => app.call('apiChangePassword', t, TRIAL_PW, 'hacked' + '999'), /試用帳號/);
  assert.throws(() => app.call('apiSaveRole', t, { name: '管理者', scope: '自己', can: {}, enabled: false }), /內建角色/);
  assert.strictEqual(JSON.stringify(app.userRow('test')), before);
  assert.ok(app.call('apiLogin', 'test', TRIAL_PW, false).token);
});

test('展示環境：試用帳號的密碼不能用「忘記密碼」流程重設', () => {
  const app = demoApp();
  assert.throws(() => app.call('apiResetRequest', { username: 'test', name: '路人', phone: '0912345678', password: 'hacked' + '999' }), /試用帳號/);
  assert.throws(() => app.call('apiResetRequest', { username: '', name: '試用管理者', phone: '0912345678', password: 'hacked' + '999' }), /試用帳號/);
  // 沒填帳號、姓名也對不上的申請，審核時也不能指定給試用帳號
  const id = app.call('apiResetRequest', { username: '', name: '路人', phone: '0912345678', password: 'hacked' + '999' }).id;
  const admin = app.call('apiLogin', 'admin', app.adminPw, false).token;
  const out = app.call('apiSignupReview', admin, [{ id: id, target: 'test' }], '核准', '');
  assert.match(out.errors.join(), /試用帳號/);
  assert.ok(app.call('apiLogin', 'test', TRIAL_PW, false).token);
});

test('展示環境：故意打錯密碼不會把試用帳號鎖住', () => {
  const app = demoApp();
  for (let i = 0; i < 8; i++) assert.throws(() => app.call('apiLogin', 'test', 'wrong-password', false), /帳號或密碼錯誤/);
  assert.ok(app.call('apiLogin', 'test', TRIAL_PW, false).token);
  // 一般帳號照舊會鎖
  for (let i = 0; i < 5; i++) assert.throws(() => app.call('apiLogin', 'admin', 'wrong-password', false));
  assert.throws(() => app.call('apiLogin', 'admin', app.adminPw, false), /次數過多/);
});

test('展示環境：試用帳號不能動系統管理者帳號、不能改通知信箱與圖檔資料夾', () => {
  const app = demoApp();
  const t = app.call('apiLogin', 'test', TRIAL_PW, false).token;
  assert.throws(() => app.call('apiSaveUser', t, user({ username: 'admin', name: '系統管理者', password: 'hacked' + '999' })), /系統管理/);
  assert.throws(() => app.call('apiSaveUser', t, user({ username: 'admin', name: '系統管理者', enabled: false })), /系統管理/);
  assert.throws(() => app.call('apiSaveUser', t, user({ isNew: true, username: 'backdoor', name: 'X', password: 'hacked' + '999' })), /系統管理/);
  assert.throws(() => app.call('apiSaveSettings', t, { '公司名稱': 'x', '會計通知Email': 'someone@example.com', '發票圖檔資料夾': '' }), /試用帳號不能修改/);
  assert.ok(app.call('apiLogin', 'admin', app.adminPw, false).token);
  // 真正的管理者不受這些限制
  const admin = app.call('apiLogin', 'admin', app.adminPw, false).token;
  app.call('apiSaveSettings', admin, { '公司名稱': 'x', '會計通知Email': 'acc@example.com', '發票圖檔資料夾': '' });
  assert.strictEqual(app.setting('會計通知Email'), 'acc@example.com');
});

test('展示環境：試用帳號被停用或密碼對不上時，登入頁不顯示', () => {
  const app = demoApp();
  const u = app.userRow('test');
  u['啟用'] = '否';
  app.call('writeRow_', '帳號', u);
  assert.strictEqual(app.call('apiTrialInfo'), null);
  u['啟用'] = '是'; u['密碼雜湊'] = 'x';
  app.call('writeRow_', '帳號', u);
  assert.strictEqual(app.call('apiTrialInfo'), null);
});

test('關閉示範模式：把「示範模式」改回「否」，登入頁不顯示、試用帳號立刻失效', () => {
  const app = demoApp();
  const r = app.call('apiLogin', 'test', TRIAL_PW, true);
  app.call('demoSetSetting_', '示範模式', '否');
  assert.strictEqual(app.call('apiTrialInfo'), null);
  assert.throws(() => app.call('apiBoot', r.token), /SESSION_EXPIRED/);
  assert.throws(() => app.call('apiResume', r.deviceToken), /DEVICE_INVALID/);
  assert.throws(() => app.call('apiLogin', 'test', TRIAL_PW, false), /帳號或密碼錯誤/);
});

test('關閉示範模式：removeDemoTrialUser 之後帳號停用、密碼作廢；管理者重設密碼後變回一般帳號', () => {
  const app = demoApp();
  app.call('removeDemoTrialUser');
  assert.strictEqual(app.setting('示範模式'), '否');
  assert.strictEqual(app.userRow('test')['啟用'], '否');
  assert.strictEqual(app.call('apiTrialInfo'), null);
  assert.throws(() => app.call('apiLogin', 'test', TRIAL_PW, false), /帳號或密碼錯誤/);
  const admin = app.call('apiLogin', 'admin', app.adminPw, false).token;
  app.call('apiSaveUser', admin, user({ name: '王小明', role: '現場人員', channel: '門市', password: 'abcd' + '5678' }));
  assert.strictEqual(app.userRow('test')['來源'], '管理者建立');
  assert.ok(app.call('apiLogin', 'test', 'abcd' + '5678', false).token);
});

test('複製試算表的情境：資料帶過去了但沒有指令碼屬性，試用帳號不能登入、登入頁不顯示', () => {
  const app = demoApp();
  delete app.env.props.DEMO_TRIAL_PUBLIC_PW;
  assert.strictEqual(app.setting('示範模式'), '是');
  assert.strictEqual(app.call('apiTrialInfo'), null);
  assert.throws(() => app.call('apiLogin', 'test', TRIAL_PW, false), /帳號或密碼錯誤/);
});

test('忘記管理者密碼（resetAdminPassword）不會挑到試用帳號', () => {
  const app = demoApp();
  const hash = app.userRow('test')['密碼雜湊'];
  app.call('resetAdminPassword');
  assert.strictEqual(app.userRow('test')['密碼雜湊'], hash);
});
