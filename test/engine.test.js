// シナリオを最初から最後まで自動で遊び、動きを確かめるテスト（node test/engine.test.js）
const assert = require('assert');
const Engine = require('../src/engine.js');
const scn = Engine.parseScenario(require('../src/scenario.js'));

assert.deepStrictEqual(Engine.check(scn), [], 'シナリオに問題がある');

const NOON = Date.UTC(2027, 7, 31, 3);   // 日本時間 12:00
const NIGHT = Date.UTC(2027, 7, 31, 10); // 日本時間 19:00
function play(inputs, now = NOON) {
  let state = null, last;
  for (const t of inputs) {
    const input = t === 'follow' ? { type: 'follow' } : t.startsWith('VOICE:') ? { type: 'audio', duration: Number(t.slice(6)) } : { type: 'text', text: t };
    last = Engine.handle(scn, state, input, now);
    assert.ok(last.messages.length <= 5);
    state = last.state;
  }
  return last;
}
const all = r => r.messages.map(m => m.text).join('\n');

// 最初はオープニング（約2分半の音声）。ボタンで本編へ
let r = play(['follow']);
assert.strictEqual(r.state.scene, 'intro');
assert.deepStrictEqual(r.quickReplies, ['物語をはじめる']);
assert.ok(r.messages.some(m => m.audio && m.audio.id === 'OP01'));
r = play(['follow', '物語をはじめる']);
assert.strictEqual(r.state.scene, 'start');
assert.deepStrictEqual(r.quickReplies, ['ATCにいる']);

// 名前を覚えて呼ぶ
r = play(['follow', '物語をはじめる', 'ATCにいる', '2027年（令和9年）', 'ハル']);
assert.strictEqual(r.state.vars['名前'], 'ハル');
assert.match(r.messages[0].text, /^ハル、だね。/);
assert.strictEqual(r.messages[0].speaker, 'カオル（1997）');

const P = ['follow', '物語をはじめる', 'ATCにいる', '2027年（令和9年）', 'ハル'];
// 惜しい誤答には専用の返事
r = play([...P, 'いしてる']);
assert.match(all(r), /惜しい/);
r = play([...P, 'こんにちは']);
assert.match(all(r), /違うと思う/);
r = play([...P, 'ヒント']);
assert.match(all(r), /英語/);

// 6問：表記ゆれ（カタカナ・全角・小さい字）
// 回想シーン：問題の合間に、アキラとカオルの思い出のトークが入る
r = play([...P, 'あいしてる', 'どんな晩？']);
assert.strictEqual(r.state.scene, 'kaiso1');
assert.ok(r.messages.some(m => m.audio && m.audio.id === 'R01'), '回想はラジオドラマの音声で流れる');
assert.ok(r.messages.length <= 5);
['kaiso1', 'kaiso2', 'kaiso3', 'kaiso4'].forEach((id, i) => assert.ok(scn.scenes[id].bubbles.some(b => b.audio && b.audio.id === 'R0' + (i + 1)), id));
const Q = [...P, 'アイシテル', 'どんな晩？', 'うん', '１００', '聞かせて', 'うん', 'いかないで', '思い出してみて', 'うん', 'ベンチに着いた'];
r = play([...Q, 'なたみけろ']);
assert.match(all(r), /意味がわからない/);
r = play([...Q, 'ユウヒマデ', 'バレンタインの日？', 'うん', 'ケッコンシヨウ']);
assert.strictEqual(r.state.scene, 'q6');
assert.match(all(r), /まだ明るい/);
assert.deepStrictEqual(r.quickReplies, ['「一緒に行く」と伝える', '「ここで待つ」と伝える']);
r = play([...Q, 'ゆうひまで', 'バレンタインの日？', 'うん', 'けつこんしょう'], NIGHT);
assert.match(all(r), /もう暗い/);

