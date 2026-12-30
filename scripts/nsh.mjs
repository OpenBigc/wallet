import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, copyFileSync } from 'node:fs';
import { resolve } from 'node:path';

const version = '0.11.1';
const dir = resolve(`.tools/nsh-${version}`);
const windows = process.platform === 'win32';
const cli = resolve(dir, windows ? 'bin/nsh.exe' : 'bin/nsh');
const aar = resolve(dir, 'nsh.aar');
const run = (cmd, args) => execFileSync(cmd, args, { stdio: 'inherit' });
function check(path, digest) {
  if (createHash('sha256').update(readFileSync(path)).digest('hex') !== digest) throw Error(`校验失败：${path}`);
}
function install(asset, hash, file) {
  const archive = resolve(dir, asset);
  run('curl', ['-fsSL', '--retry', '3', `https://github.com/longbridge/nsh/releases/download/v${version}/${asset}`, '-o', archive]);
  check(archive, hash);
  if (windows || asset.endsWith('.tar.gz')) run('tar', ['-xf', archive, '-C', dir, file]);
  else run('unzip', ['-oq', archive, file, '-d', dir]);
  rmSync(archive);
}
mkdirSync(dir, { recursive: true });
if (!existsSync(cli)) {
  if (process.arch !== 'x64' || !['win32', 'linux'].includes(process.platform)) throw Error('构建机需 Windows 或 Linux x64');
  if (windows) install('nsh-windows-x86_64.zip', '1fd76c6694523373cdcc0e7fdc9c9c18d3e8d4e8bd88e7c925d0a51134435be6', 'nsh/bin/nsh.exe');
  else install('nsh-linux-x86_64.tar.gz', '2458511b198e31e2c561a5ca4ac34bc84d0f4bcf3359eff6980d3c23385087b5', 'nsh/bin/nsh');
  mkdirSync(resolve(dir, 'bin'), { recursive: true });
  copyFileSync(resolve(dir, windows ? 'nsh/bin/nsh.exe' : 'nsh/bin/nsh'), cli);
}
if (!existsSync(aar)) {
  install('nsh-embed-android.zip', '9102f125ad1effbe613f8ba07bb566d066819c179c7f1775907211337ca4e2c8', 'nsh-embed-android/nsh.aar');
  copyFileSync(resolve(dir, 'nsh-embed-android/nsh.aar'), aar);
}
check(aar, '627bfdf9ad89263e30b08ebba48746d41b2d9ca1fb6eb99761e217f63fa0cbe6');
const args = process.argv.slice(2);
if (args[0] === 'build') {
  const out = 'dist/android/nsh';
  rmSync(out, { recursive: true, force: true });
  run(cli, ['build', 'App.tsx', '--release', '--out', out]);
  run(cli, ['check']);
  for (const name of ['bundle.js', 'bundle.js.map']) rmSync(`${out}/${name}`, { force: true });
} else run(cli, args);
