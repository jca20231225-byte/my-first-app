// 配布用ファイルを作る：node build.js
//   dist/コード.gs         … Google Apps Script に貼り付ける1ファイル
//   dist/simulator.html   … ブラウザで遊べる試作版
const fs = require('fs');
const read = f => fs.readFileSync(__dirname + '/src/' + f, 'utf8');
const engine = read('engine.js'), scenario = read('scenario.js');
fs.mkdirSync(__dirname + '/dist', { recursive: true });
fs.writeFileSync(__dirname + '/dist/コード.gs',
  '// このファイルは build.js で自動生成されています。中身をすべてコピーして Apps Script に貼り付けてください。\n\n' +
  [engine, scenario, read('gas.js')].join('\n\n'));
const html = read('simulator.template.html')
  .replace('/*ENGINE*/', () => engine).replace('/*SCENARIO*/', () => scenario);
fs.writeFileSync(__dirname + '/dist/simulator.html', html);
// 仮の声のファイルも試作版の横に置く
fs.mkdirSync(__dirname + '/dist/voice', { recursive: true });
// （LINE 用は m4a。ブラウザ版は mp3 に変換して置く）
const { execFileSync } = require('child_process');
for (const f of fs.readdirSync(__dirname + '/assets/voice').filter(f => f.endsWith('.m4a'))) {
  const out = __dirname + '/dist/voice/' + f.replace(/\.m4a$/, '.mp3');
  if (!fs.existsSync(out)) execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', __dirname + '/assets/voice/' + f, '-c:a', 'libmp3lame', '-b:a', '96k', out]);
}
// 画像も試作版の横に置く
fs.mkdirSync(__dirname + '/dist/images', { recursive: true });
for (const f of fs.readdirSync(__dirname + '/assets/images')) fs.copyFileSync(__dirname + '/assets/images/' + f, __dirname + '/dist/images/' + f);
console.log('dist/ を作成しました');
