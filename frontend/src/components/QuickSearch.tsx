import {useEffect,useRef,useState} from 'react';
import {Link} from 'react-router';
import {useQuery} from '@tanstack/react-query';
import {ArrowRight, Search, X, Package} from 'lucide-react';
import {useAuth} from '../auth/AuthContext';
import {useTranslation} from '../i18n/LanguageContext';

export function QuickSearch() {
    const {apiClient,canManagePallets,isMaintenanceOnly,canAccessMaintenance,canAccessLab} = useAuth();
    const {t,language} = useTranslation();
    const pl = language==='pl';
    const title = pl ? 'Szybkie wyszukiwanie' : 'Quick search';
    const dialog = useRef<HTMLDialogElement>(null);
    const input = useRef<HTMLInputElement>(null);
    const [text,setText] = useState('');
    const [query,setQuery] = useState('');
    const term = text.trim();
    const open = () => {
        dialog.current?.showModal();
        input.current?.focus();
    };
    useEffect(()=>{
        const shortcut = (event:KeyboardEvent) => {
            if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase()!=='k') return;
            event.preventDefault();
            if (!document.querySelector('dialog[open],.modal-overlay[data-state="open"]')) open();
        };
        window.addEventListener('keydown',shortcut);
        return ()=>window.removeEventListener('keydown',shortcut);
    },[]);
    useEffect(()=>{
        const timer = setTimeout(()=>setQuery(term),200);
        return ()=>clearTimeout(timer);
    },[term]);
    const results = useQuery({
        queryKey:['pallets','quick',query,language],
        enabled:query.length>=2 && term===query,
        queryFn:({signal})=>apiClient.with({requestInit:{signal}}).pallet.GetAllPallets({query,limit:10,acceptLanguage:language}),
        retry:false,
    });
    const links = [
        ...(canManagePallets ? [['/admin',t('nav_admin')],['/catalog',t('nav_catalog')],['/fis-outbox','FIS Outbox']] : []),
        ...(!isMaintenanceOnly ? [['/operator',t('nav_operator')]] : []),
        ...(canAccessMaintenance ? [['/maintenance',t('nav_maintenance')],['/maintenance/service',t('maintenance_service_title')],
            ['/maintenance/washing',t('washing_scanner_title')],['/reports',t('nav_reports')]] : []),
        ...(canAccessLab ? [['/lab','LAB'],['/lab/table',t('lab_table_title')],['/lab/scan',t('lab_scan_title')],
            ['/lab/blocking',t('lab_blocking_title')],['/lab/history',pl?'Historia zmian LAB':'LAB change history']] : []),
        ['/dashboards',t('nav_dashboards')],['/documentation',t('nav_documentation')],
    ].filter(([,label])=>label.toLocaleLowerCase(language).includes(term.toLocaleLowerCase(language)));
    const target = canManagePallets ? '/admin?searchTerm=' : isMaintenanceOnly ? '/maintenance/service?searchTerm=' : '/operator?palletID=';
    const row = 'flex min-h-11 items-center gap-3 rounded-lg px-3 py-2 text-sm font-semibold hover:bg-brand-surface-high focus-visible:bg-brand-surface-high';
    const close = ()=>dialog.current?.close();
    const waiting = term.length>=2 && (term!==query || results.isPending);
    return <>
        <button type="button" onClick={open} aria-keyshortcuts="Control+k Meta+k" aria-label={title} title={title}
            className="ml-auto flex size-11 shrink-0 items-center justify-center gap-2 rounded-xl border border-brand-border bg-brand-surface text-brand-text-muted hover:text-brand-accent md:w-auto md:px-3">
            <Search size={18}/><kbd className="hidden text-xs md:inline">Ctrl K</kbd>
        </button>
        <dialog ref={dialog} aria-label={title} onClose={()=>{setText('');setQuery('');}}
            onClick={e=>{if(e.target===e.currentTarget) close();}}
            onKeyDown={event=>{
                const items = [input.current,...event.currentTarget.querySelectorAll('a')];
                const index = items.indexOf(document.activeElement as HTMLAnchorElement);
                if(index<0) return;
                if(event.key==='Enter' && index===0) {
                    event.preventDefault();
                    if(term && (!waiting || !links.length)) items[1]?.click();
                }
                if(event.key==='ArrowDown' || event.key==='ArrowUp'){
                    event.preventDefault();
                    items[index+(event.key==='ArrowDown'?1:-1)]?.focus();
                }
            }}
            className="ui-dialog fixed inset-x-0 top-[10dvh] bottom-auto mx-auto my-0 w-[min(34rem,94vw)] rounded-2xl border border-brand-border bg-brand-surface p-0 text-brand-text shadow-xl">
            <div className="p-4 sm:p-5">
                <header className="mb-3 flex items-center justify-between"><strong>{title}</strong>
                    <button className="grid size-10 place-items-center rounded-lg hover:bg-brand-surface-high" aria-label={t('btn_cancel')} onClick={close}><X size={18}/></button>
                </header>
                <input ref={input} id="quick-code" type="search" autoComplete="off" maxLength={50} value={text} onChange={e=>setText(e.target.value)}
                    aria-label={title} placeholder={pl?'Numer palety, projekt, model lub widok…':'Pallet ID, project, model or page…'}
                    className="mb-3 h-11 w-full rounded-xl border border-brand-border bg-brand-bg px-3 text-sm focus:border-brand-accent"/>
                <div className="max-h-[50dvh] space-y-1 overflow-y-auto">
                    {term.length>=2 && (waiting ? <p className="p-2 text-sm" role="status">{t('features_loading')}</p> :
                        results.isError ? <button className={row} onClick={()=>void results.refetch()}>{t('lab_retry')}</button> :
                        results.data?.pallets.slice(0,10).map(p=><Link className={row} key={p.pallet_id} to={target+encodeURIComponent(p.pallet_id)} onClick={close}>
                            <Package size={16} className="shrink-0 text-brand-accent"/><span className="font-mono wrap-anywhere">{p.pallet_id}</span>
                            <span className="ml-auto truncate text-xs text-brand-text-muted">{p.project} · {p.model}</span>
                        </Link>))}
                    {term && !links.length && <Link className={row} to={target+encodeURIComponent(term)} onClick={close}><Search size={16}/>{pl?'Szukaj':'Search'} · <span className="truncate">{term}</span></Link>}
                    {links.map(([path,label])=><Link key={path} to={path} className={row} onClick={close}><ArrowRight size={16}/>{label}</Link>)}
                </div>
            </div>
        </dialog>
    </>;
}
