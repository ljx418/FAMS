// transition-contract.mjs —— P33：过渡与目录回执的纯协议核验；只返回布尔，不输出数据。
// 全部常量与辅助都在函数体内；无导入、无动态代码、无外部引用。
export function transitionChecks(expected, context, transition, directory) {
  try {
    const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k)
    const obj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
    const has = (o, k) => obj(o) && own(o, k) && o[k] !== undefined
    const safe = (v) => typeof v === 'number' && Number.isSafeInteger(v)
    const emptyList = (v) => Array.isArray(v) && v.length === 0
    // JSON 值严格一致：键可乱序，数组序不变。
    const same = (a, b) => {
      if (Array.isArray(a) || Array.isArray(b)) {
        if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
        for (let i = 0; i < a.length; i += 1) {
          if (!same(a[i], b[i])) return false
        }
        return true
      }
      if (obj(a) || obj(b)) {
        if (!obj(a) || !obj(b)) return false
        const keys = Object.keys(a)
        if (keys.length !== Object.keys(b).length) return false
        for (let i = 0; i < keys.length; i += 1) {
          if (!own(b, keys[i]) || !same(a[keys[i]], b[keys[i]])) return false
        }
        return true
      }
      return a === b
    }
    const BOUNDARY = ['formalTradingUnlocked', 'autoTradeUnlocked', 'canCreateOrder', 'orderCreateAllowed']
    const BENCHES = ['alipay', 'tonghuashun', 'hk_us']
    const FACTS = ['snapshotId', 'asOf', 'sourceSetSha256', 'holdings', 'cash']
    const boundaryOk = (holder) => {
      const edge = holder.executionBoundary
      if (!obj(edge)) return false
      for (let i = 0; i < BOUNDARY.length; i += 1) {
        if (!own(edge, BOUNDARY[i]) || edge[BOUNDARY[i]] !== false) return false
      }
      return true
    }

    if (!obj(expected) || !obj(context) || !obj(transition) || !obj(directory)) return false
    if (expected.principalId !== 'default') return false
    const accountId = expected.accountId
    if (accountId !== 'alipay' && accountId !== 'tonghuashun') return false
    if (expected.accountGroup !== accountId) return false
    for (let i = 0; i < FACTS.length; i += 1) {
      if (!has(expected, FACTS[i])) return false
    }
    const snapshotId = expected.snapshotId
    const asOf = expected.asOf
    const sha = expected.sourceSetSha256
    const holdings = expected.holdings
    const cash = expected.cash

    if (!safe(context.snapshotVersion) || context.snapshotVersion <= 0) return false
    if (!safe(context.sliceVersion) || context.sliceVersion < 0) return false
    const contextRole = has(context, 'roleVersion') ? context.roleVersion : 0
    if (!safe(contextRole) || contextRole < 0) return false
    const snapshot = context.snapshot
    if (!obj(snapshot)) return false
    if (!same(snapshot.snapshotId, snapshotId)) return false
    if (snapshot.principalId !== expected.principalId) return false
    if (snapshot.accountId !== accountId) return false
    if (snapshot.accountGroup !== accountId) return false
    if (!same(snapshot.asOf, asOf)) return false
    if (!same(snapshot.sourceSetSha256, sha)) return false
    if (!same(snapshot.holdings, holdings)) return false
    if (!same(snapshot.cash, cash)) return false

    if (transition.schemaVersion !== 'fams.account-transition.v1') return false
    if (transition.factsStatus !== 'confirmed' || transition.currency !== 'CNY' ||
        transition.strategyQualificationGrantedByMode !== false) return false
    if (transition.principalId !== expected.principalId) return false
    if (transition.accountId !== accountId) return false
    if (transition.snapshotVersion !== context.snapshotVersion) return false
    if (transition.sliceVersion !== context.sliceVersion) return false
    if ((has(transition, 'roleVersion') ? transition.roleVersion : 0) !== contextRole) return false
    const current = transition.current
    if (!obj(current)) return false
    if (!same(current.asOf, asOf)) return false
    if (!same(current.sourceSetSha256, sha)) return false
    if (!same(current.holdings, holdings)) return false
    if (!same(current.cash, cash)) return false
    if (!boundaryOk(transition)) return false

    if (directory.schemaVersion !== 'fams.transition-workspaces.v1') return false
    if (directory.principalId !== expected.principalId) return false
    if (!boundaryOk(directory)) return false
    const workspaces = directory.workspaces
    if (!Array.isArray(workspaces) || workspaces.length !== 3) return false
    if (!emptyList(directory.unclassifiedAccounts)) return false
    for (let i = 0; i < 3; i += 1) {
      const ws = workspaces[i]
      if (!obj(ws) || ws.workbench !== BENCHES[i]) return false
      const accounts = ws.accounts
      if (!Array.isArray(accounts)) return false
      if (has(ws, 'unclassifiedAccounts')) {
        if (!emptyList(ws.unclassifiedAccounts)) return false
      }
      const statuses = has(ws, 'factsStatus') ? [ws.factsStatus] : []
      if (BENCHES[i] === 'hk_us') {
        if (accounts.length !== 0) return false
        if (statuses.length !== 1 || statuses[0] !== 'unbound') return false
      } else {
        if (accounts.length !== 1) return false
        const item = accounts[0]
        if (!obj(item)) return false
        if (item.accountId !== BENCHES[i] || item.accountGroup !== BENCHES[i]) return false
        if (item.currency !== 'CNY') return false
        if (item.factsStatus !== 'confirmed') return false
        for (let j = 0; j < statuses.length; j += 1) {
          if (statuses[j] !== 'confirmed') return false
        }
      }
    }
    return true
  } catch (error) {
    return false
  }
}
