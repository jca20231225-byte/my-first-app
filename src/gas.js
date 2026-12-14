/*
 * 南港ラブストーリー LINE Bot（Google Apps Script 用）
 * スプレッドシートのシナリオを読み、LINE のメッセージに返信します。
 */
var SHEET = { scenes: 'シーン', characters: '登場人物', settings: '設定', players: 'プレイヤー', log: 'ログ', report: '集計' };
var PLAYER_HEADERS = ['ユーザーID', '今のシーン', '選んだ選択肢', '始めた日時', '最後の操作', '翌日メッセージ予定', '状態（触らないでください）'];
// ログには LINE のユーザーIDを書かず、「プレイヤー」シートの行から作った参加者番号だけを残す
var LOG_HEADERS = ['日時', '参加者', '種別', 'シーン', '時刻（数値・触らないでください）'];
var JST_MS = 9 * 3600000;

// ===== スプレッドシートのメニュー =====
function onOpen() {
  SpreadsheetApp.getUi().createMenu('南港ラブストーリー')
    .addItem('① 初期設定（最初に1回だけ）', 'setup')
    .addItem('② LINEのトークンを登録', 'setToken')
    .addSeparator()
    .addItem('シナリオをチェック', 'checkScenario')
    .addItem('効果測定の集計を作る', 'buildReport')
    .addItem('プレイヤーの記録をすべて消す', 'clearPlayers')
    .addToUi();
}

function setup() {
  var ui = SpreadsheetApp.getUi();
  var ss = SpreadsheetApp.getActive();
  var existing = ss.getSheetByName(SHEET.scenes);
  if (existing && existing.getLastRow() > 1) {
    var r = ui.alert('シナリオがすでにあります', '試作シナリオで上書きしますか？（「いいえ」なら表はそのままで、自動送信の設定だけ行います）', ui.ButtonSet.YES_NO_CANCEL);
    if (r === ui.Button.CANCEL || r === ui.Button.CLOSE) return;
    if (r === ui.Button.YES) writeSample_(ss);
  } else {
    writeSample_(ss);
  }
  var players = ss.getSheetByName(SHEET.players) || ss.insertSheet(SHEET.players);
  if (players.getLastRow() === 0) {
    players.appendRow(PLAYER_HEADERS);
    styleHeader_(players, PLAYER_HEADERS.length);
  }
  logSheet_();
  ['シート1', 'Sheet1'].forEach(function (name) {
    var blank = ss.getSheetByName(name);
    if (blank && blank.getLastRow() === 0) ss.deleteSheet(blank);
  });

  // 翌日メッセージを送るための自動実行（15分ごと）
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'sendScheduled') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('sendScheduled').timeBased().everyMinutes(15).create();

  ui.alert('初期設定が終わりました', '次はメニューの「② LINEのトークンを登録」を行ってください。', ui.ButtonSet.OK);
}

function writeSample_(ss) {
  [[SHEET.scenes, SAMPLE_SCENARIO.scenes], [SHEET.characters, SAMPLE_SCENARIO.characters], [SHEET.settings, SAMPLE_SCENARIO.settings]]
    .forEach(function (p) {
      var sh = ss.getSheetByName(p[0]) || ss.insertSheet(p[0]);
      sh.clear();
      sh.getRange(1, 1, p[1].length, p[1][0].length).setValues(p[1]).setWrap(true).setVerticalAlignment('top');
      styleHeader_(sh, p[1][0].length);
    });
  var scenes = ss.getSheetByName(SHEET.scenes);
  scenes.setColumnWidths(1, 13, 140);
  scenes.setColumnWidth(3, 380);
  scenes.setColumnWidth(4, 260);
  scenes.setColumnWidth(12, 300);
  var waits = SpreadsheetApp.newDataValidation().requireValueInList(['ボタン', '答え', '選択', '入力', '声', '終わり'], true).build();
  scenes.getRange(2, 6, 200, 1).setDataValidation(waits);
  ss.getSheetByName(SHEET.settings).setColumnWidths(1, 3, 260);
  ss.getSheetByName(SHEET.characters).setColumnWidths(1, 3, 260);
}

function styleHeader_(sh, cols) {
  sh.setFrozenRows(1);
  sh.getRange(1, 1, 1, cols).setFontWeight('bold').setBackground('#1f3a5f').setFontColor('#ffffff');
}

