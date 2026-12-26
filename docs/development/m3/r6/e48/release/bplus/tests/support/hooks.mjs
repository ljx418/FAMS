// 只读加载钩子（同步，供 module.registerHooks 使用，不派生工作线程）：
// 把包内 .js 说明符映射到实际 .ts 文件，并把本包未随附的两个模块指向 tests/support/stubs 下的替身。
// 不写任何文件、不联网、不启动服务。
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const STUBS = new Map([
  ['platform/account-context/contracts.js', new URL('./stubs/contracts.mjs', import.meta.url).href],
  ['allocation/alipayAllocationStrategy.js', new URL('./stubs/alipayAllocationStrategy.mjs', import.meta.url).href],
])

export function resolve(specifier, context, nextResolve) {
  for (const [suffix, url] of STUBS) {
    if (specifier.endsWith(suffix)) return { url, shortCircuit: true }
  }
  if (specifier.endsWith('.js') && context.parentURL?.includes('/work/backend/src/')) {
    const candidate = new URL(specifier.replace(/\.js$/, '.ts'), context.parentURL)
    if (existsSync(fileURLToPath(candidate))) return { url: candidate.href, shortCircuit: true }
  }
  return nextResolve(specifier, context)
}
