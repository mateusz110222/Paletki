import React, {useCallback, useLayoutEffect, useRef, useState} from 'react';
import {NavLink} from 'react-router';
import {ListChecks, PanelLeftOpen, PanelLeftClose, BookOpen, FlaskConical, FolderTree, BarChart3, LayoutDashboard, LucideIcon, Scan, Tv, Wrench, X, Code2} from 'lucide-react';
import {useTranslation} from '../i18n/LanguageContext.tsx';

function supportsTopLayerExit(el: HTMLDialogElement) {
    return typeof CSS !== 'undefined'
        && CSS.supports('overlay', 'auto')
        && CSS.supports('transition-behavior', 'allow-discrete')
        && getComputedStyle(el).transitionProperty.split(/,\s*/).includes('overlay');
}

interface NavItem {
    path: string;
    label: string;
    icon: LucideIcon;
}

interface SidebarProps {
    username?: string;
    canManagePallets: boolean;
    isMaintenanceOnly: boolean;
    canAccessMaintenance: boolean;
    canAccessLab: boolean;
    mobileOpen?: boolean;
    onMobileClose?: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
    username,
    canManagePallets,
    isMaintenanceOnly,
    canAccessMaintenance,
    canAccessLab,
    mobileOpen = false,
    onMobileClose = () => undefined,
}) => {
    const {t, language} = useTranslation();
    const [compact, setCompact] = useState(() => {
        try { return localStorage.getItem('sidebar.compact') === '1'; } catch { return false; }
    });
    const mobileDialog = useRef<HTMLDialogElement>(null);
    const closeTimer = useRef<number | null>(null);
    const closeSeq = useRef(0);
    const toggleLabel = language === 'pl' ? (compact ? 'Rozwiń menu' : 'Zwiń menu') : (compact ? 'Expand menu' : 'Collapse menu');
    const [closing, setClosing] = useState(false);
    const showDrawerContent = mobileOpen || closing;

    const finishClosing = useCallback((seq?: number) => {
        if (seq !== undefined && seq !== closeSeq.current) return;
        if (closeTimer.current !== null) {
            window.clearTimeout(closeTimer.current);
            closeTimer.current = null;
        }
        const dialog = mobileDialog.current;
        if (dialog) {
            delete dialog.dataset.closing;
            if (dialog.open) dialog.close();
        }
        setClosing(false);
    }, []);

    const closeMobileDialog = useCallback(() => {
        const dialog = mobileDialog.current;
        if (!dialog || !dialog.open) {
            onMobileClose();
            return;
        }
        const seq = ++closeSeq.current;
        setClosing(true);
        onMobileClose();
        if (closeTimer.current !== null) window.clearTimeout(closeTimer.current);
        if (supportsTopLayerExit(dialog)) {
            dialog.close();
            const running = dialog.getAnimations?.({subtree: true}) ?? [];
            if (running.length === 0) {
                finishClosing(seq);
                return;
            }
            void Promise.allSettled(running.map(anim => anim.finished)).then(() => finishClosing(seq));
        } else {
            dialog.dataset.closing = '';
            const running = dialog.getAnimations?.({subtree: true}) ?? [];
            if (running.length === 0) {
                finishClosing(seq);
                return;
            }
            void Promise.allSettled(running.map(anim => anim.finished)).then(() => finishClosing(seq));
        }
        closeTimer.current = window.setTimeout(() => finishClosing(seq), 350);
    }, [finishClosing, onMobileClose]);

    useLayoutEffect(() => {
        const dialog = mobileDialog.current;
        if (!mobileOpen || !dialog) return;
        const desktop = window.matchMedia('(min-width: 64rem)');
        const closeOnDesktop = () => {
            if (!desktop.matches) return;
            closeSeq.current++;
            finishClosing();
            onMobileClose();
        };
        if (desktop.matches) {
            closeSeq.current++;
            finishClosing();
            onMobileClose();
            return;
        }
        // Invalidate any in-flight close animation completion from a previous close.
        closeSeq.current++;
        if (closeTimer.current !== null) {
            window.clearTimeout(closeTimer.current);
            closeTimer.current = null;
        }
        delete dialog.dataset.closing;
        if (!dialog.open) dialog.showModal();
        desktop.addEventListener('change', closeOnDesktop);
        return () => {
            desktop.removeEventListener('change', closeOnDesktop);
        };
    }, [mobileOpen, finishClosing, onMobileClose]);

    useLayoutEffect(() => () => {
        closeSeq.current++;
        if (closeTimer.current !== null) window.clearTimeout(closeTimer.current);
    }, []);

    const navItems: NavItem[] = [
        ...(canManagePallets ? [{path: '/catalog', label: t('nav_catalog'), icon: FolderTree}] : []),
        ...(canManagePallets ? [{path: '/admin', label: t('nav_admin'), icon: LayoutDashboard}] : []),
        ...(canManagePallets ? [{path:'/fis-outbox',label:'FIS Outbox',icon:ListChecks}] : []),
        ...(!isMaintenanceOnly ? [{path: '/operator', label: t('nav_operator'), icon: Scan}] : []),
        ...(canAccessMaintenance ? [{path: '/maintenance', label: t('nav_maintenance'), icon: Wrench}] : []),
        ...(canAccessLab ? [{path: '/lab', label: 'LAB', icon: FlaskConical}] : []),
        ...(canAccessMaintenance ? [{path: '/reports', label: t('nav_reports'), icon: BarChart3}] : []),
        {path: '/dashboards', label: t('nav_dashboards'), icon: Tv},
        {path: '/documentation', label: t('nav_documentation'), icon: BookOpen},
    ];

    const adminDestination = () => {
        try {
            const filters = sessionStorage.getItem('admin.filters.' + username);
            return filters?.startsWith('?') ? '/admin' + filters : '/admin';
        } catch { return '/admin'; }
    };
    const navigation = (onNavigate?: () => void) => (
        <nav className="flex-1 overflow-y-auto p-3 xl:p-4 space-y-1">
            {navItems.map((item) => {
                const Icon = item.icon;
                return (
                    <NavLink
                        key={item.path} title={item.label} aria-label={item.label}
                        to={item.path === '/admin' ? adminDestination() : item.path}
                        onClick={onNavigate}
                        className={({isActive}) =>
                            `app-nav-link w-full flex items-center gap-2.5 xl:gap-3 px-3 xl:px-4 py-2.5 xl:py-3 rounded text-xs font-bold uppercase tracking-wider transition-all ${
                                isActive
                                    ? 'bg-brand-accent/15 text-brand-accent border-l-4 border-brand-accent'
                                    : 'text-brand-text-muted hover:bg-brand-surface-high hover:text-brand-text'
                            }`
                        }
                    >
                        <Icon size={16} className="shrink-0"/>
                        {item.label}
                    </NavLink>
                );
            })}
        </nav>
    );

    const authorFooter = (
        <div className="border-t border-brand-border/60 p-3.5 bg-brand-surface/40">
            <div className="flex items-center gap-3 rounded-lg border border-brand-border/50 bg-brand-surface-high/30 p-2.5 transition-colors hover:border-brand-accent/40">
                <div className="flex size-8 shrink-0 items-center justify-center rounded-md border border-brand-accent/30 bg-brand-accent/15 text-brand-accent">
                    <Code2 size={16} />
                </div>
                <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold uppercase tracking-wider text-brand-text-muted">
                        {t('sidebar_author_role')}
                    </p>
                    <p className="truncate text-xs font-bold text-brand-text">
                        Mateusz Zieliński
                    </p>
                </div>
            </div>
        </div>
    );

    return <>
        <aside data-compact={compact} className="hidden lg:flex flex-col w-60 xl:w-64 motion-safe:transition-[width] bg-brand-surface border-r border-brand-border h-dvh sticky top-0 shrink-0">
            <div className="flex min-h-20 items-center justify-between gap-2 border-b border-brand-border p-4">
                {!compact && <div>
                    <span className="block text-lg font-black tracking-wider text-brand-accent">{t('app_name')}</span>
                    <span className="block text-xs text-brand-text-muted">{language === 'pl' ? 'Zarządzanie paletami' : 'Pallet management'}</span>
                </div>}
                <button type="button" className="grid size-10 shrink-0 place-items-center rounded-xl text-brand-text-muted hover:bg-brand-surface-high hover:text-brand-text"
                    aria-expanded={!compact} aria-label={toggleLabel} title={toggleLabel}
                    onClick={() => {
                        setCompact(!compact);
                        try { localStorage.setItem('sidebar.compact', compact ? '0' : '1'); } catch { /* optional preference */ }
                    }}>
                    {compact ? <PanelLeftOpen size={19}/> : <PanelLeftClose size={19}/>}
                </button>
            </div>
            {navigation()}
            {authorFooter}
        </aside>

        <dialog
            ref={mobileDialog}
            id="mobile-navigation"
            aria-label={t('nav_open')}
            className="mobile-drawer fixed inset-y-0 left-0 right-auto m-0 h-dvh max-h-none w-[min(20rem,88vw)] max-w-none overflow-hidden border-r border-brand-border bg-brand-surface p-0 text-brand-text shadow-2xl"
            onCancel={event => { event.preventDefault(); closeMobileDialog(); }}
            onClick={event => { if (event.target === event.currentTarget) closeMobileDialog(); }}
        >
            {showDrawerContent && (
                <div className="flex h-full w-full flex-col">
                    <div className="flex items-center justify-between border-b border-brand-border p-5">
                        <span className="text-lg font-black tracking-wider text-brand-accent">{t('app_name')}</span>
                        <button
                            type="button"
                            onClick={closeMobileDialog}
                            className="flex size-10 items-center justify-center rounded-lg border border-brand-border text-brand-text-muted hover:bg-brand-surface-high hover:text-brand-text"
                            aria-label={t('nav_close')}
                        >
                            <X size={20}/>
                        </button>
                    </div>
                    {navigation(closeMobileDialog)}
                    {authorFooter}
                </div>
            )}
        </dialog>
    </>;
};