function setToken() {
  var ui = SpreadsheetApp.getUi();
  var r = ui.prompt('LINEのチャネルアクセストークン', 'LINE Developers の「Messaging API設定」にある、チャネルアクセストークン（長期）を貼り付けてください。', ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  var token = r.getResponseText().trim();
  if (!token) return;
  PropertiesService.getScriptProperties().setProperty('LINE_TOKEN', token);
  ui.alert('登録しました', 'トークンはこのスプレッドシートの中ではなく、安全な場所に保存されました。', ui.ButtonSet.OK);
}

function checkScenario() {
  var scn = loadScenario_();
  var problems = Engine.check(scn);
  var audio = Engine.missingAudio(scn);
  var body = problems.length ? problems.join('\n') : 'シナリオはこのまま動かせます。';
  if (audio.length) body += '\n\n【まだURLが入っていない音声・画像（' + audio.length + '件）】\n代わりに文字で送ります。\n' + audio.join('\n');
  SpreadsheetApp.getUi().alert(
    problems.length ? '見直したほうがよい点（' + problems.length + '件）' : '問題は見つかりませんでした',
    body, SpreadsheetApp.getUi().ButtonSet.OK);
}

function clearPlayers() {
  var ui = SpreadsheetApp.getUi();
  if (ui.alert('確認', 'プレイヤー全員の進行状況と、効果測定のログを消します。よろしいですか？', ui.ButtonSet.YES_NO) !== ui.Button.YES) return;
  [SHEET.players, SHEET.log].forEach(function (name) {
    var sh = SpreadsheetApp.getActive().getSheetByName(name);
    if (sh && sh.getLastRow() > 1) sh.deleteRows(2, sh.getLastRow() - 1);
  });
}

// ===== LINE からの受信 =====
function doGet() {
  return ContentService.createTextOutput('南港ラブストーリー：動いています');
}

function doPost(e) {
  var body = JSON.parse(e.postData.contents);
  var lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    var scn = loadScenario_();
    (body.events || []).forEach(function (ev) {
      var userId = ev.source && ev.source.userId;
      if (!userId || !ev.replyToken) return;
      var input;
      if (ev.type === 'follow') input = { type: 'follow' };
      else if (ev.type === 'message' && ev.message.type === 'text') input = { type: 'text', text: ev.message.text };
      else if (ev.type === 'message' && ev.message.type === 'audio') input = { type: 'audio', duration: ev.message.duration || 0 };
      else if (ev.type === 'message' && ev.message.type !== 'sticker') input = { type: 'text', text: '' };
      else return;
      try {
        var player = loadPlayer_(userId);
        var now = Date.now();
        var res = Engine.handle(scn, player.state, input, now);
        var row = savePlayer_(userId, player.row, res.state);
        logEvents_(row, player.state, res.state, input, now);
        callLine_('reply', { replyToken: ev.replyToken, messages: toLine_(scn, res.messages, res.quickReplies) });
      } catch (err) {
        console.error(err && err.stack || err);
        callLine_('reply', { replyToken: ev.replyToken, messages: [{ type: 'text', text: '（エラーが起きました：' + err + '）' }] });
      }
    });
  } finally {
    lock.releaseLock();
  }
  return ContentService.createTextOutput('OK');
}

// 15分ごとに自動で動き、翌日メッセージを送る
function sendScheduled() {
  var lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    var sh = SpreadsheetApp.getActive().getSheetByName(SHEET.players);
    if (!sh || sh.getLastRow() < 2) return;
    var scn = loadScenario_();
    var rows = sh.getRange(2, 1, sh.getLastRow() - 1, PLAYER_HEADERS.length).getValues();
    var now = Date.now();
    rows.forEach(function (r, i) {
      var state = parseState_(r[6]);
      var res = Engine.due(scn, state, now);
      if (!res) return;
      savePlayer_(r[0], i + 2, res.state);
      if (res.messages.length) {
        callLine_('push', { to: r[0], messages: toLine_(scn, res.messages, []) });
        appendLog_(i + 2, '翌日メッセージ', res.state.scene, now);
      }
    });
  } finally {
    lock.releaseLock();
  }
}

