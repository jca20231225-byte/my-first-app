// このファイルは build.js で自動生成されています。中身をすべてコピーして Apps Script に貼り付けてください。

/*
 * 南港ラブストーリー ゲームエンジン
 * LINE（Google Apps Script）とブラウザ試作版の両方で、同じこのファイルを使います。
 * ここには LINE や Google の機能は書かず、「入力 → 返すメッセージと進行状況」だけを扱います。
 */
var Engine = (function () {
  var MAX_BUBBLES = 5; // LINE が1回の返信で送れる吹き出しの上限
  var JST = 9 * 60 * 60 * 1000;

  var SCENE_COLUMNS = {
    id: 'シーンID', speaker: '話し手', text: 'メッセージ', nightText: '夜のメッセージ',
    image: '画像URL', wait: '待ち方', answers: '正解', next: '次のシーン', hint: 'ヒント',
    wrong: '不正解のとき', buttons: 'ボタン・選択肢', nextDay: '翌日メッセージ', nextDaySpeaker: '翌日の話し手'
  };
  var WAITS = ['ボタン', '答え', '選択', '終わり'];

  var DEFAULT_SETTINGS = {
    '最初のシーン': 'start',
    '夜の開始時刻': '17',
    '夜の終了時刻': '5',
    '翌日メッセージの時刻': '10',
    'ヒントの合言葉': 'ヒント',
    'はじめからの合言葉': 'はじめから',
    'ヒントがないとき': '今は、ヒントはありません。',
    '不正解のとき（共通）': '……ちがうみたいです。もう一度、考えてみてもらえますか。',
    'ボタンを待つとき': '準備ができたら、下のボタンを押してください。',
    '選択を待つとき': '下の選択肢から、ひとつ選んでください。',
    '物語が終わったあと': 'この物語は、もう終わりました。もう一度はじめから体験するときは「はじめから」と送ってください。'
  };

  function str(v) { return v === null || v === undefined ? '' : String(v).trim(); }

  // 表（1行目が見出し）を {見出し: 値} の配列にする
  function rowsToObjects(rows) {
    if (!rows || !rows.length) return [];
    var head = rows[0].map(str);
    return rows.slice(1).map(function (r) {
      var o = {};
      head.forEach(function (h, i) { o[h] = str(r[i]); });
      return o;
    });
  }

  // 空行で吹き出しを分ける。【名前】で始まる吹き出しは、その人の発言にする
  function parseBubbles(text, defaultSpeaker) {
    if (!text) return [];
    return text.replace(/\r\n?/g, '\n').split(/\n[ \t　]*\n/).map(function (b) {
      b = b.replace(/^\s+|\s+$/g, '');
      var speaker = defaultSpeaker;
      var m = b.match(/^【([^】]+)】\s*/);
      if (m) { speaker = m[1].trim(); b = b.slice(m[0].length); }
      return { speaker: speaker, text: b };
    }).filter(function (b) { return b.text; });
  }

  function splitList(s) {
    return str(s).split(/[,、，\n]/).map(str).filter(Boolean);
  }

  // 「ラベル → シーンID」の行を読む
  function parseChoices(s) {
    return str(s).split('\n').map(str).filter(Boolean).map(function (line) {
      var m = line.split(/\s*(?:→|->|⇒|＞|>)\s*/);
      return { label: str(m[0]), next: str(m[1]) };
    });
  }

  function parseScenario(data) {
    var scenes = {}, order = [];
    rowsToObjects(data.scenes).forEach(function (r) {
      var id = r[SCENE_COLUMNS.id];
      if (!id) return;
      var speaker = r[SCENE_COLUMNS.speaker];
      var wait = r[SCENE_COLUMNS.wait] || 'ボタン';
      scenes[id] = {
        id: id,
        speaker: speaker,
        bubbles: parseBubbles(r[SCENE_COLUMNS.text], speaker),
        nightBubbles: parseBubbles(r[SCENE_COLUMNS.nightText], speaker),
        image: r[SCENE_COLUMNS.image],
        wait: wait,
        answers: splitList(r[SCENE_COLUMNS.answers]),
        next: r[SCENE_COLUMNS.next],
        hint: r[SCENE_COLUMNS.hint],
        wrong: r[SCENE_COLUMNS.wrong],
        choices: wait === '選択' ? parseChoices(r[SCENE_COLUMNS.buttons]) : [],
        button: wait === 'ボタン' ? (str(r[SCENE_COLUMNS.buttons]).split('\n')[0] || '次へ') : '',
        nextDay: parseBubbles(r[SCENE_COLUMNS.nextDay], r[SCENE_COLUMNS.nextDaySpeaker] || speaker)
      };
      order.push(id);
    });
    var characters = {};
    rowsToObjects(data.characters).forEach(function (r) {
      if (r['名前']) characters[r['名前']] = { name: r['名前'], icon: r['アイコン画像URL'] || '' };
    });
    var settings = {};
    Object.keys(DEFAULT_SETTINGS).forEach(function (k) { settings[k] = DEFAULT_SETTINGS[k]; });
    rowsToObjects(data.settings).forEach(function (r) {
      if (r['項目'] && r['内容'] !== '') settings[r['項目']] = r['内容'];
    });
    return { scenes: scenes, order: order, characters: characters, settings: settings };
  }

  // 表記ゆれをそろえる：全角半角・カタカナ/ひらがな・大文字小文字・空白や記号
  function normalize(s) {
    s = str(s);
    if (s.normalize) s = s.normalize('NFKC');
    s = s.toLowerCase().replace(/[ァ-ヶ]/g, function (c) {
      return String.fromCharCode(c.charCodeAt(0) - 0x60);
    });
    return s.replace(/[\s、。，．,.!！?？・「」『』（）()\/／:：~〜…\-]/g, '');
  }

  function jstHour(now) { return new Date(now + JST).getUTCHours(); }

  function isNight(scn, now) {
    var h = jstHour(now), a = Number(scn.settings['夜の開始時刻']), b = Number(scn.settings['夜の終了時刻']);
    return a > b ? (h >= a || h < b) : (h >= a && h < b);
  }

  // 翌日の指定時刻（日本時間）
  function nextDayAt(scn, now) {
    var d = new Date(now + JST);
    var hour = Number(scn.settings['翌日メッセージの時刻']) || 10;
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1, hour) - JST;
  }

  function newState(now) {
    return { scene: '', choices: [], startedAt: now, updatedAt: now, finished: false, pending: null };
  }

  function sys(text) { return { speaker: '', text: text }; }

  function quickFor(scene) {
    if (!scene) return [];
    if (scene.wait === 'ボタン') return [scene.button];
    if (scene.wait === '選択') return scene.choices.map(function (c) { return c.label; });
    return [];
  }

  function enter(scn, state, id, now, out) {
    var scene = scn.scenes[id];
    if (!scene) {
      out.push(sys('（シナリオの設定ミス：シーン「' + id + '」が見つかりません）'));
      return null;
    }
    state.scene = id;
    var bubbles = scene.nightBubbles.length && isNight(scn, now) ? scene.nightBubbles : scene.bubbles;
    if (scene.image) out.push({ speaker: scene.speaker, image: scene.image });
    bubbles.forEach(function (b) { out.push({ speaker: b.speaker, text: b.text }); });
    if (scene.wait === '終わり') {
      state.finished = true;
      if (scene.nextDay.length) state.pending = { at: nextDayAt(scn, now), scene: id };
    }
    return scene;
  }

  // 吹き出しが上限を超えたら、あふれた分を最後の吹き出しにまとめる
  function pack(msgs) {
    if (msgs.length <= MAX_BUBBLES) return msgs;
    var head = msgs.slice(0, MAX_BUBBLES - 1);
    var rest = msgs.slice(MAX_BUBBLES - 1).filter(function (m) { return m.text; });
    head.push({ speaker: rest[0] ? rest[0].speaker : '', text: rest.map(function (m) { return m.text; }).join('\n\n') });
    return head;
  }

  /*
   * プレイヤーの入力を処理する
   * input: { type: 'follow' } または { type: 'text', text: '...' }
   * 返り値: { state, messages: [{speaker, text} | {speaker, image}], quickReplies: [ラベル] }
   */
  function handle(scn, state, input, now) {
    var out = [], scene = null;
    var text = input.type === 'text' ? str(input.text) : '';
    var n = normalize(text);
    var restart = input.type === 'follow' || !state || n === normalize(scn.settings['はじめからの合言葉']);

    if (restart) {
      state = newState(now);
      scene = enter(scn, state, scn.settings['最初のシーン'], now, out);
    } else {
      state = JSON.parse(JSON.stringify(state));
      var cur = scn.scenes[state.scene];
      if (state.finished || !cur) {
        out.push(sys(scn.settings['物語が終わったあと']));
        return finish(state, out, [scn.settings['はじめからの合言葉']], now);
      }
      if (n && n === normalize(scn.settings['ヒントの合言葉'])) {
        out.push(cur.hint ? { speaker: cur.speaker, text: cur.hint } : sys(scn.settings['ヒントがないとき']));
        scene = cur;
      } else if (cur.wait === 'ボタン') {
        if (n && n === normalize(cur.button)) scene = enter(scn, state, cur.next, now, out);
        else { out.push(sys(scn.settings['ボタンを待つとき'])); scene = cur; }
      } else if (cur.wait === '答え') {
        var ok = cur.answers.some(function (a) { return normalize(a) === n; });
        if (ok && n) scene = enter(scn, state, cur.next, now, out);
        else { out.push({ speaker: cur.speaker, text: cur.wrong || scn.settings['不正解のとき（共通）'] }); scene = cur; }
      } else if (cur.wait === '選択') {
        var pick = cur.choices.filter(function (c) { return normalize(c.label) === n; })[0];
        if (pick && n) {
          state.choices.push(cur.id + ':' + pick.label);
          scene = enter(scn, state, pick.next, now, out);
        } else { out.push(sys(scn.settings['選択を待つとき'])); scene = cur; }
      }
    }
    return finish(state, out, quickFor(scene), now);
  }

  function finish(state, out, quick, now) {
    state.updatedAt = now;
    return { state: state, messages: pack(out), quickReplies: quick.slice(0, 13) };
  }

  // 翌日メッセージの送信時刻になっていれば、その内容を返す（なければ null）
  function due(scn, state, now) {
    if (!state || !state.pending || now < state.pending.at) return null;
    var scene = scn.scenes[state.pending.scene];
    state = JSON.parse(JSON.stringify(state));
    state.pending = null;
    var msgs = scene ? scene.nextDay.map(function (b) { return { speaker: b.speaker, text: b.text }; }) : [];
    return { state: state, messages: pack(msgs) };
  }

  // シナリオの間違いを探す
  function check(scn) {
    var problems = [];
    var add = function (id, msg) { problems.push('「' + id + '」: ' + msg); };
    if (!scn.scenes[scn.settings['最初のシーン']]) add(scn.settings['最初のシーン'], '最初のシーンが見つかりません');
    scn.order.forEach(function (id) {
      var s = scn.scenes[id];
      if (WAITS.indexOf(s.wait) < 0) add(id, '待ち方は「' + WAITS.join('・') + '」のどれかにしてください（今は「' + s.wait + '」）');
      if (!s.bubbles.length) add(id, 'メッセージが空です');
      var count = s.bubbles.length + (s.image ? 1 : 0);
      if (count > MAX_BUBBLES) add(id, '吹き出しが' + count + '個あります。LINEは1回に5個までなので、あふれた分は最後の吹き出しにまとめられます');
      [s.bubbles, s.nightBubbles, s.nextDay].forEach(function (bs) {
        bs.forEach(function (b) {
          if (b.speaker && !scn.characters[b.speaker]) add(id, '話し手「' + b.speaker + '」が「登場人物」の表にいません');
        });
      });
      if ((s.wait === 'ボタン' || s.wait === '答え') && !scn.scenes[s.next]) add(id, '次のシーン「' + s.next + '」が見つかりません');
      if (s.wait === '答え' && !s.answers.length) add(id, '正解が空です');
      if (s.wait === 'ボタン' && s.button.length > 20) add(id, 'ボタンの文字は20文字までです');
      if (s.wait === '選択') {
        if (!s.choices.length) add(id, '選択肢がありません（「ラベル → シーンID」の形で書きます）');
        s.choices.forEach(function (c) {
          if (!scn.scenes[c.next]) add(id, '選択肢「' + c.label + '」の行き先「' + c.next + '」が見つかりません');
          if (c.label.length > 20) add(id, '選択肢「' + c.label + '」は20文字までにしてください');
        });
      }
    });
    return problems;
  }

  return {
    parseScenario: parseScenario, handle: handle, due: due, check: check,
    normalize: normalize, isNight: isNight, DEFAULT_SETTINGS: DEFAULT_SETTINGS, SCENE_COLUMNS: SCENE_COLUMNS
  };
})();

