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
