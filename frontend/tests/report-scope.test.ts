import assert from 'node:assert/strict';
import {test} from 'node:test';
import {
    clearedReportFilters, editReportBoundary, readReportScope, reportDatePresets,
    saveReportScope, updateReportScope, warsawDate,
} from '../src/lib/reportScope';

test('all relative presets use inclusive Warsaw calendar dates across the Monday and month boundary', () => {
    const sunday = warsawDate(new Date('2026-10-25T22:59:59Z'));
    const monday = warsawDate(new Date('2026-10-25T23:00:00Z'));
    assert.equal(sunday, '2026-10-25');
    assert.equal(monday, '2026-10-26');
    assert.equal(warsawDate(new Date('2026-10-24T22:00:00Z')), '2026-10-25');
    const dates = (today: string) => reportDatePresets.map(preset => {
        const {from, to} = readReportScope(new URLSearchParams({date_preset: preset}), today);
        return [from, to];
    });
    assert.deepEqual(dates(monday), [
        ['2026-10-26', '2026-10-26'], ['2026-10-25', '2026-10-25'], ['2026-10-20', '2026-10-26'],
        ['2026-10-26', '2026-10-26'], ['2026-10-19', '2026-10-25'], ['2026-10-01', '2026-10-26'],
    ]);
    assert.deepEqual(dates('2026-11-01'), [
        ['2026-11-01', '2026-11-01'], ['2026-10-31', '2026-10-31'], ['2026-10-26', '2026-11-01'],
        ['2026-10-26', '2026-11-01'], ['2026-10-19', '2026-10-25'], ['2026-11-01', '2026-11-01'],
    ]);
});

test('saved presets retain the team and wash filter while their date range moves', () => {
    const names = ['Anna Nowak', 'Kowalski, Łukasz'];
    const original = updateReportScope(new URLSearchParams({offset: '50'}), {
        date_preset: 'last_7_days', author: names, washed: '1',
    });
    assert.equal(original.has('offset'), false);
    const first = readReportScope(original, '2026-11-30');
    const saved = saveReportScope(first);
    const restored = readReportScope(new URLSearchParams(saved.toString()), '2026-12-01');
    assert.equal(saved.get('date_preset'), 'last_7_days');
    assert.equal(saved.has('from'), false);
    assert.equal(saved.has('to'), false);
    assert.deepEqual([first.from, first.to, restored.from, restored.to], [
        '2026-11-24', '2026-11-30', '2026-11-25', '2026-12-01',
    ]);
    assert.deepEqual(restored.authors, names);
    assert.equal(restored.washedOnly, true);
    const mine = updateReportScope(saved, {author: [names[0]]});
    assert.deepEqual(readReportScope(mine, '2026-12-01').authors, [names[0]]);
    assert.equal(readReportScope(updateReportScope(mine, clearedReportFilters), '2026-12-01').hasFilters, false);
});

test('editing a preset time keeps the preset while editing a date saves fixed dates', () => {
    const today = '2026-12-01';
    const preset = new URLSearchParams({date_preset: 'last_7_days'});
    const timeEdit = editReportBoundary(preset, today, 'from', '2026-11-25', '06:00');
    assert.equal(timeEdit.get('date_preset'), 'last_7_days');
    assert.equal(timeEdit.get('from_time'), '06:00');
    const dateEdit = editReportBoundary(timeEdit, today, 'to', '2026-11-30', '');
    const saved = saveReportScope(readReportScope(dateEdit, today));
    assert.equal(saved.get('date_preset'), null);
    assert.deepEqual([saved.get('from'), saved.get('to'), saved.get('from_time')], ['2026-11-25', '2026-11-30', '06:00']);
    assert.deepEqual(readReportScope(saved, '2026-12-12'), readReportScope(saved, today));
});
