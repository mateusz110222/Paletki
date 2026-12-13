import assert from 'node:assert/strict';
import test from 'node:test';
import {currentShift} from '../src/lib/currentShift.ts';

test('Warsaw shift uses inclusive minutes across the year and DST boundaries', () => {
    for (const [instant, from, to] of [
        ['2026-01-01T04:59:59Z','2025-12-31','2026-01-01'],
        ['2026-03-29T01:15:00Z','2026-03-28','2026-03-29'],
        ['2026-10-25T01:15:00Z','2026-10-24','2026-10-25'],
    ]) assert.deepEqual(currentShift(new Date(instant)),{from,to,from_time:'22:00',to_time:'05:59'});
    assert.equal(currentShift(new Date('2026-06-01T04:00:00Z')).from_time,'06:00');
    assert.equal(currentShift(new Date('2026-12-01T13:00:00Z')).from_time,'14:00');
});
