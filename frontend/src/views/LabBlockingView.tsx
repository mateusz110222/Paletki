import {useEffect, useRef, useState, type ReactNode} from 'react';
import {useMutation, useQuery, useQueryClient} from '@tanstack/react-query';
import {Check, ChevronDown, ChevronRight, ChevronUp, Folder, Layers3, Search, ShieldCheck} from 'lucide-react';
import type {StrainBlockingChange} from '@backend/shared/strain-blocking';
import {useAuth} from '../auth/AuthContext';
import {useTranslation} from '../i18n/LanguageContext';
import {getErrorMessage} from '../lib/errors';
import {invalidateAndBroadcast} from '../lib/queryCache';

const retryButton = 'min-h-11 rounded-lg border border-brand-border px-4 text-sm font-bold hover:bg-brand-surface-high disabled:opacity-50';
const rules = [
    {value: null, label: 'lab_policy_inherit'},
    {value: true, label: 'lab_policy_on'},
    {value: false, label: 'lab_policy_off'},
] as const;

function PolicyRow({name, rule, blocking, busy, feedback, onSave}: {
    name: string;
    rule: boolean | null;
    blocking: boolean;
    busy: boolean;
    feedback: ReactNode;
    onSave: (value: boolean | null) => void;
}) {
    const {t} = useTranslation();
    return <div className="flex flex-col gap-3 px-4 py-3 sm:px-5 @min-[34rem]:flex-row @min-[34rem]:items-center @min-[34rem]:justify-between">
        <div className="min-w-0">
            <p className="wrap-anywhere text-sm font-bold">{name}</p>
            <p className="mt-0.5 flex items-center gap-1.5 text-xs text-brand-text-muted">
                <span aria-hidden="true" className={`size-2 rounded-full ${blocking ? 'bg-brand-accent' : 'bg-brand-text-muted/50'}`}/>
                {t(blocking ? 'lab_policy_effective_on' : 'lab_policy_effective_off')} · {t(rules.find(item => item.value === rule)!.label)}
            </p>
            {feedback}
        </div>
        <div role="group" aria-label={`${t('lab_policy_rule')}: ${name}`}
            className="grid grid-cols-3 gap-1 rounded-lg border border-brand-border/70 bg-brand-bg/55 p-1 @min-[34rem]:inline-grid @min-[34rem]:shrink-0">
            {rules.map(({value, label}) => <button key={label} type="button" aria-pressed={rule === value} disabled={busy}
                onClick={() => {if (rule !== value) onSave(value);}}
                className="min-h-10 rounded-md px-2 text-xs font-semibold text-brand-text-muted hover:text-brand-text focus-visible:outline-2 focus-visible:outline-brand-accent aria-pressed:bg-brand-surface-high aria-pressed:text-brand-display aria-pressed:shadow-sm disabled:opacity-65 sm:px-3">
                {t(label)}
            </button>)}
        </div>
    </div>;
}