// ===== スプレッドシートの読み書き =====
function loadScenario_() {
  var ss = SpreadsheetApp.getActive();
  var read = function (name) {
    var sh = ss.getSheetByName(name);
    return sh && sh.getLastRow() > 0 ? sh.getDataRange().getDisplayValues() : [];
  };
  return Engine.parseScenario({ scenes: read(SHEET.scenes), characters: read(SHEET.characters), settings: read(SHEET.settings) });
}

function playersSheet_() {
  var ss = SpreadsheetApp.getActive();
  var sh = ss.getSheetByName(SHEET.players);
  if (!sh) { sh = ss.insertSheet(SHEET.players); sh.appendRow(PLAYER_HEADERS); styleHeader_(sh, PLAYER_HEADERS.length); }
  return sh;
}

function loadPlayer_(userId) {
  var sh = playersSheet_();
  if (sh.getLastRow() < 2) return { row: 0, state: null };
  var ids = sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues();
  for (var i = 0; i < ids.length; i++) {
    if (ids[i][0] === userId) return { row: i + 2, state: parseState_(sh.getRange(i + 2, 7).getValue()) };
  }
  return { row: 0, state: null };
}

function parseState_(v) {
  try { return v ? JSON.parse(v) : null; } catch (e) { return null; }
}

function savePlayer_(userId, row, state) {
  var sh = playersSheet_();
  var fmt = function (ms) { return ms ? Utilities.formatDate(new Date(ms), 'Asia/Tokyo', 'yyyy/MM/dd HH:mm') : ''; };
  var values = [[userId, state.scene, state.choices.join(' / '), fmt(state.startedAt), fmt(state.updatedAt),
    state.pending ? fmt(state.pending.at) : '', JSON.stringify(state)]];
  if (row) { sh.getRange(row, 1, 1, values[0].length).setValues(values); return row; }
  sh.appendRow(values[0]);
  return sh.getLastRow();
}

// ===== 効果測定のログと集計 =====
function participantId_(row) { return 'P' + ('0000' + (row - 1)).slice(-4); }

function logSheet_() {
  var ss = SpreadsheetApp.getActive();
  var sh = ss.getSheetByName(SHEET.log);
  if (!sh) { sh = ss.insertSheet(SHEET.log); sh.appendRow(LOG_HEADERS); styleHeader_(sh, LOG_HEADERS.length); }
  return sh;
}

function appendLog_(row, kind, scene, now) {
  var stamp = Utilities.formatDate(new Date(now), 'Asia/Tokyo', 'yyyy/MM/dd HH:mm:ss');
  logSheet_().appendRow([stamp, participantId_(row), kind, scene, now]);
}

// 1回の操作で起きたことを記録する：開始・進行・声・結末
function logEvents_(row, before, after, input, now) {
  if (input.type === 'audio') appendLog_(row, '声', after.scene, now);
  if (!before || after.startedAt !== before.startedAt) appendLog_(row, '開始', after.scene, now);
  else if (after.scene !== before.scene) appendLog_(row, '進行', after.scene, now);
  if (after.finished && !(before && before.finished && after.startedAt === before.startedAt)) appendLog_(row, '結末', after.scene, now);
}

// 「ログ」シートから、ATC様への報告に使う数字を「集計」シートにまとめる
function buildReport() {
  var data = reportData_();
  var ss = SpreadsheetApp.getActive();
  var sh = ss.getSheetByName(SHEET.report) || ss.insertSheet(SHEET.report);
  sh.clear();
  sh.getRange(1, 1, data.length, 2).setValues(data);
  styleHeader_(sh, 2);
  sh.setColumnWidths(1, 2, 260);
}

