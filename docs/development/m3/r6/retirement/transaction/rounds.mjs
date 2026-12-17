// FAMS R6a — rounds.mjs
const NORMAL = 120000, FAIL = 300000;

export async function rounds(life, move, verify, roundsCount, overlap = false, offset = 0) {
  const log = [];
  let cur = null;
  const start = async (v) => { await life.boot(v); cur = v; };
  const stop = async () => { const v = cur; cur = null; if (v) await life.stop(); };
  const seg = async (name, limit, steps) => {
    const t0 = performance.now();
    const extra = (await steps()) || {};
    const ms = performance.now() - t0;
    console.error(JSON.stringify({name,ms,...extra}));
    if (ms > limit) throw new Error(`${name} 超限: ${ms}ms > ${limit}ms`);
    return { name, ms, limit, ...extra };
  };
  try {
    await start('C');
    if (!offset) await life.loseResponse();
    for (let i = offset + 1; i <= offset + roundsCount; i++) {
      const toR = () => { move('R'); verify('R'); };
      const toC = () => { move('C'); verify('C'); };
      const roll = await seg(`r${i} 正常:C→R`, NORMAL, async () => {
        if (overlap) {
          await life.drain();
          cur = null;
        } else await stop();
        toR(); await start('R');
      });
      const fail = await seg(`r${i} 失败:R→C拒绝→R`, FAIL, async () => {
        await stop(); toC();
        const t1 = performance.now();
        await life.rejectC();
        const rejectMs = performance.now() - t1;
        const t2 = performance.now();
        toR(); await start('R');
        return { rejectMs, reverseMs: performance.now() - t2 };
      });
      const back = await seg(`r${i} 正常:R→C`, NORMAL, async () => {
        await stop(); toC(); await start('C');
      });
      log.push({ round: i, roll, fail, back });
    }
  } catch (e) {
    try { await stop(); } catch {}
    throw e;
  }
  await stop();
  const cutoff=Math.min(NORMAL, FAIL-30000-Math.max(...log.map(r=>r.fail.reverseMs)));
  if(cutoff<=0||log.some(r=>r.fail.ms-r.fail.reverseMs>cutoff))throw Error('abort cutoff exceeded');
  return log;
}
