import {PALLET_STATUSES} from '@backend/shared/types';

export const reportDatePresets = ['today', 'yesterday', 'last_7_days', 'this_week', 'previous_week', 'this_month'] as const;
export const clearedReportFilters = {
    date_preset: '', from: '', to: '', from_time: '', to_time: '', author: '',
    pallet_id: '', previous: '', status: '', changes: '', washed: '',
};
export const palletStatus = (value: string | null) => PALLET_STATUSES.find(status => status === value);
export const warsawDate = (now = new Date()) => now.toLocaleDateString('sv-SE', {timeZone: 'Europe/Warsaw'});

function presetDates(preset: typeof reportDatePresets[number], today: string) {
    const date = new Date(`${today}T00:00:00Z`);
    const mondayOffset = (date.getUTCDay() + 6) % 7;
    const shift = (days: number) => {
        const shifted = new Date(date);
        shifted.setUTCDate(date.getUTCDate() + days);
        return shifted.toISOString().slice(0, 10);
    };
    switch (preset) {
    case 'today': return {from: today, to: today};
    case 'yesterday': return {from: shift(-1), to: shift(-1)};
    case 'last_7_days': return {from: shift(-6), to: today};
    case 'this_week': return {from: shift(-mondayOffset), to: today};
    case 'previous_week': return {from: shift(-mondayOffset - 7), to: shift(-mondayOffset - 1)};
    case 'this_month': return {from: `${today.slice(0, 7)}-01`, to: today};
    }
}

export function readReportScope(params: URLSearchParams, today: string) {
    const datePreset = reportDatePresets.find(preset => preset === params.get('date_preset'));
    const {from, to} = datePreset ? presetDates(datePreset, today) : {
        from: params.get('from') || '', to: params.get('to') || '',
    };
    const fromTime = params.get('from_time') || '';
    const toTime = params.get('to_time') || '';
    const authors = [...new Set(params.getAll('author').filter(name => name.trim()))];
    const palletId = params.get('pallet_id') || '';
    const previous = palletStatus(params.get('previous'));
    const status = palletStatus(params.get('status'));
    const changesOnly = params.get('changes') === '1';
    const washedOnly = params.get('washed') === '1';
    const invalidDates = Boolean(from && to && `${from}T${fromTime || '00:00'}` > `${to}T${toTime || '23:59'}`);
    return {datePreset, from, to, fromTime, toTime, authors, palletId, previous, status, changesOnly, washedOnly,
        hasFilters: Boolean(from || to || fromTime || toTime || authors.length || palletId || previous || status || changesOnly || washedOnly), invalidDates};
}

export function updateReportScope(params: URLSearchParams, values: Record<string, string | string[] | undefined>) {
    const next = new URLSearchParams(params);
    next.delete('offset');
    for (const [key, value] of Object.entries(values)) {
        next.delete(key);
        for (const entry of Array.isArray(value) ? value : value ? [value] : []) {
            next.append(key, entry);
        }
    }
    return next;
}

export function saveReportScope(scope: ReturnType<typeof readReportScope>) {
    return updateReportScope(new URLSearchParams(), {
        date_preset: scope.datePreset,
        from: scope.datePreset ? undefined : scope.from,
        to: scope.datePreset ? undefined : scope.to,
        from_time: scope.fromTime,
        to_time: scope.toTime,
        author: scope.authors,
        pallet_id: scope.palletId,
        previous: scope.previous,
        status: scope.status,
        changes: scope.changesOnly ? '1' : undefined,
        washed: scope.washedOnly ? '1' : undefined,
    });
}

export function editReportBoundary(params: URLSearchParams, today: string, boundary: 'from' | 'to', date: string, time: string) {
    const scope = readReportScope(params, today);
    const timeKey = boundary === 'from' ? 'from_time' : 'to_time';
    if (!scope.datePreset) return updateReportScope(params, {[boundary]: date, [timeKey]: time});
    if (date === scope[boundary]) return updateReportScope(params, {[timeKey]: time});
    return updateReportScope(params, {date_preset: undefined, from: scope.from, to: scope.to,
        [boundary]: date, [timeKey]: time});
}