const toChoice = [...Q, '夕日まで', 'バレンタインの日？', 'うん', '結婚しよう'];
// ルートA
r = play([...toChoice, '「一緒に行く」と伝える', '14106']);
assert.match(all(r), /逆だよ/);
r = play([...toChoice, '「一緒に行く」と伝える', 'あいしてる']);
assert.match(all(r), /数字しか/);
r = play([...toChoice, '「一緒に行く」と伝える', '60141']);
assert.strictEqual(r.state.scene, 'end_a');
assert.match(all(r), /声、聞かせて/);
// 声を待つ：スタンプなど空の入力では進まない
r = play([...toChoice, '「一緒に行く」と伝える', '60141', '']);
assert.match(all(r), /ボイスメッセージで送って/);
// 声を送ると進み、{声の種類} は「声」
r = play([...toChoice, '「一緒に行く」と伝える', '60141', 'VOICE:4200']);
assert.strictEqual(r.state.scene, 'end_a_voice');
assert.strictEqual(r.state.vars['声'], '（声 4秒）');
assert.match(all(r), /この声、ずっと覚えておく/);
assert.match(all(r), /ハル。本当に、ありがとう/);
assert.deepStrictEqual(r.quickReplies, ['うん、待ってる', 'ここまでで大丈夫']);
// 文字でも進める。{声の種類} は「言葉」
r = play([...toChoice, '「一緒に行く」と伝える', '60141', '幸せになってね']);
assert.strictEqual(r.state.vars['声'], '幸せになってね');
assert.match(all(r), /この言葉、ずっと覚えておく/);
// 翌日の連絡を断った人には送らない
r = play([...toChoice, '「一緒に行く」と伝える', '60141', 'VOICE:4200', 'ここまでで大丈夫']);
assert.ok(r.state.finished && !r.state.pending);
r = play([...toChoice, '「一緒に行く」と伝える', '60141', 'VOICE:4200', 'うん、待ってる']);
assert.match(r.messages.at(-1).text, /あの日、南港で/);
// 翌日メッセージ：翌日18時（日本時間）、名前入り
assert.strictEqual(r.state.pending.at, Date.UTC(2027, 8, 1, 9));
assert.strictEqual(r.state.scene, 'end_a_fin');
assert.strictEqual(Engine.due(scn, r.state, Date.UTC(2027, 8, 1, 8)), null);
let d = Engine.due(scn, r.state, Date.UTC(2027, 8, 1, 9, 5));
assert.strictEqual(d.messages[0].speaker, 'カオル');
assert.match(d.messages[0].text, /ハルへ/);
assert.match(d.messages.at(-2).text, /その人の声に背中を押されて/);
// 音声：ファイル未設定でも字幕つきで流れる
assert.deepStrictEqual(d.messages.at(-1).audio, { kind: '音声', sec:75, url: '', id: 'E01' });
assert.match(d.messages.at(-1).text, /南京錠/);
assert.strictEqual(Engine.handle(scn, Engine.handle(scn, null, { type: 'follow' }, NOON).state, { type: 'text', text: '物語をはじめる' }, NOON).messages[1].audio.kind, '効果音');
assert.strictEqual(d.state.pending, null);

// ルートB
r = play([...toChoice, '「ここで待つ」と伝える', '71434493']);
assert.match(all(r), /逆だよ/);
r = play([...toChoice, '「ここで待つ」と伝える', '93444371']);
assert.match(all(r), /数字ごと逆さ/);
r = play([...toChoice, '「ここで待つ」と伝える', '39443417']);
assert.strictEqual(r.state.scene, 'end_b');
r = play([...toChoice, '「ここで待つ」と伝える', '39443417', 'VOICE:3000', 'うん、待ってる']);
assert.deepStrictEqual(r.state.choices, ['q6:「ここで待つ」と伝える', 'end_b_voice:うん、待ってる']);
d = Engine.due(scn, r.state, r.state.pending.at);
assert.strictEqual(d.messages[0].speaker, '2027年 南港');
assert.match(d.messages[0].text, /30年後のあなたへ/);
assert.match(d.messages.at(-1).text, /必ず帰る/);

