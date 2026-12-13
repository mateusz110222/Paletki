export function currentShift(now = new Date()) {
    const parts = new Intl.DateTimeFormat('sv-SE', {timeZone: 'Europe/Warsaw', year:'numeric', month:'2-digit',
        day:'2-digit', hour:'2-digit', hourCycle:'h23'}).formatToParts(now);
    const get = (key: string) => Number(parts.find(item => item.type === key)?.value);
    const hour = get('hour');
    // Compute wall-clock boundaries so night shifts also cover daylight saving changes.
    const start = Date.UTC(get('year'), get('month') - 1, get('day'), Math.floor((hour - 6) / 8) * 8 + 6);
    const from = new Date(start).toISOString();
    const to = new Date(start + 479 * 60000).toISOString();
    return {from:from.slice(0,10), to:to.slice(0,10), from_time:from.slice(11,16), to_time:to.slice(11,16)};
}
