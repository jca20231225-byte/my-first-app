// Google のサービスを簡易的にまねて、LINE 用プログラム（dist/コード.gs）の流れを確かめるテスト
const vm = require('vm'), fs = require('fs'), assert = require('assert');
function Sheet(name) { this.name = name; this.d = []; }
Sheet.prototype = {
  getName() { return this.name; }, getLastRow() { return this.d.length; },
  appendRow(r) { this.d.push(r.slice()); },
  clear() { this.d = []; },
  getDataRange() { const s = this; return { getDisplayValues: () => s.d.map(r => r.map(v => String(v))) }; },
  getRange(r, c, nr = 1, nc = 1) {
    const s = this;
    const rng = {
      getValues: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => (s.d[r - 1 + i] || [])[c - 1 + j] ?? '')),
      getValue: () => rng.getValues()[0][0],
      setValues(v) { v.forEach((row, i) => { s.d[r - 1 + i] = s.d[r - 1 + i] || []; row.forEach((x, j) => s.d[r - 1 + i][c - 1 + j] = x); }); return rng; },
      setWrap: () => rng, setVerticalAlignment: () => rng, setFontWeight: () => rng, setBackground: () => rng, setFontColor: () => rng, setDataValidation: () => rng
    };
    return rng;
  },
  setFrozenRows() {}, setColumnWidths() {}, setColumnWidth() {}, deleteRows(a, n) { this.d.splice(a - 1, n); }
};
const sheets = { 'シート1': new Sheet('シート1') };
const ss = {
  getSheetByName: n => sheets[n] || null, insertSheet: n => (sheets[n] = new Sheet(n)),
  getSheets: () => Object.values(sheets), deleteSheet: s => delete sheets[s.getName()]
};
const sent = [], props = {};
const ui = { alert: () => 'YES', Button: { YES: 'YES', CANCEL: 'C', CLOSE: 'X' }, ButtonSet: {} };
const ctx = {
  console,
  SpreadsheetApp: { getActive: () => ss, getUi: () => ui, newDataValidation: () => ({ requireValueInList() { return this; }, build() {} }) },
  ScriptApp: { getProjectTriggers: () => [], newTrigger: () => ({ timeBased: () => ({ everyMinutes: () => ({ create() {} }) }) }) },
  PropertiesService: { getScriptProperties: () => ({ getProperty: k => props[k], setProperty: (k, v) => props[k] = v }) },
  LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
  UrlFetchApp: { fetch: (url, o) => { sent.push({ url, body: JSON.parse(o.payload) }); return { getResponseCode: () => 200 }; } },
  Utilities: { formatDate: d => d.toISOString() },
  ContentService: { createTextOutput: t => t }
};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(__dirname + '/../dist/コード.gs', 'utf8'), ctx);

ctx.setup();
assert.ok(!sheets['シート1'] && sheets['シーン'] && sheets['プレイヤー']);
props.LINE_TOKEN = 'dummy';
const post = ev => ctx.doPost({ postData: { contents: JSON.stringify({ events: [Object.assign({ source: { userId: 'U1' }, replyToken: 'r' }, ev)] }) } });
const say = t => post({ type: 'message', message: { type: 'text', text: t } });

post({ type: 'follow' });
let last = sent.at(-1).body.messages;
// 最初はオープニングの音声（ファイル未設定なら字幕）と「物語をはじめる」ボタン
assert.match(JSON.stringify(last), /オープニング/);
assert.strictEqual(last.at(-1).quickReply.items[0].action.text, '物語をはじめる');
say('物語をはじめる');
last = sent.at(-1).body.messages;
// 画像：URLがあれば画像で、無ければ代わりの文字で送る
const imgMsg = ctx.toLine_({ characters: {} }, [{ speaker: 'カオル（1997）', text: '表', img: { name: 'a.jpg', url: 'https://www.dropbox.com/scl/fi/x/a.jpg?rlkey=k&dl=0' } }, { speaker: '', text: '表の文字', img: { name: 'b.jpg', url: '' } }], []);
assert.deepStrictEqual([imgMsg[0].type, imgMsg[0].originalContentUrl], ['image', 'https://dl.dropboxusercontent.com/scl/fi/x/a.jpg?rlkey=k']);
assert.deepStrictEqual([imgMsg[1].type, imgMsg[1].text], ['text', '表の文字']);
// 音声ファイルが未設定なら字幕のテキストで送る
assert.strictEqual(last[0].type, 'text');
assert.match(last[0].text, /^（ボイスメッセージ）\n令和9年/);
assert.strictEqual(last[0].sender.name, '2027年 南港');
assert.match(last[1].text, /^（ポケベルの受信音/);
assert.strictEqual(last[1].sender.name, '？？？');
assert.strictEqual(last.at(-1).quickReply.items[0].action.text, 'ATCにいる');
['ATCにいる', '2027年（令和9年）', 'ハル', 'あいしてる', 'どんな晩？', 'うん', '100', '聞かせて', 'うん', 'いかないで', '思い出してみて', 'うん', 'ベンチに着いた', 'ゆうひまで', 'バレンタインの日？', 'うん', 'けっこんしよう', '「一緒に行く」と伝える', '60141'].forEach(say);
post({ type: 'message', message: { type: 'audio', id: 'm1', duration: 5000 } });
assert.match(JSON.stringify(sent.at(-1).body.messages), /この声、ずっと覚えておく/);
say('うん、待ってる');
last = sent.at(-1).body.messages;
assert.match(last.at(-1).text, /END/);
assert.strictEqual(sheets['プレイヤー'].d[1][1], 'end_a_fin');
assert.strictEqual(sheets['プレイヤー'].d.length, 2);

// 翌日メッセージ：時刻を過ぎたら push で1回だけ届く
const state = JSON.parse(sheets['プレイヤー'].d[1][6]);
vm.runInContext('var realNow = Date.now; Date.now = function () { return ' + (state.pending.at + 1000) + '; }', ctx);
ctx.sendScheduled(); ctx.sendScheduled();
vm.runInContext('Date.now = realNow', ctx);
const pushes = sent.filter(s => s.url.endsWith('/push'));
assert.strictEqual(pushes.length, 1);
assert.strictEqual(pushes[0].body.to, 'U1');
assert.strictEqual(pushes[0].body.messages[0].sender.name, 'カオル');
// 効果測定：ログに LINE のユーザーIDを残さず、集計表を作れる
const log = sheets['ログ'].d;
assert.ok(!JSON.stringify(log).includes('U1'));
assert.deepStrictEqual(log.slice(1).map(r => r[2]).filter(k => k !== '進行'), ['開始', '声', '結末', '翌日メッセージ']);
assert.ok(log.slice(1).every(r => r[1] === 'P0001'));
ctx.buildReport();
const rep = Object.fromEntries(sheets['集計'].d.map(r => [String(r[0]).trim(), r[1]]));
assert.strictEqual(rep['参加者数（物語を始めた人）'], 1);
assert.strictEqual(rep['クリア率'], '100%');
assert.strictEqual(rep['声のメッセージを送った回数'], 1);
assert.strictEqual(rep['end_a_fin'], 1);
console.log('LINE 用プログラムのテストに合格しました（送信 ' + sent.length + ' 回）');
