import {useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent} from 'react';
import {CalendarDays, ChevronDown, ChevronLeft, ChevronRight, Clock, X} from 'lucide-react';
import {useTranslation, type TranslationKey} from '../i18n/LanguageContext';
import {SelectField} from './FormFields';

type Boundary = 'from' | 'to';
type DateTime = {date: string; time: string};

const pad = (value: number) => String(value).padStart(2, '0');
const hours = Array.from({length: 24}, (_, index) => pad(index));
const minutes = Array.from({length: 60}, (_, index) => pad(index));
const asDate = (value: string) => new Date(`${value}T00:00:00Z`);
const iso = (date: Date) => date.toISOString().slice(0, 10);
const fullDate = /^\d{4}-\d{2}-\d{2}$/;
const focusStyle = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-accent';
const calendarAction = `inline-grid size-10 shrink-0 place-items-center rounded-lg border border-brand-border/70 bg-brand-surface text-brand-text-muted transition-colors hover:border-brand-accent/40 hover:bg-brand-surface-high hover:text-brand-text disabled:opacity-30 sm:size-8 ${focusStyle}`;
const timeSelect = `h-10 w-full min-w-0 rounded-lg border border-brand-border bg-brand-bg px-2.5 text-sm font-semibold tabular-nums text-brand-text disabled:opacity-50 ${focusStyle}`;

const shiftPresets: {label: TranslationKey; fromTime: string; toTime: string}[] = [
    {label: 'reports_time_full_day', fromTime: '', toTime: ''},
    {label: 'reports_shift_1', fromTime: '06:00', toTime: '14:00'},
    {label: 'reports_shift_2', fromTime: '14:00', toTime: '22:00'},
    {label: 'reports_shift_3', fromTime: '22:00', toTime: '06:00'},
];

function isCalendarDate(value: string) {
    const date = asDate(value);
    return fullDate.test(value) && Number.isFinite(date.getTime()) && date.getUTCFullYear() > 0 && iso(date) === value;
}

function moveMonth(date: Date, amount: number) {
    const next = new Date(date);
    next.setUTCDate(1);
    next.setUTCMonth(next.getUTCMonth() + amount);
    const last = new Date(next);
    last.setUTCMonth(last.getUTCMonth() + 1, 0);
    next.setUTCDate(Math.min(date.getUTCDate(), last.getUTCDate()));
    return next;
}

function buildCalendarCells(monthStart: Date) {
    const leading = (monthStart.getUTCDay() + 6) % 7;
    const monthEnd = new Date(monthStart);
    monthEnd.setUTCMonth(monthEnd.getUTCMonth() + 1, 0);
    const daysInMonth = monthEnd.getUTCDate();
    const totalCells = Math.ceil((leading + daysInMonth) / 7) * 7;
    const gridStart = new Date(monthStart);
    gridStart.setUTCDate(1 - leading);
    return Array.from({length: totalCells}, (_, index) => {
        const cellDate = new Date(gridStart);
        cellDate.setUTCDate(gridStart.getUTCDate() + index);
        const date = iso(cellDate);
        const inMonth = cellDate.getUTCMonth() === monthStart.getUTCMonth()
            && cellDate.getUTCFullYear() === monthStart.getUTCFullYear();
        return {date, day: cellDate.getUTCDate(), inMonth};
    });
}