function reportData_() {
  var sh = logSheet_();
  var rows = sh.getLastRow() > 1 ? sh.getRange(2, 1, sh.getLastRow() - 1, LOG_HEADERS.length).getValues() : [];
  var people = {}, ends = {}, days = {}, hours = {}, voices = 0;
  var day = function (ms) { var d = new Date(ms + JST_MS); return d.getUTCFullYear() + '/' + ('0' + (d.getUTCMonth() + 1)).slice(-2) + '/' + ('0' + d.getUTCDate()).slice(-2); };
  rows.forEach(function (r) {
    var who = r[1], kind = r[2], scene = String(r[3]), ms = Number(r[4]);
    var p = people[who] = people[who] || { start: 0, firstEnd: 0, endDays: {}, startDays: {} };
    if (kind === '開始') {
      if (!p.start) { p.start = ms; days[day(ms)] = (days[day(ms)] || 0) + 1; }
      p.startDays[day(ms)] = true;
    } else if (kind === '結末') {
      if (!p.firstEnd) { p.firstEnd = ms; var h = new Date(ms + JST_MS).getUTCHours(); hours[h] = (hours[h] || 0) + 1; }
      p.endDays[day(ms)] = true;
      ends[scene] = (ends[scene] || 0) + 1;
    } else if (kind === '声') voices++;
  });
  var ids = Object.keys(people).filter(function (k) { return people[k].start; });
  var cleared = ids.filter(function (k) { return people[k].firstEnd; });
  var mins = cleared.map(function (k) { return (people[k].firstEnd - people[k].start) / 60000; }).filter(function (m) { return m >= 0; }).sort(function (a, b) { return a - b; });
  var median = mins.length ? Math.round(mins.length % 2 ? mins[(mins.length - 1) / 2] : (mins[mins.length / 2 - 1] + mins[mins.length / 2]) / 2) : '';
  var again = ids.filter(function (k) { return Object.keys(people[k].startDays).length > 1; }).length;
  var out = [['項目', '値'],
    ['集計した日時', Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy/MM/dd HH:mm')],
    ['参加者数（物語を始めた人）', ids.length],
    ['クリアした人', cleared.length],
    ['クリア率', ids.length ? Math.round(cleared.length / ids.length * 1000) / 10 + '%' : ''],
    ['開始からクリアまでの時間（中央値・分）', median],
    ['別の日にもう一度始めた人', again],
    ['声のメッセージを送った回数', voices],
    ['', ''], ['結末ごとの到達数', '']];
  Object.keys(ends).sort().forEach(function (k) { out.push(['　' + k, ends[k]]); });
  out.push(['', ''], ['クリアした時間帯（初回）', '']);
  Object.keys(hours).map(Number).sort(function (a, b) { return a - b; }).forEach(function (h) { out.push(['　' + h + '時台', hours[h]]); });
  out.push(['', ''], ['日別の新しい参加者', '']);
  Object.keys(days).sort().forEach(function (d) { out.push(['　' + d, days[d]]); });
  return out;
}

// ===== LINE への送信 =====
function toLine_(scn, msgs, quick) {
  var out = msgs.map(function (m) {
    var msg;
    if (m.image) msg = { type: 'image', originalContentUrl: Engine.directUrl(m.image), previewImageUrl: Engine.directUrl(m.image) };
    else if (m.img && /^https:\/\//.test(m.img.url)) msg = { type: 'image', originalContentUrl: Engine.directUrl(m.img.url), previewImageUrl: Engine.directUrl(m.img.url) };
    else if (m.img) msg = { type: 'text', text: String(m.text || '（画像）').slice(0, 5000) };
    else if (m.audio && /^https:\/\//.test(m.audio.url)) msg = { type: 'audio', originalContentUrl: Engine.directUrl(m.audio.url), duration: Math.round(m.audio.sec * 1000) };
    else if (m.audio) msg = { type: 'text', text: (m.audio.kind === '音声' ? '（ボイスメッセージ）\n' : '（') + m.text + (m.audio.kind === '音声' ? '' : '）') };
    else msg = { type: 'text', text: String(m.text).slice(0, 5000) };
    if (m.speaker) {
      var c = scn.characters[m.speaker];
      msg.sender = { name: m.speaker.slice(0, 20) };
      if (c && /^https:\/\//.test(c.icon)) msg.sender.iconUrl = Engine.directUrl(c.icon);
    }
    return msg;
  });
  if (quick.length && out.length) {
    out[out.length - 1].quickReply = {
      items: quick.map(function (label) {
        return { type: 'action', action: { type: 'message', label: label.slice(0, 20), text: label } };
      })
    };
  }
  return out;
}

function callLine_(kind, payload) {
  var token = PropertiesService.getScriptProperties().getProperty('LINE_TOKEN');
  if (!token) throw new Error('LINEのトークンが登録されていません（メニュー「② LINEのトークンを登録」）');
  var res = UrlFetchApp.fetch('https://api.line.me/v2/bot/message/' + kind, {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + token },
    payload: JSON.stringify(payload),
    muteHttpExceptions: true
  });
  if (res.getResponseCode() !== 200) console.error('LINE ' + kind + ' ' + res.getResponseCode() + ': ' + res.getContentText());
}