if (typeof module !== 'undefined') module.exports = Engine;


/*
 * 南港ラブストーリー 1997 ― 試作シナリオ
 * 「初期設定」を実行すると、この内容がスプレッドシートに書き込まれます。
 * その後の編集はスプレッドシートで行ってください（このファイルを直す必要はありません）。
 */
var SAMPLE_SCENARIO = {
  scenes: [
    ['シーンID', '話し手', 'メッセージ', '夜のメッセージ', '画像URL', '待ち方', '正解', '次のシーン', 'ヒント', '不正解のとき', 'ボタン・選択肢', '翌日メッセージ', '翌日の話し手'],

    ['start', '？？？',
      '突然、ごめんなさい。\n\n' +
      'お願いがあります。\nあの人を、探してください。\n\n' +
      '……今、南港のATCにいますか？',
      '', '', 'ボタン', '', 'ch1', '', '', 'ATCにいます', '', ''],

    ['ch1', '？？？',
      'よかった。\n信じてもらえないかもしれないけど、聞いてください。\n\n' +
      '私は30年前の恋を、まだ終わらせられずにいます。\n1997年。あの人がいなくなる前に残してくれたのは、ポケベルのメッセージだけでした。\n\n' +
      '『14106』\n\n' +
      'この数字の意味、わかりますか？\n答えを、ここに送ってください。',
      '', '', '答え', 'あいしてる、愛してる、あいしてます、愛してます、iloveyou、アイラブユー', 'ch2',
      '数字を「音」で読んでみてください。1は英語で「アイ」、4は「し」、10は「て（ん）」……6は？',
      '……ちがう気がします。あの頃は、みんな数字の読み方で気持ちを伝えていたんです。', '', '', ''],

    ['ch2', '？？？',
      '「あいしてる」……そうでした。\n数字の読み方で言葉をつくる、あの頃の暗号です。\n\n' +
      'あの人とは、いつも海辺のベンチで待ち合わせをしていました。\n最後の約束の日は、サンタクロースが来る前の夜。\n\n' +
      '海の見えるベンチまで行ってみてください。\nそして、約束の日付を数字4桁で教えてください。',
      '', '', '答え', '1224、12月24日、クリスマスイブ、イブ', 'ch3',
      'サンタクロースが来るのは、12月25日の朝です。その「前の夜」は？',
      'その日じゃないと思います。あの日は、街じゅうが少しだけ浮かれていました。', '', '', ''],

    ['ch3', '？？？',
      '1997年12月24日。\n\n' +
      '私はそのベンチで、夕日が沈んで、夜になるまで待ちました。\nでも、あの人は来なかった。\n\n' +
      '次は、ATCの長い通路へ行ってみてください。\nあの人がよく、窓から船を眺めていた場所です。',
      '', '', 'ボタン', '', 'ch4', '', '', '通路に着いた', '', ''],

    ['ch4', '？？？',
      '通路のどこかに、古い封筒が落ちていませんか？\n……開けてみてください。\n\n' +
      '【ワタル（1997）】ミナへ\nあなたに会えた夏のことを、ずっと覚えています。\nしずかな海を見るたび、あなたの笑った顔を思い出す。\nたとえ船が遅れても、必ずあのベンチへ行きます。\nワタル\n\n' +
      'その手紙に、あの人が本当に伝えたかった言葉が隠れている気がします。\nひらがな3文字で、教えてください。',
      '', '', '答え', 'あした、明日', 'ch5',
      '「ミナへ」と「ワタル」のあいだの、それぞれの行の最初の文字だけを、上から読んでみてください。',
      '……ほかに、何か隠れていませんか？', '', '', ''],

    ['ch5', '？？？',
      '「あした」……？\n\n' +
      '船が遅れて……あの人は、次の日にあのベンチへ来ていた……？\n私は、待つのをやめてしまったのに。\n\n' +
      '海のほうを見てください。\nもうすぐ夕日が沈みます。あの日と、同じ色の空です。',
      '「あした」……？\n\n' +
      '船が遅れて……あの人は、次の日にあのベンチへ来ていた……？\n私は、待つのをやめてしまったのに。\n\n' +
      '海のほうを見てください。\nもう、すっかり暗くなりましたね。あの日、私が帰ったのも、ちょうどこんな時間でした。',
      '', 'ボタン', '', 'ch6', '', '', '海を見た', '', ''],

    ['ch6', '？？？',
      'あの人は手紙を、ここにいた誰かに預けたそうです。\n「必ず届けてくれる人に」って。\n\n' +
      '……不思議ですね。\nあなたと話していると、なぜか、その人のことを思い出すんです。\n\n' +
      '【ミナ】名乗るのが遅れました。\n私は、ミナです。\n\n' +
      '【ミナ】その手紙を、どうしますか？',
      '', '', '選択', '', '', '', '', 'ミナに手紙を渡す → end_a\n手紙を海に返す → end_b', '', ''],

    ['end_a', 'ミナ',
      '……読みました。\n\n' +
      'いちばん下に、小さく書いてありました。\n「イブに会えなかったら、次の日も、その次の日も待っています」\n\n' +
      '30年も、すれ違っていたんですね。\n封筒に、神戸の住所がありました。今さらかもしれないけど……会いに行ってみます。\n\n' +
      'あなたが届けてくれた。\n本当に、ありがとう。\n\n' +
      '【南港ラブストーリー】― END「まだ、あなたを待っている。」―',
      '', '', '終わり', '', '', '', '', '',
      'おはようございます。ミナです。\n\n' +
      '今、神戸行きの船に乗っています。\n30年ぶりに、心臓がうるさいです。\n\n' +
      'あなたにも、まだ届けていない言葉はありませんか？\n……届くうちに、届けてくださいね。',
      'ミナ'],

    ['end_b', 'ミナ',
      '……そうですね。\n\n' +
      '届かなかったから、ずっと大切だったのかもしれません。\n\n' +
      'あの人は、ちゃんと来てくれていた。\nそれがわかっただけで、もう十分です。\n\n' +
      'ありがとう。\nあなたに会えて、よかった。\n\n' +
      '【南港ラブストーリー】― END「あの日、南港で。」―',
      '', '', '終わり', '', '', '', '', '',
      '昨日は、ありがとうございました。ミナです。\n\n' +
      '30年ぶりに、海の夢を見ずに眠れました。\n\n' +
      '今年のイブは、あのベンチには行きません。\nそのかわり、どこかであなたが、大切な人と笑っていますように。',
      'ミナ']
  ],

  characters: [
    ['名前', 'アイコン画像URL', 'メモ'],
    ['？？？', '', '正体はミナ。最後まで名前を明かさない'],
    ['ミナ', '', '1997年に22歳。ATCのお店で働いていた。2027年は52歳'],
    ['ワタル（1997）', '', '1997年に25歳。船の仕事で南港を離れた。手紙の差出人'],
    ['南港ラブストーリー', '', 'エンディング名などを出す語り手']
  ],

  settings: [
    ['項目', '内容', '説明'],
    ['最初のシーン', 'start', '友だち追加したとき・「はじめから」と送ったときに始まるシーン'],
    ['夜の開始時刻', '17', 'この時刻（日本時間）から「夜のメッセージ」を使う'],
    ['夜の終了時刻', '5', 'この時刻（日本時間）で夜が終わる'],
    ['翌日メッセージの時刻', '10', 'エンディングの翌日、この時刻ごろに「翌日メッセージ」が届く'],
    ['ヒントの合言葉', 'ヒント', 'プレイヤーがこれを送るとヒントを返す'],
    ['はじめからの合言葉', 'はじめから', 'プレイヤーがこれを送ると最初からやり直す'],
    ['ヒントがないとき', '今は、ヒントはありません。', ''],
    ['不正解のとき（共通）', '……ちがうみたいです。もう一度、考えてみてもらえますか。', 'シーンに「不正解のとき」がないときに使う'],
    ['ボタンを待つとき', '準備ができたら、下のボタンを押してください。', ''],
    ['選択を待つとき', '下の選択肢から、ひとつ選んでください。', ''],
    ['物語が終わったあと', 'この物語は、もう終わりました。もう一度はじめから体験するときは「はじめから」と送ってください。', '']
  ]
};