export function ReportDateRange({from, to, active, onActiveChange, onChange}: {
    from: DateTime; to: DateTime; active: Boundary | null;
    onActiveChange: (boundary: Boundary | null) => void;
    onChange: (boundary: Boundary, value: DateTime) => void;
}) {
    const {t, language} = useTranslation();
    const id = useId();
    const today = new Date().toLocaleDateString('sv-SE', {timeZone: 'Europe/Warsaw'});
    const [cursor, setCursor] = useState(today);
    const [panelStyle, setPanelStyle] = useState<CSSProperties>({});
    const rootRef = useRef<HTMLDivElement>(null);
    const triggersRef = useRef<HTMLDivElement>(null);
    const panelRef = useRef<HTMLDivElement>(null);
    const dayButton = useRef<HTMLButtonElement>(null);
    const focusDay = useRef(false);
    const trigger = useRef<HTMLButtonElement>(null);
    const value = active === 'from' ? from : to;
    const otherDate = active === 'from' ? to.date : from.date;
    const [hour = '', minute = ''] = value.time.split(':');
    const cursorDate = asDate(cursor);
    const weekday = (cursorDate.getUTCDay() + 6) % 7;
    const monthStart = new Date(cursorDate);
    monthStart.setUTCDate(1);
    const cells = buildCalendarCells(monthStart);
    const hasRange = isCalendarDate(from.date) && isCalendarDate(to.date) && from.date <= to.date;
    const hasSelectedDate = isCalendarDate(value.date);
    const dateLabel = new Intl.DateTimeFormat(language, {day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC'});
    const monthLabel = new Intl.DateTimeFormat(language, {month: 'long', year: 'numeric', timeZone: 'UTC'});
    const weekdayLabel = new Intl.DateTimeFormat(language, {weekday: 'short', timeZone: 'UTC'});
    const boundaryLabel = (boundary: Boundary) => t(boundary === 'from' ? 'reports_from' : 'reports_to');

    useLayoutEffect(() => {
        if (focusDay.current) dayButton.current?.focus();
        focusDay.current = false;
    }, [cursor]);

    useLayoutEffect(() => {
        const panel = panelRef.current;
        if (!panel) return;
        const canPopover = typeof panel.showPopover === 'function' && typeof panel.hidePopover === 'function';
        if (!active) {
            if (canPopover && panel.matches(':popover-open')) {
                try { panel.hidePopover(); } catch { /* already closed */ }
            }
            return;
        }
        if (canPopover && !panel.matches(':popover-open')) {
            try { panel.showPopover(); } catch { /* fallback to fixed positioning */ }
        }
        const updatePosition = () => {
            const anchor = triggersRef.current;
            if (!anchor) return;
            const rect = anchor.getBoundingClientRect();
            const margin = 12;
            const gap = 8;
            const width = Math.min(rect.width, window.innerWidth - margin * 2);
            const left = Math.max(margin, Math.min(rect.left, window.innerWidth - width - margin));
            const availableBelow = window.innerHeight - rect.bottom - gap - margin;
            const availableAbove = rect.top - gap - margin;
            const panelHeight = panel.offsetHeight || 360;
            const placeAbove = availableBelow < Math.min(panelHeight, 320) && availableAbove > availableBelow;
            const maxHeight = Math.max(220, placeAbove ? availableAbove : availableBelow);
            const top = placeAbove
                ? Math.max(margin, rect.top - gap - Math.min(panelHeight, maxHeight))
                : rect.bottom + gap;
            setPanelStyle({
                left: `${left}px`,
                top: `${top}px`,
                width: `${width}px`,
                maxHeight: `${maxHeight}px`,
            });
        };
        updatePosition();
        window.addEventListener('resize', updatePosition);
        window.addEventListener('scroll', updatePosition, true);
        return () => {
            window.removeEventListener('resize', updatePosition);
            window.removeEventListener('scroll', updatePosition, true);
        };
    }, [active, cursor]);

    useEffect(() => {
        if (!active) return;
        const dismissOutside = (event: PointerEvent) => {
            const target = event.target;
            if (!(target instanceof Node)) return;
            if (triggersRef.current?.contains(target) || panelRef.current?.contains(target)) return;
            onActiveChange(null);
        };
        const dismissEscape = (event: KeyboardEvent | globalThis.KeyboardEvent) => {
            if (event.key !== 'Escape') return;
            event.preventDefault();
            event.stopPropagation();
            onActiveChange(null);
            trigger.current?.focus();
        };
        document.addEventListener('pointerdown', dismissOutside);
        document.addEventListener('keydown', dismissEscape, true);
        return () => {
            document.removeEventListener('pointerdown', dismissOutside);
            document.removeEventListener('keydown', dismissEscape, true);
        };
    }, [active, onActiveChange]);

    function moveCursor(next: Date, focus = false) {
        if (next.getUTCFullYear() < 1 || next.getUTCFullYear() > 9999) return;
        const nextDay = iso(next);
        if (nextDay === cursor) return;
        focusDay.current = focus;
        setCursor(nextDay);
    }

    function handleDayKey(event: KeyboardEvent<HTMLButtonElement>) {
        const next = new Date(cursorDate);
        switch (event.key) {
            case 'ArrowLeft': next.setUTCDate(next.getUTCDate() - 1); break;
            case 'ArrowRight': next.setUTCDate(next.getUTCDate() + 1); break;
            case 'ArrowUp': next.setUTCDate(next.getUTCDate() - 7); break;
            case 'ArrowDown': next.setUTCDate(next.getUTCDate() + 7); break;
            case 'Home': next.setUTCDate(next.getUTCDate() - weekday); break;
            case 'End': next.setUTCDate(next.getUTCDate() + 6 - weekday); break;
            case 'PageUp': case 'PageDown':
                event.preventDefault();
                moveCursor(moveMonth(next, (event.key === 'PageUp' ? -1 : 1) * (event.shiftKey ? 12 : 1)), true);
                return;
            default: return;
        }
        event.preventDefault();
        moveCursor(next, true);
    }

    function chooseDate(date: string) {
        if (active) onChange(active, {date, time: date ? value.time : ''});
        if (date) setCursor(date);
        else trigger.current?.focus();
    }

    return <div ref={rootRef}>
        <div ref={triggersRef} className="grid gap-2 min-[360px]:grid-cols-2 sm:gap-3">
            {(['from', 'to'] as const).map(boundary => {
                const current = boundary === 'from' ? from : to;
                const selected = active === boundary;
                const hasDate = isCalendarDate(current.date);
                return <button key={boundary} type="button" ref={selected ? trigger : undefined}
                    id={`${id}-${boundary}`} aria-expanded={selected} aria-controls={`${id}-panel`}
                    aria-label={boundaryLabel(boundary)} aria-describedby={`${id}-${boundary}-value`}
                    onClick={() => {
                        setCursor(hasDate ? current.date : today);
                        onActiveChange(selected ? null : boundary);
                    }}
                    className={`flex min-w-0 items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left transition-all sm:gap-3 sm:px-4 ${focusStyle} ${selected
                        ? 'border-brand-accent bg-brand-accent/8 ring-2 ring-brand-accent/15'
                        : 'border-brand-border bg-brand-bg hover:border-brand-accent/40 hover:bg-brand-surface-high/60'}`}>
                    <CalendarDays size={18} aria-hidden="true"
                        className={`hidden shrink-0 min-[420px]:block ${selected ? 'text-brand-accent' : 'text-brand-text-muted'}`}/>
                    <span className="min-w-0 flex-1">
                        <span className="block text-xs font-medium text-brand-text-muted">{boundaryLabel(boundary)}</span>
                        <span id={`${id}-${boundary}-value`} className="mt-0.5 block text-sm font-semibold leading-tight text-brand-text">
                            {hasDate ? dateLabel.format(asDate(current.date)) : t('reports_choose_day')}
                            {hasDate && <span className="mt-1 block text-xs font-medium tabular-nums text-brand-text-muted">
                                {current.time || t(boundary === 'from' ? 'reports_day_start' : 'reports_day_end')}
                            </span>}
                        </span>
                    </span>
                    <ChevronDown size={16} aria-hidden="true"
                        className={`shrink-0 text-brand-text-muted transition-transform duration-150 ${selected ? 'rotate-180 text-brand-accent' : ''}`}/>
                </button>;
            })}
        </div>
        <div ref={panelRef} id={`${id}-panel`} role="region" popover="manual" hidden={!active}
            aria-labelledby={active ? `${id}-${active}` : undefined}
            style={panelStyle}
            className="ui-popover fixed z-50 m-0 overflow-y-auto rounded-xl border border-brand-accent/35 bg-brand-bg p-0 text-brand-text shadow-[0_20px_50px_rgba(0,0,0,0.35)] ring-1 ring-black/15">
            {active && <div className="grid sm:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
                <div className="min-w-0 px-3 pb-2.5 pt-2.5 sm:px-4">
                    <div className="mb-2 flex items-center justify-between gap-2">
                        <button type="button" aria-label={t('reports_prev_month')} className={calendarAction}
                            disabled={monthStart.getUTCFullYear() === 1 && monthStart.getUTCMonth() === 0}
                            onClick={() => moveCursor(moveMonth(cursorDate, -1))}><ChevronLeft size={16} aria-hidden="true"/></button>
                        <span aria-live="polite" className="text-center text-sm font-bold capitalize text-brand-text">{monthLabel.format(cursorDate)}</span>
                        <button type="button" aria-label={t('reports_next_month')} className={calendarAction}
                            disabled={monthStart.getUTCFullYear() === 9999 && monthStart.getUTCMonth() === 11}
                            onClick={() => moveCursor(moveMonth(cursorDate, 1))}><ChevronRight size={16} aria-hidden="true"/></button>
                    </div>
                    <div className="grid grid-cols-7 pb-1.5 text-center text-xs font-semibold text-brand-text-muted" aria-hidden="true">
                        {Array.from({length: 7}, (_, index) => <span key={index}>{weekdayLabel.format(new Date(Date.UTC(2024, 0, index + 1)))}</span>)}
                    </div>
                    <div className="grid grid-cols-7 gap-y-0.5 text-center">
                        {cells.map(({date, day, inMonth}) => {
                            const selected = date === value.date;
                            const isOtherEnd = Boolean(otherDate) && date === otherDate && !selected;
                            const isStart = hasRange && date === from.date;
                            const isEnd = hasRange && date === to.date;
                            const inRange = hasRange && date > from.date && date < to.date;
                            const isToday = date === today;
                            const rangeBg = inRange
                                ? 'bg-brand-accent/12 rounded-none'
                                : hasRange && isStart && !isEnd
                                    ? 'bg-brand-accent/12 rounded-l-lg rounded-r-none'
                                    : hasRange && isEnd && !isStart
                                        ? 'bg-brand-accent/12 rounded-r-lg rounded-l-none'
                                        : '';
                            return <div key={date} className={`flex items-center justify-center ${rangeBg}`}>
                                <button type="button" ref={cursor === date ? dayButton : undefined} tabIndex={cursor === date ? 0 : -1}
                                    aria-label={dateLabel.format(asDate(date))} aria-pressed={selected} aria-current={isToday ? 'date' : undefined}
                                    onKeyDown={handleDayKey} onFocus={() => setCursor(date)} onClick={() => chooseDate(date)}
                                    className={`h-9 w-full rounded-lg text-sm tabular-nums transition-colors min-[390px]:h-10 sm:h-9 ${focusStyle} ${selected
                                        ? 'bg-brand-accent font-bold text-brand-on-accent shadow-xs'
                                        : isOtherEnd
                                            ? 'bg-brand-accent/20 font-bold text-brand-accent ring-1 ring-inset ring-brand-accent/40 hover:bg-brand-accent/30'
                                            : inMonth
                                                ? `font-medium text-brand-text hover:bg-brand-surface-high ${isToday ? 'ring-1 ring-inset ring-brand-accent/70 font-bold' : ''}`
                                                : `font-normal text-brand-text-muted/40 hover:bg-brand-surface-high/60 hover:text-brand-text-muted ${isToday ? 'ring-1 ring-inset ring-brand-accent/40' : ''}`}`}>
                                    {day}
                                </button>
                            </div>;
                        })}
                    </div>
                    <div className="mt-2 flex items-center justify-between border-t border-brand-border/80 pt-1.5 text-xs font-semibold">
                        <button type="button" onClick={() => chooseDate(today)}
                            className={`min-h-9 rounded-md px-2 text-brand-accent transition-colors hover:bg-brand-accent/10 ${focusStyle}`}>
                            {t('reports_today')}
                        </button>
                        <button type="button" onClick={() => chooseDate('')} disabled={!value.date}
                            className={`min-h-9 rounded-md px-2 text-brand-text-muted transition-colors hover:bg-brand-surface-high hover:text-brand-text disabled:opacity-35 ${focusStyle}`}>
                            {t('reports_clear_date')}
                        </button>
                    </div>
                </div>
                <div className="flex min-w-0 flex-col justify-between gap-3 border-t border-brand-border bg-brand-surface p-3.5 sm:border-s sm:border-t-0 sm:p-4">
                    <div className="space-y-3">
                        <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 text-sm font-bold text-brand-text">
                                <Clock size={15} aria-hidden="true" className="text-brand-accent"/>
                                <span>{t('reports_optional_time')}</span>
                            </div>
                            {value.time && <button type="button" onClick={() => onChange(active, {...value, time: ''})}
                                className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold text-brand-text-muted transition-colors hover:bg-brand-surface-high hover:text-brand-text ${focusStyle}`}>
                                <X size={13} aria-hidden="true"/>
                                <span>{t('reports_clear_time')}</span>
                            </button>}
                        </div>
                        <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-end gap-1.5">
                            <SelectField label={t('reports_hour')} labelClassName="text-xs font-medium text-brand-text-muted" className={timeSelect}
                                disabled={!hasSelectedDate} value={hour}
                                onChange={event => onChange(active, {...value, time: `${event.target.value}:${minute || '00'}`})}>
                                <option value="" disabled>–</option>
                                {hours.map(option => <option key={option}>{option}</option>)}
                            </SelectField>
                            <span aria-hidden="true" className="flex h-10 items-center justify-center pb-0.5 text-base font-bold text-brand-text-muted">:</span>
                            <SelectField label={t('reports_minute')} labelClassName="text-xs font-medium text-brand-text-muted" className={timeSelect}
                                disabled={!hasSelectedDate} value={minute}
                                onChange={event => onChange(active, {...value, time: `${hour || '00'}:${event.target.value}`})}>
                                <option value="" disabled>–</option>
                                {minutes.map(option => <option key={option}>{option}</option>)}
                            </SelectField>
                        </div>
                    </div>
                    <div className="space-y-2 border-t border-brand-border/70 pt-3">
                        <p className="text-xs font-semibold text-brand-text-muted">{t('reports_time_presets')}</p>
                        <div className="grid grid-cols-2 gap-1.5">
                            {shiftPresets.map(preset => {
                                const presetTime = active === 'from' ? preset.fromTime : preset.toTime;
                                const presetActive = hasSelectedDate && value.time === presetTime;
                                const fallbackDisplay = active === 'from' ? '00:00' : '23:59';
                                return <button key={preset.label} type="button" disabled={!hasSelectedDate}
                                    aria-pressed={presetActive}
                                    onClick={() => onChange(active, {...value, time: presetTime})}
                                    className={`flex min-h-10 flex-col items-start justify-center rounded-lg border px-2.5 py-1.5 text-left transition-colors disabled:opacity-40 ${focusStyle} ${presetActive
                                        ? 'border-brand-accent bg-brand-accent/12 text-brand-accent'
                                        : 'border-brand-border/80 bg-brand-bg text-brand-text hover:border-brand-accent/45 hover:bg-brand-surface-high/60'}`}>
                                    <span className="text-xs font-bold leading-tight">{t(preset.label)}</span>
                                    <span className="mt-0.5 font-mono text-[11px] font-medium tabular-nums text-brand-text-muted">
                                        {presetTime || fallbackDisplay}
                                    </span>
                                </button>;
                            })}
                        </div>
                    </div>
                </div>
            </div>}
        </div>
    </div>;
}
