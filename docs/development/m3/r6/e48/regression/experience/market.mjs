// These are synthetic bars and ticks, never review results or order decisions.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import axios from 'axios';
export function sandbox() {
    assert.equal(process.cwd(), '/work/C/backend');
    assert.equal(process.env.FAMS_RESEARCH_SANDBOX, 'platform-candidate-v1');
    assert.equal(process.env.FAMS_PLATFORM_CANDIDATE, '1');
    assert.equal(process.env.FAMS_TEST_ISOLATED_DB, '1');
    assert.equal(process.env.DATABASE_URL, 'file:/work/C/test.db');
    assert.equal(process.env.FAMS_SQLITE_DATABASE_PATH, '/work/C/test.db');
    assert.equal(fs.statfsSync('/work/C').type, 0x1021994);
    assert(!fs.existsSync('/mnt') && !fs.existsSync('/home'));
    assert.deepEqual(fs.readFileSync('/proc/net/dev', 'utf8').trim().split('\n').slice(2).map(l => l.split(':')[0].trim()), ['lo']);
}
// Shanghai 2026-12-30 10:00. Only the disposable sample has this epoch.
// Advance at real speed across restarts. Never set the host clock or pause expiry.
export function replayAt(start) {
    const Native = globalThis.Date;
    const wall = Native.now.bind(Native);
    const offset = Number(start);
    if (!Number.isSafeInteger(offset) || Math.abs(wall() + offset - Native.parse('2026-12-30T02:00:00Z')) > 3600000)
        throw Error('CLOCK_OUT_OF_SCOPE');
    function SampleDate(...args) {
        if (!new.target)
            return new Native(SampleDate.now()).toString();
        return Reflect.construct(Native, args.length ? args : [SampleDate.now()], new.target);
    }
    Object.setPrototypeOf(SampleDate, Native);
    SampleDate.prototype = Native.prototype;
    SampleDate.now = () => wall() + offset;
    globalThis.Date = SampleDate;
}
export function sampleTape(through, closedDates) {
    sandbox();
    assert.equal(through, '2026-12-29');
    const calendarData = { closedDates }, now = new Date(), symbol = '510000';
    const bars = [];
    for (let offset = 0; bars.length < 300 && offset < 600; offset++) {
        const date = new Date(+now - offset * 86400000);
        if (date.toISOString().slice(0, 10) > through || [0, 6].includes(date.getUTCDay()) || calendarData.closedDates.has(date.toISOString().slice(0, 10)))
            continue;
        bars.unshift([date.toISOString().slice(0, 10), 20, 20, 20.5, 19.5, 100000].join(','));
    }
    assert.equal(bars.length, 300);
    const calls = { history: 0, quote: 0 };
    const original = axios.defaults.adapter;
    axios.defaults.adapter = async (config) => {
        const endpoint = config.url;
        let data;
        if (config.params?.secid === '1.' + symbol && endpoint === 'https://push2his.eastmoney.com/api/qt/stock/kline/get') {
            calls.history++;
            data = { name: symbol, klines: bars.slice(-Number(config.params.lmt)) };
        }
        else if (config.params?.secid === '1.' + symbol && endpoint === 'https://push2.eastmoney.com/api/qt/stock/get') {
            calls.quote++;
            data = { f58: symbol, f43: 20, f46: 20, f44: 20.5, f45: 19.5, f48: 100000 };
        }
        else
            throw Error('JOURNEY_EXTERNAL_INPUT_UNAVAILABLE');
        return { config, status: 200, statusText: 'OK', headers: {}, data: { data } };
    };
    return { calls, restore: () => { axios.defaults.adapter = original; } };
}
