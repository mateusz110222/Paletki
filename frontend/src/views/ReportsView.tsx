import {currentShift} from '../lib/currentShift';
import {useEffect, useId, useLayoutEffect, useRef, useState} from 'react';
import {useQuery} from '@tanstack/react-query';
import {Link, useLocation, useSearchParams} from 'react-router';
import {palletHistoryDestination} from '../lib/palletHistoryNavigation';
import {Download, FileSpreadsheet, RefreshCw, ArrowRight, FilterX, Search, SlidersHorizontal, X} from 'lucide-react';
import {PALLET_STATUSES, type PalletStatus} from '@backend/shared/types';
import type {ReportRow} from '@backend/shared/types';
import {useAuth} from '../auth/AuthContext';
import {useTranslation, type TranslationKey} from '../i18n/LanguageContext';
import {PalletStatusSpan} from '../components/PalletStatusSpan';
import {InputField, SelectField} from '../components/FormFields';
import {Pagination} from '../components/Pagination';
import {getErrorMessage} from '../lib/errors';
import {ReportDateRange} from '../components/ReportDateRange';
import {SavedReportFilters} from '../components/SavedReportFilters';
import {
    clearedReportFilters, editReportBoundary, palletStatus, readReportScope,
    reportDatePresets, saveReportScope, updateReportScope, warsawDate,
} from '../lib/reportScope';

const presets: {label: TranslationKey; previous?: PalletStatus; status?: PalletStatus; changesOnly?: boolean; washedOnly?: boolean}[] = [
    {label: 'reports_preset_all'},
    {label: 'reports_preset_changes', changesOnly: true},
    {label: 'reports_preset_washed', washedOnly: true},
    {label: 'reports_preset_repaired', previous: 'Damaged', status: 'Active'},
    {label: 'reports_preset_unblocked', previous: 'Blocked', status: 'Active'},
    {label: 'reports_preset_washing', status: 'Washing_Required'},
    {label: 'reports_preset_damaged', status: 'Damaged'},
    {label: 'reports_preset_blocked', status: 'Blocked'},
];

const defaultPageSize = 50;
const allowedPageSizes = [25, 50, 100, 200] as const;
const statusFieldClass = 'flex min-w-0 flex-col gap-1.5 min-[360px]:max-[419px]:col-span-2';
const datePresetLabels: Record<typeof reportDatePresets[number], TranslationKey> = {
    today: 'reports_today',
    yesterday: 'reports_date_yesterday',
    last_7_days: 'reports_date_last_7_days',
    this_week: 'reports_date_this_week',
    previous_week: 'reports_date_previous_week',
    this_month: 'reports_date_this_month',
};
const datePresetOptions = reportDatePresets.filter(preset => preset !== 'last_7_days');
const presetButtonClass = 'min-h-10 rounded-lg border px-3 text-xs font-bold transition-colors disabled:opacity-50';
const presetButtonTone = (selected: boolean) => selected
    ? 'border-brand-accent bg-brand-accent/10 text-brand-accent'
    : 'border-brand-border bg-brand-bg text-brand-text-muted hover:border-brand-accent/50 hover:text-brand-text';
const dateLabel = (date: string, language: string) => new Date(`${date}T00:00:00Z`)
    .toLocaleDateString(language, {dateStyle: 'medium', timeZone: 'UTC'});
// Normalize only the picker search, including Polish Ł.
const searchName = (name: string) => name.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replaceAll('ł', 'l');

function formatReportDescription(description: string, defectLabel: string | null): string | null {
    const trimmed = description.trim();
    if (!trimmed) return defectLabel ? null : '—';
    if (!defectLabel) return description;
    if (trimmed === defectLabel) return null;
    const suffix = ` — ${defectLabel}`;
    if (trimmed.endsWith(suffix)) {
        const prefix = trimmed.slice(0, -suffix.length).trim();
        return prefix || null;
    }
    const index = description.indexOf(suffix);
    if (index !== -1) {
        const cleaned = `${description.slice(0, index)}${description.slice(index + suffix.length)}`.trim();
        return cleaned || null;
    }
    return description;
}

