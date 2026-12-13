import {useState} from 'react';
import {useQuery} from '@tanstack/react-query';
import {ChevronDown, RefreshCw} from 'lucide-react';
import {useAuth} from '../auth/AuthContext';
import {useTranslation} from '../i18n/LanguageContext';

export function FisOutboxView() {
    const {apiClient} = useAuth();
    const {t, language} = useTranslation();
    const pl = language === 'pl';
    const [queue,setQueue] = useState<{group?: 'pending'|'retrying'|'dead'; offset:number}>({offset:0});
    const [selected,setSelected] = useState('');
    const monitor = useQuery({
        queryKey:['pallets','sync-monitor',selected,queue],
        queryFn:()=>apiClient.pallet.GetSyncMonitor(selected ? [selected] : [],queue.group,queue.offset),
        retry:false, refetchInterval:60000,
    });
    const sync = monitor.isError ? undefined : monitor.data;
    const latest = sync?.latest?.[0];
    const labels: Record<string,string> = pl
        ? {completed:'Zakończono',processing:'W toku',pending:'W kolejce',dead:'Błąd'}
        : {completed:'Completed',processing:'Processing',pending:'Queued',dead:'Failed'};
    return (
    <section aria-label="FIS Outbox" className="rounded-xl border border-brand-border bg-brand-surface p-4 text-sm">
        <header className="flex items-center justify-between gap-2">
            <h2 className="font-black">{pl ? 'Zadania synchronizacji' : 'Synchronization jobs'}</h2>
            <button className="rounded-lg border border-brand-border p-2" onClick={() => void monitor.refetch()} disabled={monitor.isFetching}
                aria-label={pl ? 'Odśwież kolejkę' : 'Refresh queue'}><RefreshCw size={16} className={monitor.isFetching ? 'animate-spin' : ''}/></button>
        </header>
        <div className="my-3 grid gap-2 sm:grid-cols-3">
            {(['pending','retrying','dead'] as const).map((group,i) => <button key={group} aria-expanded={queue.group===group}
                onClick={() => setQueue({group:queue.group===group ? undefined : group,offset:0})}
                className="flex items-center gap-3 rounded-xl border border-brand-border bg-brand-bg p-3 text-left hover:border-brand-accent/50 aria-expanded:border-brand-accent">
                <span className={['size-2 rounded-full bg-indigo-400','size-2 rounded-full bg-amber-400','size-2 rounded-full bg-rose-400'][i]}/>
                <span className="flex-1 font-semibold">{(pl ? ['Oczekujące','Ponawiane','Zakończone błędem'] : ['Pending','Retrying','Failed'])[i]}</span>
                <strong className="text-xl tabular-nums">{sync?.[group] ?? '—'}</strong>
                <ChevronDown size={16} className={queue.group===group ? 'rotate-180' : ''}/>
            </button>)}
        </div>
        {monitor.isError && <p role="alert">{pl ? 'Nie udało się pobrać zadań. Odśwież kolejkę.' : 'Unable to load jobs. Refresh the queue.'}</p>}
        {queue.group && sync && <div className="mb-3 divide-y divide-brand-border">
            {sync.jobs?.map(job => <div key={job.id} className="grid items-center gap-2 py-3 text-xs sm:grid-cols-4">
                <strong className="font-mono text-sm wrap-anywhere">{job.pallet_id}</strong>
                <span>#{job.id} · {job.operation}</span>
                <span>{pl ? 'Próby' : 'Attempts'} · {job.attempts}{job.status==='processing' && (pl ? ' · W toku' : ' · Processing')}</span>
                <span>{job.status==='pending' ? (pl ? 'Zaplanowano' : 'Scheduled') : (pl ? 'Utworzono' : 'Created')} · {new Date(job.status==='pending' ? job.available_at : job.created_at).toLocaleString(language)}</span>
            </div>)}
            {!sync.jobs?.length && <p className="py-3 text-brand-text-muted">{pl ? 'Brak zadań na tej stronie' : 'No jobs on this page'}</p>}
            {(queue.offset>0 || sync[queue.group]>10) && <div className="flex justify-end gap-3 pt-2">
                {[-10,10].map(step => <button key={step} disabled={step<0 ? !queue.offset : queue.offset+10>=sync![queue.group!]}
                    onClick={() => setQueue({...queue,offset:queue.offset+step})} className="min-h-10 px-2 disabled:opacity-40">
                    {step<0 ? (pl ? 'Wstecz' : 'Previous') : (pl ? 'Dalej' : 'Next')}</button>)}
            </div>}
        </div>}
        <form className="my-4 flex flex-wrap items-center gap-3 border-t border-brand-border pt-4" onSubmit={e=>{
            e.preventDefault();
            const id = String(new FormData(e.currentTarget).get('id') ?? '').trim().toUpperCase();
            if (id === selected) void monitor.refetch();
            else setSelected(id);
        }}>
            <input name="id" maxLength={50} placeholder={t('col_pallet_id')} aria-label={t('col_pallet_id')}
                className="min-h-11 max-w-full rounded-lg border border-brand-border bg-brand-bg px-3 font-mono"/>
            <button className="min-h-11 rounded-lg bg-brand-accent px-4 font-bold text-brand-on-accent">{pl ? 'Sprawdź ostatnią operację' : 'Check last operation'}</button>
            {selected && sync && <span role="status">{selected} · {latest ? labels[latest.status] : (pl ? 'Brak wpisu' : 'No record')}</span>}
        </form>
        {sync && <footer className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-brand-text-muted">
            <span>PostgreSQL · {sync.database_ms} ms</span>
            {(['fis','ldap'] as const).map(key => {
                const sample = sync?.[key];
                return <span key={key}>{key.toUpperCase()} · {sample
                    ? [sample.ok ? 'OK' : (pl ? 'Błąd' : 'Error'),sample.ms,'ms ·',new Date(sample.at).toLocaleString(language)].join(' ')
                    : (pl ? 'Brak pomiaru' : 'No sample')}</span>;
            })}
        </footer>}
    </section>
    );
}
