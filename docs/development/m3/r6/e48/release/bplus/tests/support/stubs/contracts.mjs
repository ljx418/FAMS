// 测试替身：本包未随附 platform/account-context/contracts.ts。
// 只提供 r4PositionProjection 实际使用的 hash；真实实现同样输出 sha256 十六进制。
import { createHash } from 'node:crypto'

export const hash = (value) => createHash('sha256').update(JSON.stringify(value ?? null)).digest('hex')