export function ReportsView() {
    const {apiClient, user} = useAuth();
    const {t, language} = useTranslation();
    const {search} = useLocation();
    const [params, setParams] = useSearchParams();
    const palletSearchId = useId();
    const dialog = useRef<HTMLDialogElement>(null);
    const [filtersOpen, setFiltersOpen] = useState(false);
    const [reportDay, setReportDay] = useState(() => warsawDate());
    const [draftDay, setDraftDay] = useState(reportDay);
    const [authorSearch, setAuthorSearch] = useState('');
    const [editingBoundary, setEditingBoundary] = useState<'from' | 'to' | null>(null);
    const [draftParams, setDraftParams] = useState(() => new URLSearchParams());
    const requestedLimit = Number(params.get('limit'));
    const pageSize = (allowedPageSizes as readonly number[]).includes(requestedLimit) ? requestedLimit : defaultPageSize;
    const {datePreset, from, to, fromTime, toTime, authors, palletId, previous, status, changesOnly, washedOnly, hasFilters, invalidDates}
        = readReportScope(params, reportDay);
    const [palletSearch, setPalletSearch] = useState(palletId);
    const draft = readReportScope(draftParams, draftDay);
    const requestedOffset = Number(params.get('offset'));
    const offset = Number.isSafeInteger(requestedOffset) && requestedOffset > 0 && requestedOffset % pageSize === 0 ? requestedOffset : 0;
    const currentPage = Math.floor(offset / pageSize) + 1;
    const [exporting, setExporting] = useState(false);
    const [exportError, setExportError] = useState('');
    const filters = {mode: 'history' as const, from: from || undefined, to: to || undefined,
        from_time: fromTime || undefined, to_time: toTime || undefined, pallet_id: palletId || undefined,
        author: authors.length ? authors : undefined, previous_status: previous, statuses: status,
        changes_only: changesOnly || undefined, washed_only: washedOnly || undefined, acceptLanguage: language};
    const ownName = user?.FullName;
    const authorQuery = useQuery({queryKey: ['report-authors'], enabled: filtersOpen,
        queryFn: () => apiClient.pallet.GetReportAuthors()});
    const nameSearch = searchName(authorSearch.trim());
    const shownAuthors = [...new Set([...(authorQuery.data?.authors ?? []), ...draft.authors])]
        .filter(name => searchName(name).includes(nameSearch)).sort((a, b) => a.localeCompare(b, language));
    const onlyMine = authors.length === 1 && authors[0] === ownName;
    const authorSummary = onlyMine ? t('reports_only_mine')
        : authors.length === 1 ? authors[0]
            : t('reports_author_summary', {count: authors.length});

    useEffect(() => {
        setPalletSearch(palletId);
    }, [palletId]);

    useEffect(() => {
        const trimmed = palletSearch.trim();
        if (trimmed === palletId) return;
        const timer = window.setTimeout(() => {
            setExportError('');
            setParams(current => updateReportScope(current, {pallet_id: trimmed || undefined}), {replace: true});
        }, 250);
        return () => window.clearTimeout(timer);
    }, [palletSearch, palletId, setParams]);
    const query = useQuery({queryKey: ['reports', filters, offset, pageSize], enabled: !invalidDates,
        queryFn: () => apiClient.pallet.GetReports({...filters, offset, limit: pageSize})});
    const totalItems = query.data?.total_count;
    const totalPages = totalItems !== undefined
        ? Math.max(1, Math.ceil(totalItems / pageSize))
        : (query.data?.next_offset !== undefined ? currentPage + 1 : currentPage);
    const statusLabel = (value: string) => {
        if (value === 'NEW') return t('reports_status_new');
        if (value === 'DELETED') return t('reports_status_deleted');
        return palletStatus(value) ? t(`status_${value.toLowerCase()}` as TranslationKey) : value;
    };
    const headers = [t('col_pallet_id'), t('reports_current_metadata'), t('reports_model_metadata'),
        t('reports_machine_metadata'), t('reports_previous'), t('reports_next_status'), `${t('reports_date')} (Europe/Warsaw)`,
        t('defect_label'), t('report_description'), t('reports_operator')];
    function applyParams(next: URLSearchParams) {
        setExportError('');
        setParams(next, {replace: true});
    }
    function updateParams(values: Record<string, string | undefined>) {
        applyParams(updateReportScope(params, values));
    }
    function editScope(values: Record<string, string | string[] | undefined>) {
        setDraftParams(current => updateReportScope(current, values));
    }
    function openFilters() {
        setDraftDay(warsawDate());
        setDraftParams(updateReportScope(params, {}));
        setEditingBoundary(null);
        setAuthorSearch('');
        setFiltersOpen(true);
        dialog.current?.showModal();
    }
    function applyDraft() {
        const today = warsawDate();
        setDraftDay(today);
        if (readReportScope(draftParams, today).invalidDates) return;
        setReportDay(today);
        applyParams(updateReportScope(draftParams, {}));
        dialog.current?.close();
    }
    function refreshReport() {
        const today = warsawDate();
        if (datePreset && today !== reportDay) {
            setReportDay(today);
            const refreshed = readReportScope(params, today);
            if (from !== refreshed.from || to !== refreshed.to) {
                updateParams({offset: undefined});
                return;
            }
        }
        if (!invalidDates) void query.refetch();
    }
    const exportController = useRef<AbortController | null>(null);
    const tableScrollRef = useRef<HTMLDivElement>(null);
    const hasRows = !invalidDates && Boolean(query.data?.rows.length);
    useLayoutEffect(() => {
        const scroller = tableScrollRef.current;
        const header = scroller?.querySelector('thead');
        const frame = scroller?.parentElement;
        if (!scroller || !header || !frame) return;
        const updateScrollbar = () => {
            frame.style.setProperty('--admin-header-height', `${header.getBoundingClientRect().height}px`);
            frame.style.setProperty('--admin-scrollbar-width', `${scroller.offsetWidth - scroller.clientWidth}px`);
        };
        const observer = new ResizeObserver(updateScrollbar);
        observer.observe(header);
        observer.observe(scroller);
        updateScrollbar();
        return () => observer.disconnect();
    }, [hasRows, query.data?.rows.length]);
    const [progress,setProgress] = useState(0);
    const [analysis,setAnalysis] = useState<{label:string; groups:[string, number[]][] }[]>([]);
    const scopeKey = JSON.stringify(filters);
    useEffect(() => {
        setAnalysis([]);
        setExportError('');
        return () => exportController.current?.abort();
    }, [scopeKey]);
    async function exportReport(analyze = false) {
        if (exporting || invalidDates) return;
        const controller = new AbortController();
        exportController.current = controller;
        const {signal} = controller;
        const client = apiClient.with({requestInit:{signal}});
        setProgress(0);
        setExporting(true); setExportError('');
        try {
            const rows: ReportRow[] = [];
            let processed = 0;
            const projects = new Map<string,number[]>();
            const days = new Map<string,number[]>();
            const day = new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Warsaw'});
            const count = (groups: Map<string,number[]>, name:string, row: ReportRow) => {
                const counts = groups.get(name) ?? [0,0,0,0];
                counts[0]++;
                if (row.previous_status !== row.status) {
                    if (row.status === 'Damaged') counts[1]++;
                    if (row.status === 'Washing_Required') counts[2]++;
                    if (row.status === 'Blocked') counts[3]++;
                }
                groups.set(name,counts);
            };
            let beforeTimestamp: string | undefined;
            let beforeId: number | undefined;
            let nextOffset: number | undefined = 0;
            do {
                const page = await client.pallet.GetReports({
                    ...filters,
                    limit: 200,
                    ...(beforeTimestamp && beforeId !== undefined
                        ? {before_timestamp: beforeTimestamp, before_id: beforeId}
                        : {offset: nextOffset}),
                });
                signal.throwIfAborted();
                if (analyze) {
                    for (const row of page.rows) {
                        count(projects,row.project,row);
                        count(days,day.format(new Date(row.timestamp)),row);
                    }
                } else rows.push(...page.rows);
                processed += page.rows.length;
                setProgress(processed);
                if (page.next_before_timestamp && page.next_before_id !== undefined) {
                    beforeTimestamp = page.next_before_timestamp;
                    beforeId = page.next_before_id;
                    nextOffset = undefined;
                } else {
                    beforeTimestamp = undefined;
                    beforeId = undefined;
                    nextOffset = page.next_offset;
                }
            } while ((beforeTimestamp && beforeId !== undefined) || nextOffset !== undefined);
            if (analyze) {
                const sorted = (groups:Map<string,number[]>) => [...groups.entries()].sort(([a],[b]) => a.localeCompare(b));
                setAnalysis([{label:t('col_project'),groups:sorted(projects)},
                    {label:t('reports_date'),groups:sorted(days)}]);
                return;
            }
            const {createReportWorkbook} = await import('../lib/reportWorkbook');
            const blob = await createReportWorkbook(rows, {sheet: t('reports_history'),
                headers, status: statusLabel, other: t('op_other_fault_type')});
            signal.throwIfAborted();
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url; link.download = `PalletX_history_${from || 'all'}_${to || 'all'}.xlsx`;
            document.body.appendChild(link); link.click(); link.remove();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
        } catch (e) {if (!signal.aborted) setExportError(getErrorMessage(e, t('reports_error')));}
        finally {exportController.current = null; setExporting(false);}
    }
    const savedQuery = saveReportScope(draft);
    const renderStatus = (value: string, row: ReportRow, before = false) => {
        const knownStatus = palletStatus(value);
        const blockReason = before && row.previous_block_reason !== undefined ? row.previous_block_reason : row.block_reason;
        return knownStatus ? <PalletStatusSpan status={knownStatus} block_reason={knownStatus === 'Damaged' ? row.damage_reason : blockReason}/>
            : <span className="text-xs font-semibold text-brand-text-muted">{statusLabel(value)}</span>;
    };
    return <div className="space-y-5 text-brand-text">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-brand-border bg-brand-surface px-3 py-2.5 sm:px-5">
            <div className="flex min-w-0 basis-full flex-wrap items-center gap-2.5 sm:flex-1">
                <button type="button" aria-haspopup="dialog" disabled={exporting}
                    onClick={openFilters}
                    className={`inline-flex min-h-11 shrink-0 items-center gap-2 rounded-xl border px-3 text-sm font-bold disabled:opacity-40 ${hasFilters ? 'border-brand-accent bg-brand-accent/10 text-brand-accent' : 'border-brand-border hover:bg-brand-surface-high'}`}>
                    <SlidersHorizontal size={16} aria-hidden="true"/>{t('reports_filters')}
                </button>
                <div className="relative flex min-h-11 min-w-[min(100%,11rem)] flex-1 items-center rounded-xl border border-brand-border bg-brand-bg px-3 transition-colors focus-within:border-brand-accent sm:max-w-72">
                    <label htmlFor={palletSearchId} className="sr-only">{t('reports_search_pallet')}</label>
                    <Search size={15} aria-hidden="true" className="shrink-0 text-brand-text-muted"/>
                    <input
                        id={palletSearchId}
                        name="pallet_id"
                        type="text"
                        value={palletSearch}
                        disabled={exporting}
                        maxLength={100}
                        placeholder={t('reports_search_pallet')}
                        onChange={event => setPalletSearch(event.target.value)}
                        onKeyDown={event => {
                            if (event.key === 'Enter') {
                                event.preventDefault();
                                updateParams({pallet_id: palletSearch.trim() || undefined});
                            }
                        }}
                        className="min-w-0 flex-1 bg-transparent px-2 font-mono text-sm text-brand-text outline-none placeholder:font-sans placeholder:text-brand-text-muted"
                    />
                    {palletSearch && <button type="button" aria-label={t('reports_search_pallet_clear')}
                        onClick={() => {setPalletSearch(''); updateParams({pallet_id: undefined});}}
                        className="flex size-7 shrink-0 items-center justify-center rounded-md text-brand-text-muted hover:bg-brand-surface-high hover:text-brand-text">
                        <X size={14} aria-hidden="true"/>
                    </button>}
                </div>
            </div>
            {exporting ? <button className="min-h-11 rounded-xl border border-brand-border px-4 text-sm" onClick={() => exportController.current?.abort()}>
                {progress}{totalItems !== undefined && ' / ' + totalItems} · {language === 'pl' ? 'Anuluj' : 'Cancel'}</button>
                : <button className="min-h-11 rounded-xl border border-brand-border px-4 text-sm font-bold" disabled={invalidDates || query.isError || !query.data?.rows.length}
                    aria-expanded={analysis.length>0} onClick={() => analysis.length ? setAnalysis([]) : void exportReport(true)}>{analysis.length ? (language==='pl' ? 'Zamknij analizę' : 'Close analysis') : language === 'pl' ? 'Analiza wyników' : 'Analyze results'}</button>}
            <button type="button" disabled={exporting || invalidDates || query.isPending || query.isError || !query.data?.rows.length} onClick={() => void exportReport()} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-brand-accent px-5 text-xs font-black text-brand-on-accent transition-colors hover:bg-brand-accent/90 disabled:opacity-40"><Download size={17}/>{t(exporting ? 'reports_exporting' : 'reports_export')}</button>
        </div>
        <dialog ref={dialog} aria-labelledby="report-scope-title" onClose={() => {setEditingBoundary(null); setFiltersOpen(false);}}
            className="ui-dialog fixed inset-0 m-auto max-h-[calc(100dvh-1.5rem)] w-[calc(100%-1.5rem)] max-w-2xl flex-col overflow-hidden rounded-2xl border border-brand-border bg-brand-surface p-0 text-brand-text shadow-2xl open:flex">
            <header className="flex shrink-0 items-center justify-between gap-3 border-b border-brand-border bg-brand-surface-high/25 px-4 py-2.5 sm:px-5">
                <h2 id="report-scope-title" className="flex items-center gap-2 text-base font-bold"><SlidersHorizontal size={17} aria-hidden="true"/>{t('reports_filters')}</h2>
                <button type="button" aria-label={t('btn_close')} onClick={() => dialog.current?.close()}
                    className="flex size-9 items-center justify-center rounded-lg text-brand-text-muted hover:bg-brand-surface-high hover:text-brand-text">
                    <X size={18} aria-hidden="true"/>
                </button>
            </header>
            <div className="min-h-0 space-y-5 overflow-y-auto p-4 sm:p-5">
                <fieldset disabled={exporting} className="min-w-0">
                    <legend className="mb-2 text-xs font-bold uppercase tracking-wider text-brand-text-muted">{t('reports_date_presets')}</legend>
                    <div className="flex flex-wrap gap-2">
                        <button type="button" className={presetButtonClass} onClick={() => editScope({date_preset:undefined,...currentShift()})}>
                            {language === 'pl' ? 'Bieżąca zmiana' : 'Current shift'} · 06/14/22</button>
                        {datePresetOptions.map(preset => <button key={preset} type="button" aria-pressed={draft.datePreset === preset}
                            onClick={() => {
                                setEditingBoundary(null);
                                setDraftDay(warsawDate());
                                editScope({date_preset: preset, from: undefined, to: undefined, from_time: undefined, to_time: undefined});
                            }}
                            className={`${presetButtonClass} ${presetButtonTone(draft.datePreset === preset)}`}>
                            {t(datePresetLabels[preset])}
                        </button>)}
                    </div>
                </fieldset>
                <ReportDateRange from={{date: draft.from, time: draft.fromTime}} to={{date: draft.to, time: draft.toTime}}
                    active={editingBoundary} onActiveChange={setEditingBoundary}
                    onChange={(boundary, {date, time}) => setDraftParams(current => editReportBoundary(current, draftDay, boundary, date, time))}/>
                <fieldset disabled={exporting} className="min-w-0 space-y-2">
                    <legend className="mb-2 text-xs font-bold uppercase tracking-wider text-brand-text-muted">{t('reports_operator')}</legend>
                    <div className="flex flex-wrap gap-2">
                        {ownName && <button type="button" aria-pressed={draft.authors.length === 1 && draft.authors[0] === ownName}
                            onClick={() => {setAuthorSearch(''); editScope({author: [ownName]});}}
                            className={`${presetButtonClass} ${presetButtonTone(draft.authors.length === 1 && draft.authors[0] === ownName)}`}>
                            {t('reports_only_mine')}
                        </button>}
                        <button type="button" aria-pressed={draft.authors.length === 0}
                            onClick={() => {setAuthorSearch(''); editScope({author: undefined});}}
                            className={`${presetButtonClass} ${presetButtonTone(draft.authors.length === 0)}`}>
                            {t('reports_all_authors')}
                        </button>
                    </div>
                    <InputField type="search" label={t('reports_search_author')} labelClassName="sr-only"
                        placeholder={t('reports_search_author')} autoComplete="off" value={authorSearch} onChange={event => setAuthorSearch(event.target.value)}/>
                    {authorQuery.isPending && filtersOpen && <p role="status" className="text-xs text-brand-text-muted">{t('features_loading')}</p>}
                    {authorQuery.isError && <p role="alert" className="text-xs text-red-300">{t('reports_authors_error')}</p>}
                    {authorQuery.isSuccess && shownAuthors.length === 0 && <p role="status" className="text-xs text-brand-text-muted">{t('reports_no_authors')}</p>}
                    {shownAuthors.length > 0 && <ul className="grid max-h-36 overflow-y-auto rounded-lg border border-brand-border bg-brand-bg p-1 sm:grid-cols-2">
                        {shownAuthors.map(name => <li key={name}>
                            <label className="flex min-h-9 cursor-pointer items-center gap-2 rounded-md px-2 text-sm hover:bg-brand-surface-high">
                                <input type="checkbox" className="size-4 shrink-0 accent-brand-accent" checked={draft.authors.includes(name)}
                                    onChange={event => editScope({author: event.target.checked
                                        ? [...draft.authors, name]
                                        : draft.authors.filter(author => author !== name)})}/>
                                <span className="min-w-0 break-words">{name}</span>
                            </label>
                        </li>)}
                    </ul>}
                </fieldset>
                <fieldset disabled={exporting} className="min-w-0">
                    <legend className="mb-2 text-xs font-bold uppercase tracking-wider text-brand-text-muted">{t('reports_presets')}</legend>
                    <div className="flex flex-wrap gap-2">
                        {presets.map(preset => {
                            const selected = preset.previous === draft.previous && preset.status === draft.status
                                && Boolean(preset.changesOnly) === draft.changesOnly
                                && Boolean(preset.washedOnly) === draft.washedOnly;
                            return <button key={preset.label} type="button" aria-pressed={selected}
                                onClick={() => editScope({previous: preset.previous, status: preset.status, changes: preset.changesOnly ? '1' : undefined, washed: preset.washedOnly ? '1' : undefined})}
                                className={`${presetButtonClass} ${presetButtonTone(selected)}`}>
                                {t(preset.label)}
                            </button>;
                        })}
                    </div>
                </fieldset>
                <div className="grid gap-4 min-[360px]:grid-cols-2">
                    <SelectField label={t('reports_previous')} fieldClassName={statusFieldClass} value={draft.previous ?? ''} onChange={e => editScope({previous: e.target.value, changes: undefined, washed: undefined})}>
                        <option value="">{t('reports_any_status')}</option>
                        {PALLET_STATUSES.map(value => <option key={value} value={value}>{statusLabel(value)}</option>)}
                    </SelectField>
                    <SelectField label={t('reports_next_status')} fieldClassName={statusFieldClass} value={draft.status ?? ''} onChange={e => editScope({status: e.target.value, changes: undefined, washed: undefined})}>
                        <option value="">{t('reports_any_status')}</option>
                        {PALLET_STATUSES.map(value => <option key={value} value={value}>{statusLabel(value)}</option>)}
                    </SelectField>
                </div>
                {draft.invalidDates && <p role="alert" className="text-sm font-semibold text-red-400">{t('reports_invalid_dates')}</p>}
                {user && <SavedReportFilters key={user.username} username={user.username}
                    query={draft.invalidDates ? '' : savedQuery.toString()} disabled={exporting}
                    onApply={query => {
                        setEditingBoundary(null);
                        setDraftDay(warsawDate());
                        setAuthorSearch('');
                        setDraftParams(updateReportScope(new URLSearchParams(query), {}));
                    }}/>}
            </div>
            <footer className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-brand-border bg-brand-surface px-4 py-2.5 text-xs text-brand-text-muted sm:px-5">
                <button type="button" disabled={!draft.hasFilters} onClick={() => {setEditingBoundary(null); setAuthorSearch(''); editScope(clearedReportFilters);}} className="flex min-h-9 items-center gap-1.5 px-2 font-bold transition-colors hover:text-brand-accent disabled:opacity-40"><FilterX size={14} aria-hidden="true"/>{t('reports_clear')}</button>
                <button type="button" disabled={draft.invalidDates} onClick={applyDraft}
                    className="min-h-10 rounded-lg bg-brand-accent px-3 font-bold text-brand-on-accent hover:bg-brand-accent/90 disabled:opacity-40">{t('reports_apply')}</button>
            </footer>
        </dialog>
        {(invalidDates || query.isError || exportError) && <p role="alert" className="rounded-xl border border-red-400/30 bg-red-400/10 p-4 text-sm text-red-300">{invalidDates ? t('reports_invalid_dates') : exportError || getErrorMessage(query.error, t('reports_error'))}</p>}
        <section className="min-w-0 overflow-hidden rounded-2xl border border-brand-border bg-brand-surface">
            <header className="flex flex-wrap items-center justify-between gap-3 border-b border-brand-border px-5 py-4">
                <div className="min-w-0">
                    <h2 className="text-sm font-black text-brand-text">{t('reports_results')}{!query.isError && !invalidDates && totalItems !== undefined && ' · ' + totalItems.toLocaleString(language)}</h2>
                    <p className="mt-1 text-xs text-brand-text-muted">{t('reports_metadata')}</p>
                    {(datePreset || authors.length > 0) && <ul className="mt-2 flex flex-wrap gap-2 text-xs text-brand-text">
                        {datePreset && <li className="rounded-md bg-brand-bg px-2 py-1">
                            {t(datePresetLabels[datePreset])} · {dateLabel(from, language)}{from !== to && ` – ${dateLabel(to, language)}`}
                        </li>}
                        {authors.length > 0 && <li className="min-w-0 break-words rounded-md bg-brand-bg px-2 py-1" title={authors.join(', ')}>{authorSummary}</li>}
                    </ul>}
                </div>
                <button type="button" disabled={query.isFetching || exporting || (invalidDates && !datePreset)} aria-label={t('reports_refresh')} onClick={refreshReport} className="rounded-lg border border-brand-border p-2 text-brand-text-muted transition-colors hover:border-brand-accent/40 hover:text-brand-accent disabled:opacity-40"><RefreshCw size={15} className={query.isFetching ? 'animate-spin' : ''}/></button>
            </header>
            {query.isPending && !invalidDates && <div role="status" className="space-y-3 p-6"><p className="text-xs text-brand-text-muted">{t('features_loading')}</p>{[1,2,3].map(row => <div key={row} className="h-12 animate-pulse rounded-lg bg-brand-surface-high/50"/>)}</div>}
            {!invalidDates && !query.isPending && !query.isError && query.data?.rows.length === 0 && <div className="px-6 py-16 text-center"><FileSpreadsheet size={30} className="mx-auto text-brand-text-muted"/><p className="mt-4 text-sm font-semibold text-brand-text-muted">{t('reports_empty')}</p>{hasFilters && <button type="button" onClick={() => updateParams(clearedReportFilters)} className="mt-3 text-xs font-bold text-brand-accent">{t('reports_clear')}</button>}</div>}
            {analysis.length>0 && <button className="mx-4 mt-3 min-h-10 rounded-lg border border-brand-border px-3 text-sm font-bold" onClick={() => setAnalysis([])}>
                × {language==='pl' ? 'Ukryj analizę' : 'Hide analysis'}</button>}
            {analysis.map(({label, groups}) => <details open key={label} className="p-4 text-xs">
                <summary className="cursor-pointer font-bold">{label} · {groups.length}</summary>
                <p className="py-2 text-brand-text-muted">{language === 'pl' ? 'Wpisy / nowe uszkodzenia / do mycia / blokady' : 'Rows / new damage / washing required / blocks'}</p>
                <div className="max-h-60 overflow-auto">{groups.map(([name,counts]) => <p key={name} className="flex justify-between gap-2 border-t border-brand-border py-2">
                    <span className="wrap-anywhere">{name}</span><strong className="shrink-0 tabular-nums">{counts.join(' / ')}</strong>
                </p>)}</div>
            </details>)}
            {hasRows && <div className="admin-table-frame relative"><div ref={tableScrollRef} className="admin-table-scroll relative max-h-[65dvh] overflow-auto"><table className="report-table w-full min-w-[850px] text-left text-xs"><thead className="text-xs uppercase tracking-wider text-brand-text-muted"><tr>{[t('col_pallet_id'),t('col_project')+' / '+t('col_model'),t('label_machine'),t('reports_previous'),t('reports_next_status'),t('reports_date'),t('report_description'),t('reports_operator')].map(header => <th key={header} scope="col" className="whitespace-nowrap px-3 py-3 font-bold">{header}</th>)}</tr></thead>
                <tbody className="divide-y divide-brand-border/60">{query.data?.rows.map(row => <tr key={row.id} className="align-top transition-colors hover:bg-brand-surface-high/25">
                    <td data-label={t('col_pallet_id')} className="whitespace-nowrap px-3 py-3.5 font-mono text-sm font-black">
                        <Link {...palletHistoryDestination('reports', row.pallet_id, search)}
                            aria-label={t('reports_open_history', {id: row.pallet_id})}
                            className="inline-flex items-center gap-1.5 rounded-sm text-brand-accent underline underline-offset-4 hover:text-brand-text">
                            {row.pallet_id}<ArrowRight size={13} aria-hidden="true"/>
                        </Link>
                    </td>
                    <td data-label={t('col_project')} className="px-3 py-3.5"><p className="whitespace-nowrap font-bold text-brand-text">{row.project}</p><p className="mt-1 whitespace-nowrap text-xs text-brand-text-muted">{row.model}</p></td>
                    <td data-label={t('label_machine')} className="px-3 py-3.5"><span className="rounded-md border border-brand-border bg-brand-bg px-2 py-1 font-mono text-xs font-bold text-brand-text-muted">{row.machine}</span></td>
                    <td data-label={t('reports_previous')} className="px-3 py-3.5">{row.previous_status ? renderStatus(row.previous_status, row, true) : '—'}</td>
                    <td data-label={t('reports_next_status')} className="px-3 py-3.5">{renderStatus(row.status, row)}{row.previous_status === row.status && <p className="mt-1 text-xs text-brand-text-muted">{t('reports_status_unchanged')}</p>}</td>
                    <td data-label={t('reports_date')} className="whitespace-nowrap px-3 py-3.5 font-mono text-xs"><p>{new Date(row.timestamp).toLocaleDateString(language,{timeZone:'Europe/Warsaw'})}</p><p className="mt-1 text-brand-text-muted">{new Date(row.timestamp).toLocaleTimeString(language,{timeZone:'Europe/Warsaw'})}</p></td>
                    <td data-label={t('report_description')} className="min-w-44 max-w-sm px-3 py-3.5">{(() => {
                        const defectLabel = row.defect ? (row.defect === 'Other' ? t('op_other_fault_type') : row.defect) : null;
                        const description = formatReportDescription(row.description, defectLabel);
                        return <>
                            {defectLabel && <p className={description ? 'mb-1 text-sm font-bold text-brand-text' : 'text-sm font-bold text-brand-text'}>{defectLabel}</p>}
                            {description && <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-brand-text-muted">{description}</p>}
                        </>;
                    })()}</td>
                    <td data-label={t('reports_operator')} className="px-3 py-3.5 text-xs font-semibold text-brand-text-muted">{row.operator}</td>
                </tr>)}</tbody></table></div></div>}
            <Pagination
                currentPage={currentPage}
                totalPages={totalPages}
                totalItems={totalItems}
                pageSize={pageSize}
                pageSizes={allowedPageSizes}
                onPageSizeChange={size => updateParams({limit: size === defaultPageSize ? undefined : String(size), offset: undefined})}
                onPageChange={page => updateParams({offset: page > 1 ? String((page - 1) * pageSize) : undefined})}
            />
        </section>
    </div>;
}
