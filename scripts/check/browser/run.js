// 在这台机器上同时开几个盒子，每个跑一项；日志按项分组打印，结果文件放 out/<项名>/。
const { spawn } = require('child_process'), fs = require('fs');
const tasks = JSON.parse(process.env.TASKS), W = process.cwd();
Promise.all(tasks.map((t, i) => new Promise((done) => {
  const dir = `${W}/out/${t.name}`; fs.mkdirSync(dir, { recursive: true });
  const log = fs.createWriteStream(`${dir}/log.txt`), env = { OUT: '/out', LIMIT_MS: process.env.LIMIT_MS || '840000', ...t.env };
  const p = spawn('docker', ['run', '--rm', '--init', '--shm-size=1g', '--add-host', 'panel.test:127.0.0.1', '--name', 'box' + i, '-v', `${W}:/w:ro`, '-v', `${W}/bin:/bin-nlx:ro`, '-v', `${dir}:/out`, ...Object.entries(env).flatMap(([k, v]) => ['-e', `${k}=${v}`]), 'box', 'bash', '/w/scripts/check/browser/box.sh']);
  p.stdout.pipe(log, { end: false }); p.stderr.pipe(log, { end: false });
  p.on('close', (c) => { log.end(() => done({ t, c })); });
}))).then((all) => {
  for (const { t, c } of all) { console.log(`::group::${t.name}（退出码 ${c}）`); process.stdout.write(fs.readFileSync(`${W}/out/${t.name}/log.txt`, 'utf8')); if (c) console.log(`FOUND [脚本] 盒子没跑完，退出码 ${c}`); console.log('::endgroup::'); }
});
