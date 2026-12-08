// シナリオを最初から最後まで自動で遊び、動きを確かめるテスト（node test/engine.test.js）
const assert = require('assert');
const Engine = require('../src/engine.js');
const scn = Engine.parseScenario(require('../src/scenario.js'));

assert.deepStrictEqual(Engine.check(scn), [], 'シナリオに問題がある');

const NOON = Date.UTC(2027, 11, 24, 3);   // 日本時間 12:00
const NIGHT = Date.UTC(2027, 11, 24, 10); // 日本時間 19:00
function play(inputs, now) {
  let state = null, last;
  for (const t of inputs) {
    last = Engine.handle(scn, state, t === 'follow' ? { type: 'follow' } : { type: 'text', text: t }, now);
    assert.ok(last.messages.length <= 5);
    state = last.state;
  }
  return last;
}

let r = play(['follow'], NOON);
assert.strictEqual(r.state.scene, 'start');
assert.deepStrictEqual(r.quickReplies, ['ATCにいます']);

r = play(['follow', 'ATCにいます', 'こんにちは'], NOON);
assert.strictEqual(r.state.scene, 'ch1');
assert.match(r.messages[0].text, /ちがう気がします/);

r = play(['follow', 'ATCにいます', 'ヒント'], NOON);
assert.match(r.messages[0].text, /音/);

// 表記ゆれ：カタカナ・全角・空白
r = play(['follow', 'ATCにいます', 'アイシテル', '１２/２４', '通路に着いた', ' アシタ '], NOON);
assert.strictEqual(r.state.scene, 'ch5');
assert.match(r.messages[2].text, /夕日が沈みます/);

r = play(['follow', 'ATCにいます', 'あいしてる', '1224', '通路に着いた', 'あした'], NIGHT);
assert.match(r.messages[2].text, /暗くなりました/);

const toA = ['follow', 'ATCにいます', 'あいしてる', '12月24日', '通路に着いた', 'あした', '海を見た'];
r = play(toA, NOON);
assert.deepStrictEqual(r.quickReplies, ['ミナに手紙を渡す', '手紙を海に返す']);
assert.strictEqual(r.messages[2].speaker, 'ミナ');

r = play([...toA, 'ミナに手紙を渡す'], NOON);
assert.strictEqual(r.state.scene, 'end_a');
assert.ok(r.state.finished);
assert.match(r.messages[4].text, /まだ、あなたを待っている/);
// 翌日メッセージ：翌日の10時（日本時間）
assert.strictEqual(r.state.pending.at, Date.UTC(2027, 11, 25, 1));
assert.strictEqual(Engine.due(scn, r.state, Date.UTC(2027, 11, 25, 0)), null);
const d = Engine.due(scn, r.state, Date.UTC(2027, 11, 25, 1, 5));
assert.strictEqual(d.messages.length, 3);
assert.strictEqual(d.state.pending, null);

r = play([...toA, '手紙を海に返す', 'もう一回'], NOON);
assert.match(r.messages[0].text, /もう終わりました/);
assert.deepStrictEqual(r.quickReplies, ['はじめから']);
assert.deepStrictEqual(r.state.choices, ['ch6:手紙を海に返す']);

r = play([...toA, '手紙を海に返す', 'はじめから'], NOON);
assert.strictEqual(r.state.scene, 'start');
assert.ok(!r.state.finished);

console.log('すべてのテストに合格しました');