// 終わったあと：ランダムな返事と「はじめから」
r = play([...toChoice, '「ここで待つ」と伝える', '39443417', 'VOICE:3000', 'うん、待ってる', 'もしもし']);
assert.deepStrictEqual(r.quickReplies, ['はじめから']);
assert.ok(['……（電波が届かないみたい）', 'この番号は、現在使われておりません。', '0840', '……'].includes(r.messages[0].text));
r = play([...toChoice, '「ここで待つ」と伝える', '39443417', 'VOICE:3000', 'うん、待ってる', 'はじめから']);
assert.strictEqual(r.state.scene, 'intro');
assert.deepStrictEqual(r.state.vars, {});

// Dropbox の共有リンクを直接読み込めるURLに変える
assert.strictEqual(Engine.directUrl('https://www.dropbox.com/scl/fi/abc123/V01.m4a?rlkey=k9&dl=0'), 'https://dl.dropboxusercontent.com/scl/fi/abc123/V01.m4a?rlkey=k9');
assert.strictEqual(Engine.directUrl('https://www.dropbox.com/s/abc/icon.png?dl=0'), 'https://dl.dropboxusercontent.com/s/abc/icon.png');
assert.strictEqual(Engine.directUrl('https://example.com/a.m4a'), 'https://example.com/a.m4a');

// 画像の書き方：［画像 ファイル名］URL、2行目からは画像が無いときの文字
const bs = Engine.parseScenario({ scenes: [['シーンID', '話し手', 'メッセージ', '待ち方'], ['s', 'カ', '前置き\n\n［画像 a.jpg］ https://x.test/a.jpg\n代わりの文字\n\n【2027年 南港】［画像 b.jpg］\nかみ', '終わり']], characters: [], settings: [] }).scenes.s.bubbles;
assert.deepStrictEqual(bs[1].img, { name: 'a.jpg', url: 'https://x.test/a.jpg' });
assert.strictEqual(bs[1].text, '代わりの文字');
assert.strictEqual(bs[2].speaker, '2027年 南港');
assert.deepStrictEqual(bs[2].img, { name: 'b.jpg', url: '' });
assert.ok(Engine.missingAudio(scn).some(l => /q4_paper\.jpg/.test(l)));
// 謎の場面では、画像を含めて吹き出しが5つ以内
['q1', 'q3', 'q4', 'q5'].forEach(id => assert.ok(scn.scenes[id].bubbles.length <= 5, id));
assert.ok(scn.scenes.q1.bubbles.some(b => b.img && b.img.name === 'q1_memo.jpg'));

// 声の目印：［音声 8秒 V01］。声のファイルがすべてそろっているか
const ab = Engine.parseScenario({ scenes: [['シーンID', '話し手', 'メッセージ', '待ち方'], ['s', 'カ', '［音声 8秒 V01］ https://x.test/v.m4a\n字幕', '終わり']], characters: [], settings: [] }).scenes.s.bubbles[0];
assert.deepStrictEqual(ab.audio, { kind: '音声', sec: 8, url: 'https://x.test/v.m4a', id: 'V01' });
assert.strictEqual(ab.text, '字幕');
const fs = require('fs');
const ids = new Set();
Object.values(scn.scenes).forEach(sc => [sc.bubbles, sc.nightBubbles, sc.nextDay].forEach(bs => bs.forEach(b => {
  if (b.audio && b.audio.kind === '音声') { assert.ok(b.audio.id, sc.id + ' の声に目印がありません'); ids.add(b.audio.id); }
})));
assert.ok(ids.size >= 18, '声の数：' + ids.size);
ids.forEach(id => assert.ok(fs.readdirSync(__dirname + '/../assets/voice').some(f => f.startsWith(id + '_') || f === id + '.m4a'), id + ' の声のファイルがありません'));
// 関西弁が残っていないこと
assert.ok(!/へん[。、？…]|ほんま|ちゃう|やねん|(?<!その)うち、/.test(JSON.stringify(require('../src/scenario.js'))), '関西弁が残っています');

console.log('すべてのテストに合格しました');