export function LabBlockingView() {
    const {apiClient, user} = useAuth();
    const {t, language} = useTranslation();
    const queryClient = useQueryClient();
    const [projectId, setProjectId] = useState<number>();
    const [search, setSearch] = useState('');
    const projectList = useRef<HTMLUListElement>(null);
    const [listScroll, setListScroll] = useState<'more' | 'end' | null>(null);
    const query = useQuery({
        queryKey: ['lab-strain-blocking', user?.username, language],
        queryFn: () => apiClient.pallet.GetStrainBlocking({acceptLanguage: language}),
        retry: false,
    });
    const mutation = useMutation({
        mutationFn: (change: StrainBlockingChange) => apiClient.pallet.UpdateStrainBlocking({...change, acceptLanguage: language}),
        onError: () => queryClient.invalidateQueries({queryKey: ['lab-strain-blocking']}),
        onSuccess: () => invalidateAndBroadcast(queryClient, [['lab-strain-blocking'], ['lab-strain']]),
    });
    const projectCount = query.data?.projects.length ?? 0;
    useEffect(() => {
        const list = projectList.current;
        if (!list) {
            setListScroll(null);
            return;
        }
        const measure = () => {
            const remaining = list.scrollHeight - list.clientHeight;
            setListScroll(remaining <= 1 ? null : list.scrollTop >= remaining - 1 ? 'end' : 'more');
        };
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(list);
        list.addEventListener('scroll', measure, {passive: true});
        return () => {
            list.removeEventListener('scroll', measure);
            observer.disconnect();
        };
    }, [projectCount, search]);

    if (query.isPending) return <p role="status" className="text-sm text-brand-text-muted">{t('lab_loading')}</p>;
    if (query.isError || !query.data) return <div role="alert" className="flex flex-wrap items-center gap-3 text-sm">
        {mutation.isSuccess && <strong>{language === 'pl' ? 'Zapisano, ale nie udało się odświeżyć ustawień.' : 'Saved, but refresh failed.'}</strong>}
        {!mutation.isSuccess && <span>{t('lab_error')}</span>}
        <button type="button" className={retryButton} disabled={query.isFetching} onClick={() => void query.refetch()}>{t('lab_retry')}</button>
    </div>;

    const {blocking, projects, models} = query.data;
    const term = search.trim().toLocaleLowerCase(language);
    const visibleProjects = projects.filter(item => item.name.toLocaleLowerCase(language).includes(term));
    const project = visibleProjects.find(item => item.id === projectId) ?? visibleProjects[0];
    const pl = language === 'pl';
    const ruleLabel = (value: boolean | null) => t(rules.find(rule => rule.value === value)!.label);
    const save = (change: Omit<StrainBlockingChange, 'expected_revision'>) => {
        const defaults = new Map(projects.map(item => [item.id, item.blocking]));
        const affected = models.reduce((total, model) => {
            const inherited = defaults.get(model.project_id);
            const before = blocking && (model.blocking ?? inherited ?? true);
            const global = change.scope === 'global' ? change.blocking : blocking;
            const parent = change.scope === 'project' && change.id === model.project_id ? change.blocking : inherited;
            const override = change.scope === 'model' && change.id === model.id ? change.blocking : model.blocking;
            return total + (before !== (global && (override ?? parent ?? true)) ? model.pallet_count : 0);
        }, 0);
        const target = change.scope === 'global' ? 'LAB / FIS' : change.scope === 'project' ? project.name
            : project.name + ' / ' + models.find(item => item.id === change.id)?.name;
        if (window.confirm(target + ' → ' + ruleLabel(change.blocking) + '\n' +
            (pl ? 'Liczba palet ze zmianą reguły blokowania' : 'Pallets with a changed blocking policy') + ' • ' + affected)) {
            mutation.mutate({...change, expected_revision: query.data!.revision,
                expected_project_id: change.scope === 'model' ? project.id : undefined});
        }
    };
    const projectModels = models.filter(model => model.project_id === project?.id);
    const projectRule = project?.blocking ?? true;
    const feedback = (scope: StrainBlockingChange['scope'], id?: number) => {
        if (mutation.variables?.scope !== scope || mutation.variables.id !== id) return null;
        if (mutation.isError) return <p role="alert" className="mt-1 text-xs text-rose-400">{getErrorMessage(mutation.error, t('lab_policy_save_error'))}</p>;
        if (mutation.isSuccess) return <p role="status" className="mt-1 flex items-center gap-1 text-xs text-brand-text-muted">
            <Check size={13} aria-hidden="true"/>{t('lab_policy_saved')}
        </p>;
        return <p role="status" className="mt-1 text-xs text-brand-text-muted">{t('btn_saving')}</p>;
    };

    return <section className="space-y-4" aria-label={t('lab_blocking_title')}>
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-brand-border/70 bg-brand-surface p-4 sm:p-6">
            <div className="flex items-start gap-3">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-brand-border/60 bg-brand-bg/50 text-brand-accent"><ShieldCheck size={20} aria-hidden="true"/></span>
                <div>
                    <h1 id="lab-global-blocking" className="font-bold">{t('lab_global_blocking')}</h1>
                    <p className="mt-1 max-w-prose text-sm text-brand-text-muted">{t('lab_global_blocking_help')}</p>
                    {feedback('global')}
                </div>
            </div>
            <button type="button" role="switch" aria-checked={blocking} aria-labelledby="lab-global-blocking"
                disabled={mutation.isPending} onClick={() => save({scope: 'global', blocking: !blocking})}
                className="inline-flex min-h-11 items-center gap-3 rounded-lg border border-brand-border px-3 text-sm font-semibold hover:bg-brand-surface-high disabled:opacity-50">
                {t(blocking ? 'lab_blocking_on' : 'lab_blocking_off')}
                <span aria-hidden="true" className={`flex h-6 w-11 items-center rounded-full border p-0.5 transition-colors ${blocking ? 'border-brand-accent bg-brand-accent' : 'border-brand-border bg-brand-bg'}`}>
                    <span className={`size-4 rounded-full transition-transform ${blocking ? 'translate-x-5 bg-brand-on-accent' : 'bg-brand-text-muted'}`}/>
                </span>
            </button>
        </div>

        <div className="grid items-start gap-4 lg:grid-cols-[minmax(14rem,1fr)_minmax(0,2.4fr)]">
            <section aria-labelledby="lab-projects-title" className="overflow-hidden rounded-2xl border border-brand-border/70 bg-brand-surface">
                <header className="space-y-3 border-b border-brand-border/60 p-4">
                    <h2 id="lab-projects-title" className="flex items-center gap-2 font-bold">
                        <Folder size={17} aria-hidden="true"/>{t('catalog_projects')}
                        <span className="ml-auto rounded-md border border-brand-border/70 bg-brand-bg/55 px-2 py-0.5 text-xs tabular-nums text-brand-text-muted">
                            {visibleProjects.length === projects.length ? projects.length : `${visibleProjects.length} / ${projects.length}`}
                        </span>
                    </h2>
                    <label className="flex h-11 items-center gap-2 rounded-lg border border-brand-border/70 bg-brand-bg/60 px-3 focus-within:border-brand-accent">
                        <Search size={16} aria-hidden="true" className="shrink-0 text-brand-text-muted"/>
                        <input type="search" aria-label={t('lab_policy_project_search')} placeholder={t('lab_policy_project_search')}
                            value={search} onChange={event => setSearch(event.target.value)} className="w-full min-w-0 bg-transparent text-sm outline-none"/>
                    </label>
                </header>
                {visibleProjects.length === 0
                    ? <p className="p-4 text-sm text-brand-text-muted">{t(projects.length === 0 ? 'lab_policy_no_projects' : 'catalog_empty')}</p>
                    : <ul id="lab-project-list" ref={projectList} className="max-h-44 space-y-0.5 overflow-y-auto p-2 motion-safe:scroll-smooth lg:max-h-[30rem]">
                        {visibleProjects.map(item => <li key={item.id}>
                            <button type="button" aria-pressed={project?.id === item.id} disabled={mutation.isPending}
                                onClick={() => setProjectId(item.id)}
                                className="flex min-h-11 w-full items-center justify-between gap-3 rounded-lg px-3 text-left text-sm font-semibold text-brand-text-muted hover:bg-brand-surface-high aria-pressed:bg-brand-accent/10 aria-pressed:text-brand-text">
                                <span className="wrap-anywhere">{item.name}</span><ChevronRight size={16} aria-hidden="true" className="shrink-0"/>
                            </button>
                        </li>)}
                    </ul>}
                {listScroll && <button type="button" aria-controls="lab-project-list"
                    className="flex min-h-11 w-full items-center justify-center gap-2 border-t border-brand-border/70 bg-brand-bg/55 px-3 text-xs font-bold text-brand-text-muted hover:bg-brand-surface-high hover:text-brand-text focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-accent"
                    onClick={() => {
                        const list = projectList.current;
                        if (!list) return;
                        if (listScroll === 'end') list.scrollTo({top: 0});
                        else list.scrollBy({top: list.clientHeight - 44});
                    }}>
                    {listScroll === 'end' ? <ChevronUp size={16} aria-hidden="true"/> : <ChevronDown size={16} aria-hidden="true"/>}
                    {t(listScroll === 'end' ? 'lab_policy_projects_back_to_top' : 'lab_policy_projects_scroll_down')}
                </button>}
            </section>
            {project && <section aria-labelledby="lab-project-policy-title" className="@container overflow-hidden rounded-2xl border border-brand-border/70 bg-brand-surface">
                <header className="border-b border-brand-border/60 p-4 sm:p-5">
                    <h2 id="lab-project-policy-title" className="wrap-anywhere text-lg font-bold">{project.name}</h2>
                    <p className="mt-1 text-sm text-brand-text-muted">{t('lab_policy_scope_help')}</p>
                </header>
                <PolicyRow name={t('lab_policy_whole_project')} rule={project.blocking} blocking={blocking && projectRule}
                    busy={mutation.isPending} feedback={feedback('project', project.id)}
                    onSave={value => save({scope: 'project', id: project.id, blocking: value})}/>
                <h3 className="flex items-center gap-2 border-y border-brand-border/60 bg-brand-bg/35 px-4 py-3 text-sm font-semibold sm:px-5">
                    <Layers3 size={16} aria-hidden="true"/>{t('lab_policy_models')}
                </h3>
                <div className="divide-y divide-brand-border/60">
                    {projectModels.length === 0 && <p className="px-4 py-3 text-sm text-brand-text-muted sm:px-5">{t('lab_policy_no_models')}</p>}
                    {projectModels.map(model => <PolicyRow key={model.id} name={model.name} rule={model.blocking}
                        blocking={blocking && (model.blocking ?? projectRule)} busy={mutation.isPending} feedback={feedback('model', model.id)}
                        onSave={value => save({scope: 'model', id: model.id, blocking: value})}/>)}
                </div>
            </section>}
        </div>

    </section>;
}