if (typeof module !== 'undefined') module.exports = SAMPLE_SCENARIO;


/*
 * 南港ラブストーリー LINE Bot（Google Apps Script 用）
 * スプレッドシートのシナリオを読み、LINE のメッセージに返信します。
 */
var SHEET = { scenes: 'シーン', characters: '登場人物', settings: '設定', players: 'プレイヤー' };
var PLAYER_HEADERS = ['ユーザーID', '今のシーン', '選んだ選択肢', '始めた日時', '最後の操作', '翌日メッセージ予定', '状態（触らないでください）'];

// ===== スプレッドシートのメニュー =====
function onOpen() {
  SpreadsheetApp.getUi().createMenu('南港ラブストーリー')
    .addItem('① 初期設定（最初に1回だけ）', 'setup')
    .addItem('② LINEのトークンを登録', 'setToken')
    .addSeparator()
    .addItem('シナリオをチェック', 'checkScenario')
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
  var waits = SpreadsheetApp.newDataValidation().requireValueInList(['ボタン', '答え', '選択', '終わり'], true).build();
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
  var problems = Engine.check(loadScenario_());
  SpreadsheetApp.getUi().alert(
    problems.length ? '見直したほうがよい点（' + problems.length + '件）' : '問題は見つかりませんでした',
    problems.length ? problems.join('\n') : 'シナリオはこのまま動かせます。',
    SpreadsheetApp.getUi().ButtonSet.OK);
}

