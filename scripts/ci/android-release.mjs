import { createHash } from 'node:crypto';
import { appendFile } from 'node:fs/promises';

const endpoint = 'https://wallet.kaida.sbs/api/v1/app-updates/android';
const versionNamePattern = /^(\d+)\.(\d+)\.(\d+)-debug$/;

async function get(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`更新服务返回 HTTP ${response.status}`);
  return response;
}

const [operation, code, name, hash, size] = process.argv.slice(2);
const { release } = await (await get(endpoint)).json();

if (operation === 'next') {
  const base = versionNamePattern.exec(release?.versionName);
  const currentCode = release?.versionCode;
  if (!base || !Number.isSafeInteger(currentCode) || currentCode < 1 || currentCode >= 2_100_000_000) {
    throw new Error('线上 Debug 版本号无效');
  }
  const [, major, minor, patch] = base;
  // 内测已分发至 42（2.4.28），正式更新必须能覆盖所有内测版本。
  const nextCode = Math.max(currentCode + 1, 43);
  const candidate = Math.max(Number(patch) + 1, major === '2' && minor === '4' ? 29 : 0);
  if (!Number.isSafeInteger(candidate)) throw new Error('线上 Debug 版本名无效');
  await appendFile(process.env.GITHUB_OUTPUT, `code=${nextCode}\nname=${major}.${minor}.${candidate}-debug\n`);
} else if (operation === 'verify') {
  if (release?.versionCode !== Number(code) || release.versionName !== name ||
      release.sha256 !== hash || release.size !== Number(size)) {
    throw new Error('线上版本清单与构建结果不一致');
  }
  const apk = Buffer.from(await (await get(`${endpoint}/${code}.apk`)).arrayBuffer());
  if (apk.length !== release.size || createHash('sha256').update(apk).digest('hex') !== hash) {
    throw new Error('公网安装包校验失败');
  }
  console.log(`已验证 ${release.versionName}（${release.versionCode}）与公网安装包`);
} else {
  throw new Error('未知的发布操作');
}