export function LabHistoryView() {
    const {apiClient,user} = useAuth();
    const {t,language} = useTranslation();
    const pl = language === 'pl';
    const query = useQuery({
        queryKey:['lab-strain-blocking',user?.username,language],
        queryFn:()=>apiClient.pallet.GetStrainBlocking({acceptLanguage:language}),
        retry:false,
    });
    const label = (value:boolean|null) => t(rules.find(rule=>rule.value===value)!.label);
    return <section className="mx-auto max-w-4xl rounded-2xl border border-brand-border bg-brand-surface p-5">
        <header className="flex items-center justify-between gap-3">
            <h2 className="font-bold">{pl ? 'Ostatnie zmiany blokowania FIS' : 'Latest FIS blocking changes'}</h2>
            <button className={retryButton} disabled={query.isFetching} onClick={()=>void query.refetch()}>{t('btn_refresh_pallets')}</button>
        </header>
        {query.isError ? <p role="alert">{t('lab_error')}</p> : query.isPending ? <p>{t('lab_loading')}</p>
            : !query.data.history.length ? <p className="py-10 text-center text-sm text-brand-text-muted">{pl ? 'Nie zmieniono jeszcze żadnej reguły.' : 'No rules have been changed yet.'}</p>
            : <ol className="mt-4 divide-y divide-brand-border">{query.data.history.map(item=><li key={item.revision} className="flex flex-wrap items-center justify-between gap-3 py-4 text-sm">
                <div className="min-w-0 wrap-anywhere"><strong>{item.target_name}</strong>
                    <p className="text-xs text-brand-text-muted">{item.changed_by} · {new Date(item.changed_at).toLocaleString(language)}</p></div>
                <span className="rounded-lg bg-brand-bg px-3 py-2">{label(item.old_rule)} → <strong className="text-brand-accent">{label(item.new_rule)}</strong></span>
            </li>)}</ol>}
    </section>;
}