function clearPlayers() {
  var ui = SpreadsheetApp.getUi();
  if (ui.alert('確認', 'プレイヤー全員の進行状況を消します。よろしいですか？', ui.ButtonSet.YES_NO) !== ui.Button.YES) return;
  var sh = SpreadsheetApp.getActive().getSheetByName(SHEET.players);
  if (sh && sh.getLastRow() > 1) sh.deleteRows(2, sh.getLastRow() - 1);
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
      else if (ev.type === 'message' && ev.message.type !== 'sticker') input = { type: 'text', text: '' };
      else return;
      try {
        var player = loadPlayer_(userId);
        var res = Engine.handle(scn, player.state, input, Date.now());
        savePlayer_(userId, player.row, res.state);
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
      if (res.messages.length) callLine_('push', { to: r[0], messages: toLine_(scn, res.messages, []) });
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
  if (row) sh.getRange(row, 1, 1, values[0].length).setValues(values);
  else sh.appendRow(values[0]);
}

// ===== LINE への送信 =====
function toLine_(scn, msgs, quick) {
  var out = msgs.map(function (m) {
    var msg = m.image
      ? { type: 'image', originalContentUrl: m.image, previewImageUrl: m.image }
      : { type: 'text', text: String(m.text).slice(0, 5000) };
    if (m.speaker) {
      var c = scn.characters[m.speaker];
      msg.sender = { name: m.speaker.slice(0, 20) };
      if (c && /^https:\/\//.test(c.icon)) msg.sender.iconUrl = c.icon;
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
