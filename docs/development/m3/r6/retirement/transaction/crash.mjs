// FAMS R6a 回执丢失注入：仅限 /tmp/target（/ 为 tmpfs）的隔离 Node 子进程内使用。
// 命中规则：dest 在作用域内，且 src === dest + '.fams-sc-' + 随机UUID + '.tmp'。
import fs from 'node:fs';

const TMP = /^\.fams-sc-[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}\.tmp$/;
const SCOPES = {
  index: (d) => d === '/tmp/target/frontend/dist/index.html',
  add: (d) => /^\/tmp\/target\/backend\/dist\/.+$/.test(d),
};

export function injectCrash(kind) {
  if (fs.statfsSync('/').type !== 0x01021994 || fs.realpathSync('/tmp/target') !== '/tmp/target')
    throw Error('isolated target required');
  const scope = Object.hasOwn(SCOPES,kind) && SCOPES[kind];
  if (!scope) throw new Error(`injectCrash: 未知 kind "${kind}"（仅支持 index | add）`);
  const orig = { renameSync: fs.renameSync, linkSync: fs.linkSync };
  for (const name of Object.keys(orig)) {
    fs[name] = function (src, dest, ...rest) {
      const s = String(src), d = String(dest);
      const hit = name === (kind === "add" ? "linkSync" : "renameSync") && scope(d) && s.startsWith(d) && TMP.test(s.slice(d.length));
      const out = orig[name].call(this, src, dest, ...rest);
      if (hit) process.exit(74); // 原函数成功后才退出，其余原样透传
      return out;
    };
  }
  return { restore: () => Object.assign(fs, orig) };
}
