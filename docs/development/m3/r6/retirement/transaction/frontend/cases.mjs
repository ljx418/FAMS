// R6a · 画像读取校验用例：verifyProfiles(read, assert) 返回检查数
// read: async (activeRows) => 配置 | null，冲突/非法行 reject

export async function verifyProfiles(read, assert) {
  let checks = 0;

  const row = (patch = {}) => ({
    profileVersion: '1',
    contractHash: 'hash',
    contractJson: '{}',
    schedulerEnabled: false,
    snapshotAuthorizationJson: '{}',
    ...patch,
  });

  const run = async (label, rows, expect) => {
    if (expect === null) {
      assert.equal(await read(rows), null, `${label}：应返回 null`);
    } else if (expect === 'reject') {
      const expected = label.includes('snapshotAuthorizationJson') ? SyntaxError : {message:'analysis_workflow_contract_version_collision'};
      await assert.rejects(() => read(rows), expected, `${label}：应 reject`);
    } else {
      const config = await read(rows);
      assert.equal(config.scheduler.enabled, expect, `${label}：scheduler.enabled 应严格等于 ${expect}`);
    }
    checks++;
  };

  const cases = [
    ['空数组', [], null],
    ['旧版 profileVersion', [row({ profileVersion: '0' })], 'reject'],
    ['错误 contractHash', [row({ contractHash: 'other' })], 'reject'],
    ['错误 contractJson', [row({ contractJson: '{' })], 'reject'],
    ['错误 snapshotAuthorizationJson', [row({ snapshotAuthorizationJson: 'not json' })], 'reject'],
    ['两条活跃行冲突', [row(), row({ schedulerEnabled: true })], 'reject'],
    ['单条合法 schedulerEnabled=true', [row({ schedulerEnabled: true })], true],
    ['单条合法 schedulerEnabled=false', [row({ schedulerEnabled: false })], false],
  ];

  for (const [label, rows, expect] of cases) await run(label, rows, expect);

  return checks;
}
