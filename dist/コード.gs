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
  var WAITS = ['ボタン', '答え', '選択', '入力', '声', '終わり'];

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
    '入力を待つとき': '文字で送ってください。',
    '声を待つとき': 'ボイスメッセージで送ってください。話すのが難しいときは、文字でも大丈夫です。',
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
      b = b.replace(/^[ \t\n]+|\s+$/g, ''); // 行頭の全角スペースは表のそろえに使うので残す
      var speaker = defaultSpeaker;
      var m = b.match(/^【([^】]+)】\s*/);
      if (m) { speaker = m[1].trim(); b = b.slice(m[0].length); }
      // ［音声 9秒］URL（2行目からは字幕）／［効果音 2秒］URL
      // ［音声 9秒 V01］のように、最後に目印（番号）を付けてもよい
      var a = b.match(/^［(音声|効果音)\s*(\d+(?:\.\d+)?)\s*秒(?:[ 　]+([A-Za-z0-9_]+))?\s*］[ \t　]*(https?:\/\/\S+)?\s*/);
      if (a) {
        var audio = { kind: a[1], sec: Number(a[2]), url: a[4] || '' };
        if (a[3]) audio.id = a[3];
        return { speaker: speaker, text: b.slice(a[0].length), audio: audio };
      }
      // ［画像 q1_memo.jpg］URL（2行目からは、画像がまだ無いときに代わりに送る文字）
      var g = b.match(/^［画像\s*([^］]*)］[ \t　]*(https?:\/\/\S+)?\s*/);
      if (g) {
        return { speaker: speaker, text: b.slice(g[0].length), img: { name: g[1].trim(), url: g[2] || '' } };
      }
      return { speaker: speaker, text: b };
    }).filter(function (b) { return b.text || b.audio || b.img; });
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

  // 不正解のとき：「答え → 返事」の行は、その答えのときだけの返事。それ以外の行はふだんの返事
  function parseWrong(s) {
    var special = {}, plain = [];
    str(s).replace(/\r\n?/g, '\n').split('\n').forEach(function (line) {
      var i = line.indexOf('→');
      if (i > 0) special[normalize(line.slice(0, i))] = str(line.slice(i + 1));
      else plain.push(line);
    });
    return { text: str(plain.join('\n')), special: special };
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
        wrong: parseWrong(r[SCENE_COLUMNS.wrong]),
        variable: wait === '入力' ? (splitList(r[SCENE_COLUMNS.answers])[0] || '名前') : wait === '声' ? (splitList(r[SCENE_COLUMNS.answers])[0] || '声') : '',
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
    }).replace(/[ぁぃぅぇぉっゃゅょゎ]/g, function (c) {
      return String.fromCharCode(c.charCodeAt(0) + 1); // 小さい字を大きい字に（っ→つ など）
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
    return { scene: '', choices: [], vars: {}, startedAt: now, updatedAt: now, finished: false, pending: null };
  }

  function sys(text) { return { speaker: '', text: text }; }

  // {名前} のような書き方を、プレイヤーが入力した内容に置き換える
  function fill(text, state) {
    var vars = (state && state.vars) || {};
    return String(text).replace(/\{([^{}]+)\}/g, function (m, k) { return vars[k] || 'あなた'; });
  }
  function say(state, speaker, text) { return { speaker: speaker, text: fill(text, state) }; }
  function sayBubble(state, b) {
    var m = say(state, b.speaker, b.text);
    if (b.audio) m.audio = b.audio;
    if (b.img) m.img = b.img;
    return m;
  }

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
    bubbles.forEach(function (b) { out.push(sayBubble(state, b)); });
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
      if (!state.vars) state.vars = {};
      if (state.finished || !cur) {
        var after = str(scn.settings['物語が終わったあと']).split('\n').map(str).filter(Boolean);
        out.push(sys(after[Math.floor(Math.random() * after.length)] || ''));
        return finish(state, out, [scn.settings['はじめからの合言葉']], now);
      }
      if (n && n === normalize(scn.settings['ヒントの合言葉'])) {
        out.push(cur.hint ? say(state, cur.speaker, cur.hint) : sys(scn.settings['ヒントがないとき']));
        scene = cur;
      } else if (cur.wait === 'ボタン') {
        if (n && n === normalize(cur.button)) scene = enter(scn, state, cur.next, now, out);
        else { out.push(sys(scn.settings['ボタンを待つとき'])); scene = cur; }
      } else if (cur.wait === '答え') {
        var ok = cur.answers.some(function (a) { return normalize(a) === n; });
        if (ok && n) scene = enter(scn, state, cur.next, now, out);
        else { out.push(say(state, cur.speaker, cur.wrong.special[n] || cur.wrong.text || scn.settings['不正解のとき（共通）'])); scene = cur; }
      } else if (cur.wait === '入力') {
        if (n) {
          state.vars[cur.variable] = text.slice(0, 12);
          scene = enter(scn, state, cur.next, now, out);
        } else { out.push(sys(scn.settings['入力を待つとき'])); scene = cur; }
      } else if (cur.wait === '声') {
        // ボイスメッセージを待つ（文字でも進める）。{変数名}＝内容、{変数名の種類}＝「声」か「言葉」
        if (input.type === 'audio') {
          state.vars[cur.variable] = '（声 ' + Math.max(1, Math.round((input.duration || 0) / 1000)) + '秒）';
          state.vars[cur.variable + 'の種類'] = '声';
          scene = enter(scn, state, cur.next, now, out);
        } else if (n) {
          state.vars[cur.variable] = text.slice(0, 200);
          state.vars[cur.variable + 'の種類'] = '言葉';
          scene = enter(scn, state, cur.next, now, out);
        } else { out.push(sys(scn.settings['声を待つとき'])); scene = cur; }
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
    var msgs = scene ? scene.nextDay.map(function (b) { return sayBubble(state, b); }) : [];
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
      if ((s.wait === 'ボタン' || s.wait === '答え' || s.wait === '入力' || s.wait === '声') && !scn.scenes[s.next]) add(id, '次のシーン「' + s.next + '」が見つかりません');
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

  // Dropbox の共有リンクを、LINE が直接読み込めるURLに変える
  //   https://www.dropbox.com/scl/fi/xxx/a.m4a?rlkey=yyy&dl=0
  //   → https://dl.dropboxusercontent.com/scl/fi/xxx/a.m4a?rlkey=yyy
  function directUrl(u) {
    u = str(u);
    var m = u.match(/^https:\/\/(?:www\.)?dropbox\.com(\/[^?#]*)(\?[^#]*)?/);
    if (!m) return u;
    var q = (m[2] || '').replace(/^\?/, '').split('&').filter(function (p) {
      return p && !/^(dl|raw)=/.test(p);
    });
    return 'https://dl.dropboxusercontent.com' + m[1] + (q.length ? '?' + q.join('&') : '');
  }

  // まだファイルが用意されていない音声の一覧
  function missingAudio(scn) {
    var list = [];
    scn.order.forEach(function (id) {
      var s = scn.scenes[id];
      [s.bubbles, s.nightBubbles, s.nextDay].forEach(function (bs) {
        bs.forEach(function (b) {
          if (b.audio && !b.audio.url) list.push('「' + id + '」の' + b.audio.kind + (b.audio.id ? ' ' + b.audio.id : '') + '（' + b.audio.sec + '秒）：' + (b.text.split('\n')[0] || ''));
          if (b.img && !b.img.url) list.push('「' + id + '」の画像：' + (b.img.name || (b.text.split('\n')[0] || '')));
        });
      });
    });
    return list.filter(function (x, i) { return list.indexOf(x) === i; });
  }

  return {
    parseScenario: parseScenario, handle: handle, due: due, check: check, missingAudio: missingAudio, directUrl: directUrl,
    normalize: normalize, isNight: isNight, DEFAULT_SETTINGS: DEFAULT_SETTINGS, SCENE_COLUMNS: SCENE_COLUMNS
  };
})();

if (typeof module !== 'undefined') module.exports = Engine;


/*
 * 南港ラブストーリー 1997 ― 試作シナリオ（第3版・標準語）
 * 「初期設定」を実行すると、この内容がスプレッドシートに書き込まれます。
 * その後の編集はスプレッドシートで行ってください（このファイルを直す必要はありません）。
 *
 * 時を越えるルール
 *  - 平成9年（1997年）と令和9年（2027年）。「9年」が重なる年だけ、ATCで回線がつながる
 *  - プレイヤーは、アキラとカオルの子ども（本人も、1997年の二人も、それを知らない）。この夏、母（カオル）を亡くしている
 *  - つながる先は、いつも1997年8月31日（日）の夕方
 *  - 2027年から送った言葉は、1997年に「逆さまに」届く（夕方の海が鏡になり、映ったものは逆さまになるから）
 */
var SAMPLE_SCENARIO = {
  scenes: [
    ['シーンID', '話し手', 'メッセージ', '夜のメッセージ', '画像URL', '待ち方', '正解', '次のシーン', 'ヒント', '不正解のとき', 'ボタン・選択肢', '翌日メッセージ', '翌日の話し手'],

    // ── はじまり ──
    ['intro', '南港ラブストーリー',
      'ようこそ。\nこの物語は、LINEで遊ぶ「参加型のラジオドラマ」です。\nできればイヤホンをつけて、まずはこの音から聞いてください。\n\n' +
      '［音声 151秒 OP01］\n（オープニング　約2分半）\nこれは、少しだけ未来の話で、ちょっと、遠い話。どうでもいいことだけれど、大切なことかもしれない。それは、君が決めること。\n令和9年、夏の終わり。ATC。\n夕方のこの海は、ときどき鏡になる。平成9年と令和9年、同じ数字が向かい合う年だけ、鏡の向こうとこちらがつながる。\n——30年前。1997年8月31日、日曜日の夕方へ。\n\n' +
      '聞き終わったら、下のボタンを押してください。',
      '', '', 'ボタン', '', 'start', '', '', '物語をはじめる', '', ''],

    ['start', '？？？',
      '【2027年 南港】［音声 21秒 V29］\n令和9年、夏の終わり。この夏、あなたは、母を見送った。\n母がよく話していた、ATCの夕日を、見に来た。\nポケットには、母がずっと持っていた、小さな鍵。\n\n' +
      '［効果音 2秒 SE01］\nポケベルの受信音（ピピピッ、ピピピッ）\n\n' +
      '0840\n\n' +
      '［音声 9秒 V10］\n……あれ。届いてる？\nここ、圏外のはずなのに。見たことない画面になってる。\n\n' +
      'ねえ、誰？ どこにいるの？',
      '', '', 'ボタン', '', 'year', '', '', 'ATCにいる', '', ''],

    ['year', '？？？',
      'ATC？ こっちもATCだよ。海側の入口の前。\n\n' +
      '……ねえ、そっちは今、何年？',
      '', '', 'ボタン', '', 'name', '', '', '2027年（令和9年）', '', ''],

    ['name', '？？？',
      'にせん、にじゅうなな……れいわ、9年？\nこっちは平成9年。1997年の8月31日、日曜日。\n\n' +
      '［音声 3秒 V11］\n……30年後の人なの……？\n\n' +
      'だめだ、頭が追いつかない。\nとりあえず、名前を教えて。呼び名でいいよ。',
      '', '', '入力', '名前', 'q1', '', '', '', '', ''],

    // ── 第1問　ATC入口：数字のあいさつ ──
    ['q1', 'カオル（1997）',
      '{名前}、だね。……いい名前。\nカオルです。よろしく。\n\n' +
      '本当に30年後の人なら、これ、読めるかな。\nアキラが書いてくれたメモ、まだ持ってるの。\n\n' +
      '［画像 q1_memo.jpg］\n（アキラのメモ）\n0840 → おはよう\n3341 → さみしい\n724106 → なにしてる\n\n' +
      '付き合う前の晩、アキラからポケベルに来たのが、これ。\n『14106』\n\n' +
      '「1」だけ、読み方がちょっと特別なの。\nなんて書いてあるか、送って。',
      '', '', '答え', 'あいしてる、愛してる、あいしてます、愛してます', 'q1_ok',
      '「724106」の「4106」は、なんて読んだ？\n残った「1」は、英語で「わたし」を表す字の形。',
      '……違うと思う。数字の読み方で、言葉になるはずなの。\nいしてる → 惜しい！「1」は英語で読んでみて。', '', '', ''],

    ['q1_ok', 'カオル（1997）',
      '……今、画面に「るてしいあ」って出た。\n\n' +
      '［音声 8秒 V12］\n逆さまだ。\nそっちからの言葉は、後ろから届くんだね。……覚えておこう。\n\n' +
      '……でも、ちゃんと読めた。あいしてる。\nあの晩のこと、思い出しちゃった。',
      '', '', 'ボタン', '', 'kaiso1', '', '', 'どんな晩？', '', ''],

    // ── 回想1　付き合う前の晩 ──
    ['kaiso1', '南港ラブストーリー',
      '――回想　1997年5月23日　夜　ATCの海辺のデッキ――\n\n' +
      '［音声 30秒 R01］\n（回想のドラマ）\nアキラ「……ポケベル、持ってるよな。」\nカオル「持ってるけど。なに、急に。」\nアキラ「口で言うの、苦手なんだ。……帰ったら、数字で送る。……読めなかったら、それでいい。」\nカオル「……なにそれ。」\n\n' +
      '【カオル（1997）】その夜、ポケベルに届いたのが『14106』。\n読めた瞬間、ひとりで、声を出して笑っちゃった。',
      '', '', 'ボタン', '', 'q2', '', '', 'うん', '', ''],

    // ── 第2問　長い通路：百日目 ──
    ['q2', 'カオル（1997）',
      'アキラね、プリクラを撮るたびに、落書きで「付き合って何日目か」を書くの。\n7月1日のプリクラには「39」。\n日数は、毎日1ずつ増えていく。\n\n' +
      '今日、8月31日に撮るはずだったプリクラには、なんて書かれるはずだった？\n長い通路を歩きながら、考えてみて。',
      '', '', '答え', '100、百、100日、百日、100日目、百日目', 'q2_ok',
      '7月1日から8月31日まで、何日ある？ 7月は31日まであるよ。',
      '……そんなものだったかな。7月は31日まであるの、忘れてない？\n99 → 惜しい。7月は31日まであるよ。\n101 → 数え方が、1つずれてるかも。7月1日が39日目だよ。\n61 → それは7月1日から今日までの日数だね。39に足してみて。', '', '', ''],

    ['q2_ok', 'カオル（1997）',
      '［音声 13秒 V13］\n「001」……あ、逆さまか。100。\n今日、100日目だったんだ。\nアキラ、「100日目に渡したいものがある」って言ってた……。\n\n' +
      'でも、一週間前から、アキラとは会ってない。\n\n' +
      '夏のあいだ、アキラ、ずっと何か言いたそうだった。\n一週間前の夜、やっと話してくれたの。……聞いてくれる？',
      '', '', 'ボタン', '', 'kaiso2', '', '', '聞かせて', '', ''],

    // ── 回想2　一週間前の夜 ──
    ['kaiso2', '南港ラブストーリー',
      '――回想　1997年8月24日　夜　フェリーの灯りが見える道――\n\n' +
      '［音声 56秒 R02］\n（回想のドラマ）\nアキラ（心の声）「言わなきゃ。夏が終わる前に。……でも、ここでの暮らしも、仕事も、全部置いて、ついてきてくれなんて。そんなこと、言っていいのか。」\nカオル「ねえ、どうしたの。今日、ずっと黙ってる。」\nアキラ「……親父の船を、継ぐことになった。夏が終わったら、島に帰る。」\nカオル「えっ……？」\nアキラ「ずっと、言えなかった。……夏だけで、終わらせるつもりなんて、なかったから。」\nアキラ「31日の、夜の船で行くんだ。」\nアキラ「……一緒に、来てくれないか。」\n\n' +
      '【カオル（1997）】……返事、できなかった。\nアキラが、夏のあいだずっと黙っていた理由も、あのとき、やっとわかったのに。\nそれきり。',
      '', '', 'ボタン', '', 'q3', '', '', 'うん', '', ''],

    // ── 第3問　海が見える窓辺：出さなかったはがき ──
    ['q3', 'カオル（1997）',
      'カバンに、出さなかったFMのリクエストはがきが入ったままだった。\n\n' +
      '［画像 q3_postcard.jpg］\n【本文】\nいつも夜中に聴いてます。\nかぞえたら もうすぐ百日です。\nなつが終わると、あの人は遠くへ。\nいっしょに来てと言われたけど\nでも、返事ができませんでした。\n【リクエスト曲：ふたりで聴いた夏の曲】\n\n' +
      '本当に言いたかったこと、わたし、ここに書いたつもりなの。\n海の見える窓のところで、読んでみて。',
      '', '', '答え', 'いかないで、行かないで', 'q4a',
      'はがきの本文の、各行のいちばん最初の字だけを、タテに読んでみて。',
      '……そう読めるかな。はがきの、行のはじめのほうを見てみて。', '', '', ''],

    ['q4a', 'カオル（1997）',
      '［音声 8秒 V14］\n「でいなかい」……ああ、そうだ。\n行かないで。本当は、それが言いたかった。\n\n' +
      'でも、もう遅いよ。\n3日前アキラにもらった、使い切ったテレカ。キリで穴があけてあって、マジックで「かえして」って書いてある。\n……返してほしい、ってことだよね。もう終わり。\n\n' +
      'あのとき、アキラ、何か言いかけてた気がする。',
      '', '', 'ボタン', '', 'kaiso3', '', '', '思い出してみて', '', ''],

    // ── 回想3　テレカを渡された日 ──
    ['kaiso3', '南港ラブストーリー',
      '――回想　1997年8月28日　夕方　ATCの公衆電話の前――\n\n' +
      '［音声 29秒 R03］\n（回想のドラマ）\nアキラ「これ。使い切ったやつ。」\nカオル「0度数のテレカなんて、もらって、どうするの。」\nアキラ「穴、あけといた。……かえして、あててみて。」\nカオル「返す？ もらったばっかりなのに。……もういい。」\nアキラ「あ、いや、そういう意味じゃ……」\n\n' +
      '【カオル（1997）】あのとき、わたし、最後まで聞かずに帰っちゃった。\nアキラ、何を言おうとしてたんだろう。',
      '', '', 'ボタン', '', 'q4b', '', '', 'うん', '', ''],

    ['q4b', 'カオル（1997）',
      '{名前}、お願い。\n海辺のデッキのベンチへ行ってみて。アキラとよく座っていた場所。\n（暗かったら、海のそばは気をつけてね）',
      '', '', 'ボタン', '', 'q4', '', '', 'ベンチに着いた', '', ''],

    // ── 第4問　海辺のデッキのベンチ：かえして ──
    ['q4', 'カオル（1997）',
      '［画像 q4_telecard.jpg］\nテレカの穴（○）は、おもてから見ると、こう。\n■■○■○■\n○■■■■■\n■■■○■○\n\n' +
      '【2027年 南港】ベンチの脚元に、色あせた紙切れが挟まっている。テレカと同じ大きさで、鉛筆の字が並んでいる。\n\n' +
      '【2027年 南港】［画像 q4_paper.jpg］\nこゆなうたれ\nみそぬかるひ\nませでけほろ\n\n' +
      'そっちに、何かあった？\nこのテレカを重ねたら、穴から何か読めるかもしれない。読めた字、教えて。',
      '', '', '答え', 'ゆうひまで、夕日まで、夕陽まで', 'q4_ok',
      '「かえして」は「返して」だけじゃない。\nカードを「うら○○して」重ねたら？',
      '……違うみたい。「かえして」って、本当に「返して」なのかな。\nなたみけろ → 「なたみけろ」……？ 意味がわからない。「かえして」って、なんだろう。\nこなひせけ → 回すんじゃなくて、裏返すのかも。\nうれみでほ → 上下じゃなくて、左右に裏返すのかも。\nまゆでうひ → 字はたぶん合ってる。読む順番は、ふつうに横だと思う。', '', '', ''],

    ['q4_ok', 'カオル（1997）',
      '「でまひうゆ」……夕日まで？\n\n' +
      '【2027年 南港】［音声 4秒 V16］\n手の中の紙切れが、すっと消えた。\n\n' +
      '夕日まで……。\nあのベンチ。バレンタインの日も、アキラ、夕日が沈むまで動かなかった。\n付き合いはじめた日のことも、思い出しちゃった。',
      '', '', 'ボタン', '', 'kaiso4', '', '', 'バレンタインの日？', '', ''],

    // ── 回想4　バレンタイン ──
    ['kaiso4', '南港ラブストーリー',
      '――回想　1997年2月14日　夕方　海辺のデッキのベンチ　／　5月24日　付き合って1日目――\n\n' +
      '［音声 62秒 R04］\n（回想のドラマ）\nカオル「はい、これ。」\nアキラ「えっ、俺に！？」\nカオル「義理だからね。……たぶん。」\nアキラ「（ため息）……たぶん、か。」\nカオル「寒いし、もう帰ろうよ。」\nアキラ「……夕日が沈むまで、ここにいる。」\nカオル「……じゃあ、わたしも。」\n――それから3か月。1997年5月24日。――\nカオル「ねえ。昨日の数字、ちゃんと読めたよ。でも、一回くらい、口で言って。」\nアキラ「……好きだ。」\nカオル「……うん。わたしも。……これ、一緒にかけよ。南京錠。」\n（カチリ）\nアキラ「……鍵は？」\nカオル「わたしが持っとく。なくさないように。ずっと。」\n\n' +
      '【カオル（1997）】あの南京錠、デッキの柵に、まだかかってる。鍵は、お守りにしてるの。\n\n' +
      '【2027年 南港】あなたは、ポケットの中の小さな鍵を、握りしめた。',
      '', '', 'ボタン', '', 'q5', '', '', 'うん', '', ''],

    // ── 第5問　公衆電話のあった場所：知らない番号 ──
    ['q5', 'カオル（1997）',
      '{名前}が行ってくれたベンチ、こっちでも見てきた。\n脚に、紙が挟まってた。アキラの字。\n「夕日が沈むまで、ここで待ってる」\n裏に、表が描いてある。\n\n' +
      '［画像 q5_table.jpg］\n　１２３４５\n１アイウエオ\n２カキクケコ\n３サシスセソ\n４タチツテト\n５ナニヌネノ\n６ハヒフヘホ\n７マミムメモ\n８ヤ－ユ－ヨ\n９ラリルレロ\n０ワヲン゛゜\n\n' +
      '今朝6時、知らない番号からポケベルに来た数字。\n間違いだと思って、わたし、消しかけたの。\n『24432503328513』\n……語呂しか読めない。読んで。昔、公衆電話が並んでいたあたりで。',
      '', '', '答え', 'けっこんしよう、結婚しよう', 'q6',
      '2ケタずつ区切って。\n1ケタ目が行（1＝ア行、2＝カ行…）、2ケタ目が段。\nポケベルには、小さい字がないの。',
      '……そうは読めない気がする。表の見方を、ちょっと変えてみて。', '', '', ''],

    // ── 第6問の前　選択：返事 ──
    ['q6', 'カオル（1997）',
      '［音声 8秒 V01］\n……「うよしんこつけ」。……けっこん、しよう。……アキラ……。\n\n' +
      'わたし、別れの合図だと思ってた。\nアキラ、公衆電話から、ずっと……。\n\n' +
      'わたしの電話は圏外だし、テレカはもう0度数。\n電話は、どこからもかけられない。走っても、船に間に合うかわからない。\n\n' +
      '【2027年 南港】［音声 13秒 V17］\nあなたのいる南港は、まだ明るい。\n30年前の8月31日、この時刻。空はもう、マジックアワーの色に染まっていた。\n\n' +
      '{名前}のLINE、アキラのポケベルにつなげられると思う。数字しか出ないけど。\n……なんて返事をしたらいいと思う？',
      '［音声 8秒 V01］\n……「うよしんこつけ」。……けっこん、しよう。……アキラ……。\n\n' +
      'わたし、別れの合図だと思ってた。\nアキラ、公衆電話から、ずっと……。\n\n' +
      'わたしの電話は圏外だし、テレカはもう0度数。\n電話は、どこからもかけられない。走っても、船に間に合うかわからない。\n\n' +
      '【2027年 南港】［音声 12秒 V18］\nあなたの見ている海は、もう暗い。\n30年前の8月31日、この時刻。空はまだ、マジックアワーの中にあった。\n\n' +
      '{名前}のLINE、アキラのポケベルにつなげられると思う。数字しか出ないけど。\n……なんて返事をしたらいいと思う？',
      '', '選択', '', '', '', '', '「一緒に行く」と伝える → q6_go\n「ここで待つ」と伝える → q6_wait', '', ''],

    // ── 第6問（ルートA）　海の突端：あの数字 ──
    ['q6_go', 'カオル（1997）',
      '［音声 7秒 V19］\n……うん。一緒に行く。\n最初にアキラがくれた、あの数字で返す。\n\n' +
      'そのまま、アキラのポケベルに届けて。\nあ、でも、そっちからの言葉は……\n\n' +
      '夕日、もう半分沈んでる。\n……ううん、焦らなくていい。{名前}は、ベンチに座って、ゆっくり打って。',
      '', '', '答え', '60141', 'end_a',
      '第1問で、{名前}の「あいしてる」は、こっちの画面にどう届いた？',
      '……違う。アキラが最初にくれた、あの数字だよ。\n14106 → アキラのポケベルに「60141」って出たって！ 逆だよ！\nあいしてる → ポケベルは数字しか出ないの。あの数字で送って。\nるてしいあ → ポケベルは数字しか出ないの。あの数字で送って。', '', '', ''],

    // ── 第6問（ルートB）　海の突端：まってる ──
    ['q6_wait', 'カオル（1997）',
      '［音声 6秒 V20］\n……うん。行けない。\nでも、終わりにもしたくない。\n\n' +
      '「まってる」って、アキラの表で数字にして送って。\nあ、でも、そっちからの言葉は……\n\n' +
      '夕日、もう半分沈んでる。\n……ううん、焦らなくていい。{名前}は、ベンチに座って、ゆっくり打って。',
      '', '', '答え', '39443417', 'end_b',
      '表で「マ・ツ・テ・ル」を数字にして（小さい「っ」は「ツ」）。\nできた数字を、1ケタずつ、後ろから並べて。',
      '……違うみたい。表で数字にして、届き方も考えてみて。\n71434493 → アキラのポケベルに「39443417」って出たって！ 逆だよ！\n93444371 → ポケベルに「17344439」って出たって……字の順じゃなくて、数字ごと逆さだよ。\nまってる → ポケベルは数字しか出ないの。表で数字にして。', '', '', ''],

    // ── エンディングA ──
    ['end_a', 'カオル（1997）',
      'ポケベルが鳴った。アキラから。\n『14106』\n\n' +
      '［音声 6秒 V21］\n……同じ数字、返してきた。\n今から、桟橋まで走る。\n\n' +
      '［音声 10秒 V22］\n最後に、ひとつだけお願い。\nあなたの声、聞かせてくれない？\n30年後の人の声、一度聞いてみたいの。\n\n' +
      '【南港ラブストーリー】トーク画面のマイクのボタンを押して、カオルに声を送れます。\nもう会えない大切な人に、伝えたかったこと。いま迷っている誰かへの、応援。あなたの言葉で、どうぞ。\n（話すのが難しいときは、文字で送っても大丈夫です）',
      '', '', '声', '声', 'end_a_voice', '', '', '', '', ''],

    ['end_a_voice', 'カオル（1997）',
      '……届いた。\n本当に、30年後に{名前}がいるんだね。\nこの{声の種類}、ずっと覚えておく。\n\n' +
      '{名前}。本当に、ありがとう。\n\n' +
      '［音声 5秒 V25］\n……明日、もう一回だけ、連絡してもいい？',
      '', '', '選択', '', '', '', '', 'うん、待ってる → end_a_fin\nここまでで大丈夫 → end_a_fin_no', '', ''],

    ['end_a_fin', 'カオル（1997）',
      '［音声 6秒 V26］\nありがとう。じゃあ、また明日。\n30年後で。\n\n' +
      '【2027年 南港】［音声 4秒 V27］\n画面の向こうの夕日が、ちょうど沈んだ。\n\n' +
      '【2027年 南港】［効果音 12秒 SE02］\n波の音\n\n' +
      '【南港ラブストーリー】― END「あの日、南港で。」―',
      '', '', '終わり', '', '', '', '', '',
      '{名前}へ\n\n' +
      'お父さんと、海辺のデッキで夕日を見ています。\n30年前にかけた南京錠、まだ残ってたよ。\n\n' +
      'ねえ、言ってなかったけど。\nあなたの名前、30年前の8月31日に、知らない人からもらったの。\nその人の{声の種類}に背中を押されて、お母さん、夜の船に乗った。\n……なんでかな。今日、急に話したくなった。\n\n' +
      '［音声 75秒 E01］\n（エピローグ　30年後の海辺のデッキ）\nカオル「ねえ、見て。南京錠、まだ残ってる。」\nアキラ「……30年、か。」\nカオル「あの日、知らない人が、背中を押してくれなかったら。わたしたち、ここにいなかったね。」\nアキラ「……ああ。」\nカオル「あの子の名前、その人からもらったって、まだ話してないんだよね。」\nアキラ「……そのうち、な。」\nカオル「ほら。マジックアワー、始まるよ。」\n（語り）あなたにも、諦めたくない想いが、あったのかもしれない。それは、そのままでよかったのかもしれないし、よくなかったのかもしれない。でも、その想いを、忘れないで。この空気も。音も。匂いも。あなたの幸せを、祈っている。',
      'カオル'],

    ['end_a_fin_no', 'カオル（1997）',
      '［音声 7秒 V28］\nそっか。……うん、それがいいね。\nじゃあ、ここでさよなら。\n\n' +
      '【2027年 南港】［音声 4秒 V27］\n画面の向こうの夕日が、ちょうど沈んだ。\n\n' +
      '【2027年 南港】［効果音 12秒 SE02］\n波の音\n\n' +
      '【南港ラブストーリー】― END「あの日、南港で。」―',
      '', '', '終わり', '', '', '', '', '', '', ''],

    // ── エンディングB ──
    ['end_b', 'カオル（1997）',
      'ポケベルが鳴った。アキラから。\nアキラの表で読んだら……「かならずかえる」。\n\n' +
      '［音声 6秒 V23］\n船、出ちゃった。\n……でも、ちゃんと届いた。\n\n' +
      '［音声 10秒 V22］\n最後に、ひとつだけお願い。\nあなたの声、聞かせてくれない？\n30年後の人の声、一度聞いてみたいの。\n\n' +
      '【南港ラブストーリー】トーク画面のマイクのボタンを押して、カオルに声を送れます。\nもう会えない大切な人に、伝えたかったこと。いま迷っている誰かへの、応援。あなたの言葉で、どうぞ。\n（話すのが難しいときは、文字で送っても大丈夫です）',
      '', '', '声', '声', 'end_b_voice', '', '', '', '', ''],

    ['end_b_voice', 'カオル（1997）',
      '……届いた。\n本当に、30年後に{名前}がいるんだね。\nこの{声の種類}、ずっと覚えておく。\n\n' +
      '{名前}。ありがとう。\nわたし、こっちで待ってみる。\n\n' +
      '［音声 5秒 V25］\n……明日、もう一回だけ、連絡してもいい？',
      '', '', '選択', '', '', '', '', 'うん、待ってる → end_b_fin\nここまでで大丈夫 → end_b_fin_no', '', ''],

    ['end_b_fin', 'カオル（1997）',
      '［音声 6秒 V26］\nありがとう。じゃあ、また明日。\n30年後で。\n\n' +
      '【2027年 南港】［効果音 12秒 SE02］\n波の音\n\n' +
      '【南港ラブストーリー】― END「まだ、あなたを待っている。」―',
      '', '', '終わり', '', '', '', '', '',
      '母の遺品の箱の底から、古いカセットテープが出てきた。\nラベルには、母の字で「1997.8.31　30年後のあなたへ」。\n\n' +
      '［音声 78秒 E02］\n（エピローグ　1997年8月31日の夜に録られたテープ）\nカオル「30年後の、あなたへ。……聞こえてるかな。今日は、ありがとう。わたし、ここで待ってみることにした。あの人、口で言うの、苦手だから。きっと、数字で、帰ってくる。」\nカオル「ねえ。もし、いつか子どもが生まれたら。……あなたの名前、つけてもいいかな。……なんてね。おやすみ。30年後の、あなた。」\n（語り）あなたにも、諦めたくない想いが、あったのかもしれない。それは、そのままでよかったのかもしれないし、よくなかったのかもしれない。でも、その想いを、忘れないで。この空気も。音も。匂いも。あなたの幸せを、祈っている。\n\n' +
      'テープのケースに、色あせた絵はがきが挟まっていた。\n島の海の写真に、数字だけ。\n「14106」\n裏には、父の字で「必ず帰る」。',
      '2027年 南港'],

    ['end_b_fin_no', 'カオル（1997）',
      '［音声 7秒 V28］\nそっか。……うん、それがいいね。\nじゃあ、ここでさよなら。\n\n' +
      '【南港ラブストーリー】― END「まだ、あなたを待っている。」―',
      '', '', '終わり', '', '', '', '', '', '', '']
  ],

  characters: [
    ['名前', 'アイコン画像URL', 'メモ'],
    ['？？？', '', '最初の送り主。正体は1997年のカオル'],
    ['カオル（1997）', '', '女性。1997年に24歳。ATCのお店で働く。一人称は「わたし」。PHSが2027年のLINEにつながってしまう'],
    ['（アキラ）', '', '男性。1997年に26歳。不器用で、思ったことの半分しか言えない。夏が終わったら島に帰り、父の船を継ぐ。今のトークには直接登場せず、ポケベルの数字で想いを伝える'],
    ['2027年 南港', '', 'プレイヤーのいる2027年の出来事を伝える語り。プレイヤーはアキラとカオルの子どもで、この夏に母を亡くしている（本人は知らない）。エンディングBの翌日メッセージも語る'],
    ['カオル', '', 'エンディングAの翌日に届く、2027年のカオル（未来が変わり、生きている）。プレイヤーの母'],
    ['南港ラブストーリー', '', 'エンディング名などを出す語り手']
  ],

  settings: [
    ['項目', '内容', '説明'],
    ['最初のシーン', 'intro', '友だち追加したとき・「はじめから」と送ったときに始まるシーン'],
    ['夜の開始時刻', '17', 'この時刻（日本時間）から「夜のメッセージ」を使う'],
    ['夜の終了時刻', '5', 'この時刻（日本時間）で夜が終わる'],
    ['翌日メッセージの時刻', '18', 'エンディングの翌日、この時刻ごろに「翌日メッセージ」が届く（夕日の時間に合わせています）'],
    ['ヒントの合言葉', 'ヒント', 'プレイヤーがこれを送るとヒントを返す'],
    ['はじめからの合言葉', 'はじめから', 'プレイヤーがこれを送ると最初からやり直す'],
    ['ヒントがないとき', '今は、ヒントはありません。', ''],
    ['不正解のとき（共通）', '……違うみたい。もう一回、考えてみてくれる？', 'シーンに「不正解のとき」がないときに使う'],
    ['ボタンを待つとき', '準備ができたら、下のボタンを押してください。', ''],
    ['選択を待つとき', '下の選択肢から、ひとつ選んでください。', ''],
    ['入力を待つとき', '文字で送ってください。', ''],
    ['物語が終わったあと', '……（電波が届かないみたい）\nこの番号は、現在使われておりません。\n0840\n……', '物語が終わったあとに話しかけられたとき、この中から1行をランダムに返す。下に「はじめから」のボタンが出る']
  ]
};

if (typeof module !== 'undefined') module.exports = SAMPLE_SCENARIO;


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
