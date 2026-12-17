// R6a · compose(rows, leg, read) 重算切换清单：负例
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { compose } from './compose.mjs';

const RAW = Buffer.from('invalid');
const digest = (buf) => ({ sha256: createHash('sha256').update(buf).digest('hex'), bytes: buf.length });
const FIXED = digest(RAW);                    // 三个假文件共用的固定版本摘要
const OTHER = digest(Buffer.from('other'));   // 用于制造 before 不符

const PATHS = [
  'backend/dist/normalServer.js',
  'backend/dist/services/review/alipayResearchWorkflowService.js',
  'backend/dist/services/review/alipayResearchWorkflowScheduler.js',
];

const makeRows = () => PATHS.map((path) => ({ path, C: FIXED, R: FIXED }));
const makeLeg = () => ({
  from: 'C',
  to: 'R',
  changes: PATHS.map((path) => ({ path, before: FIXED, after: FIXED })),
});

// read(version, path) -> Buffer，记录调用以便断言"首次 read 之前拒绝"
const makeRead = (pick = () => RAW) => {
  const calls = [];
  const read = (version, path) => {
    calls.push({ version, path });
    return Buffer.from(pick(version, path));
  };
  read.calls = calls;
  return read;
};

const snapshot = (v) => JSON.parse(JSON.stringify(v));

const rejectsBeforeRead = (label, rows, leg) => {
  const read = makeRead();
  const rowsBefore = snapshot(rows);
  const legBefore = snapshot(leg);
  assert.throws(() => compose(rows, leg, read), undefined, `${label}：应抛错`);
  assert.equal(read.calls.length, 0, `${label}：必须在首次 read 之前拒绝`);
  assert.deepEqual(rows, rowsBefore, `${label}：rows 不得被改写`);
  assert.deepEqual(leg, legBefore, `${label}：leg 不得被改写`);
};

test('原始字节非固定版本：抛错且不改入参', () => {
  const rows = makeRows();
  const leg = makeLeg();
  const read = makeRead((version, path) => (path === PATHS[0] ? Buffer.from('tampered') : RAW));
  const rowsBefore = snapshot(rows);
  const legBefore = snapshot(leg);
  assert.throws(() => compose(rows, leg, read), undefined, '非固定版本字节应抛错');
  assert.ok(read.calls.length > 0, '应已读取原始字节');
  assert.deepEqual(rows, rowsBefore, 'rows 不得被改写');
  assert.deepEqual(leg, legBefore, 'leg 不得被改写');
});

test('缺文件：首次 read 之前拒绝', () => {
  const rows = makeRows().slice(0, 2);
  const leg = { from: 'C', to: 'R', changes: makeLeg().changes.slice(0, 2) };
  rejectsBeforeRead('缺文件', rows, leg);
});

test('重复行：首次 read 之前拒绝', () => {
  const rows = makeRows();
  rows.push({ ...rows[0] });
  rejectsBeforeRead('重复行', rows, makeLeg());
});

test('before 不符：首次 read 之前拒绝', () => {
  const leg = makeLeg();
  leg.changes[1] = { ...leg.changes[1], before: OTHER };
  rejectsBeforeRead('before 不符', makeRows(), leg);
});

test('文件与清单同时被更换仍拒绝非固定版本', () => {
  const read = makeRead();
  assert.throws(() => compose(makeRows(), makeLeg(), read), {code:'ERR_ASSERTION',actual:FIXED.sha256});
  assert.deepEqual(read.calls,[{version:'C',path:PATHS[0]}]);
});
