// FAMS R6a — rounds() drain 轮转测试（仅测试，不含实现）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rounds } from './rounds.mjs';

const C = 'C';
const R = 'R';

// 记录器：life 的异步方法先记 :start，跨两个微任务后再记 :end，
// 因此实现若未 await，:end 会与后续调用交错，顺序断言即失败。
function makeHarness({ drainError = null } = {}) {
  const log = [];
  const tick = async () => {
    await Promise.resolve();
    await Promise.resolve();
  };
  const later = (label, failure = null) => {
    const p = (async () => {
      await tick();
      if (failure) throw failure;
      log.push(`${label}:end`);
    })();
    p.catch(() => {}); // 实现未 await 时也不产生 unhandledRejection
    return p;
  };

  const life = {
    boot(v) {
      assert.equal(typeof v, 'string', 'boot 版本必须是字符串');
      log.push(`boot:${v}:start`);
      return later(`boot:${v}`);
    },
    stop() {
      log.push('stop:start');
      return later('stop');
    },
    drain() {
      log.push('drain:start');
      return later('drain', drainError);
    },
    loseResponse() {
      log.push('loseResponse');
    },
    rejectC() {
      log.push('rejectC');
    },
  };

  const move = (v) => {
    assert.equal(typeof v, 'string', 'move 版本必须是字符串');
    log.push(`move:${v}`);
  };
  const verify = (v) => {
    assert.equal(typeof v, 'string', 'verify 版本必须是字符串');
    log.push(`verify:${v}`);
  };

  return { life, move, verify, log };
}

test('rounds: 三轮用 drain 代替停 C，最后落回 C 并停止', async () => {
  const { life, move, verify, log } = makeHarness();

  const result = await rounds(life, move, verify, 3, true);

  const perRound = [
    'drain:start',
    'drain:end',
    `move:${R}`,
    `verify:${R}`,
    `boot:${R}:start`,
    `boot:${R}:end`,
    'stop:start',
    'stop:end',
    `move:${C}`,
    `verify:${C}`,
    'rejectC',
    `move:${R}`,
    `verify:${R}`,
    `boot:${R}:start`,
    `boot:${R}:end`,
    'stop:start',
    'stop:end',
    `move:${C}`,
    `verify:${C}`,
    `boot:${C}:start`,
    `boot:${C}:end`,
  ];

  assert.deepEqual(log, [
    `boot:${C}:start`,
    `boot:${C}:end`,
    'loseResponse',
    ...perRound,
    ...perRound,
    ...perRound,
    'stop:start',
    'stop:end',
  ]);

  assert.ok(Array.isArray(result), 'rounds 应返回数组');
  assert.equal(result.length, 3);
});

test('later units keep the round number and never submit a second lost request', async () => {
  for (const offset of [1, 2]) {
    const { life, move, verify, log } = makeHarness();
    const result = await rounds(life, move, verify, 1, true, offset);
    assert.deepEqual(result.map(r => r.round), [offset + 1]);
    assert(!log.includes('loseResponse'));
    assert.deepEqual(log.filter(x => x.startsWith('move:')), ['move:R', 'move:C', 'move:R', 'move:C']);
    assert.deepEqual(log.slice(-2), ['stop:start', 'stop:end']);
  }
});

test('rounds: drain 抛错时原错向上传播，且不移动、不验证、不启动其他服务', async () => {
  const boom = new Error('drain failed');
  const { life, move, verify, log } = makeHarness({ drainError: boom });

  await assert.rejects(
    () => rounds(life, move, verify, 3, true),
    (err) => {
      assert.strictEqual(err, boom, '必须传播 drain 的原始错误对象');
      return true;
    },
  );

  assert.equal(log.filter((e) => e === 'drain:start').length, 1, 'drain 应被调用一次');
  assert.deepEqual(log.filter((e) => e.startsWith('move:')), [], '不应移动');
  assert.deepEqual(log.filter((e) => e.startsWith('verify:')), [], '不应验证');
  assert.deepEqual(log.filter((e) => e.startsWith(`boot:${R}`)), [], '不应启动其他服务');
});
