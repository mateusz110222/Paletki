import {ViewBoundary} from '../components/ViewBoundary';
import React, {useCallback, useEffect, useState, type ReactNode} from 'react';
import {QuickSearch} from '../components/QuickSearch';
import {Outlet, useLocation} from 'react-router';
import {useAuth} from '../auth/AuthContext.tsx';
import {useTranslation} from '../i18n/LanguageContext.tsx';
import {DisplayPreferences} from '../components/DisplayPreferences';
import {Sidebar} from './Sidebar.tsx';
import {ArrowLeft, Menu} from 'lucide-react';
import {useDocumentMetadata} from '../hooks/useDocumentMetadata.ts';
import {BackLink} from '../components/BackLink';

export const MainLayout: React.FC<{children?: ReactNode}> = ({children}) => {
    const {user, isGuest, canManagePallets, isMaintenanceOnly, canAccessMaintenance, canAccessLab, accessGroups, logout} = useAuth();
    const {t, language} = useTranslation();
    const location = useLocation();

    useEffect(() => {
        if (!canManagePallets || location.pathname !== '/admin') return;
        try { sessionStorage.setItem('admin.filters.' + user?.username, location.search); } catch { /* optional */ }
    },[location,canManagePallets,user?.username]);
    const [mobileNavOpen, setMobileNavOpen] = useState(false);
    const closeMobileNav = useCallback(() => setMobileNavOpen(false), []);

    const getPageTitle = (pathname: string) => {
        if (pathname.startsWith('/reports/pallets/') && pathname.endsWith('/history')) {
            return {title: t('history_page_title'), sub: t('history_page_subtitle'),
                back: {to: '/reports' + location.search, label: t('reports_back')}};
        }
        if ((pathname.startsWith('/admin/pallets/') || pathname.startsWith('/maintenance/pallets/')) && pathname.endsWith('/history')) {
            return {
                title: t('history_page_title'),
                sub: t('history_page_subtitle'),
                back: pathname.startsWith('/maintenance/')
                    ? {to: '/maintenance/history', label: t('history_back_to_lookup')}
                    : {to: '/admin' + location.search, label: t('history_back_to_admin')},
            };
        }
        const maintenanceBack = {to: '/maintenance', label: t('maintenance_back')};
        const labBack = {to: '/lab', label: t('lab_back')};
        switch (pathname) {
            case '/documentation':
                return {title: t('nav_documentation'), sub: t('documentation_subtitle')};
            case '/fis-outbox':
                return {title:'FIS Outbox',sub:language==='pl' ? 'Monitorowanie synchronizacji palet z FIS' : 'Monitor pallet synchronization with FIS'};
            case '/catalog':
                return {title: t('nav_catalog'), sub: t('catalog_subtitle')};
            case '/admin':
                return {title: t('panel_admin_title'), sub: t('panel_admin_subtitle')};
            case '/operator':
                return {title: t('panel_operator_title'), sub: t('panel_operator_subtitle')};
            case '/dashboards':
                return {title: t('nav_dashboards'), sub: t('dashboard_hub_intro')};
            case '/maintenance/service':
                return {title: t('maintenance_service_title'), sub: t('panel_maint_subtitle'), back: maintenanceBack};
            case '/maintenance/history':
                return {title: t('maintenance_history_title'), sub: t('maintenance_history_description'), back: maintenanceBack};
            case '/maintenance/washing':
                return {title: t('washing_scanner_title'), sub: t('washing_scanner_intro'), back: maintenanceBack};
            case '/maintenance/defects':
                return {title: t('defects_title'), sub: t('maintenance_defects_description'), back: maintenanceBack};
            case '/reports':
                return {title: t('reports_title'), sub: t('reports_intro')};
            case '/maintenance':
                return {title: t('maintenance_hub_title'), sub: t('maintenance_hub_intro')};
            case '/lab':
                return {title: t('lab_title'), sub: t('lab_subtitle')};
            case '/lab/table':
                return {title: t('lab_title'), sub: t('lab_table_title'), back: labBack};
            case '/lab/scan':
                return {title: t('lab_title'), sub: t('lab_scan_title'), back: labBack};
            case '/lab/history':
                return {title:t('lab_title'),sub:language==='pl' ? 'Historia zmian' : 'Change history',back:labBack};
            case '/lab/blocking':
                return {title: t('lab_title'), sub: t('lab_blocking_title'), back: labBack};
            case '/live':
                return {title: t('panel_live_title'), sub: t('panel_live_subtitle')};
            default:
                return {title: '', sub: ''};
        }
    };

    const {title, sub, back} = getPageTitle(location.pathname.replace(/\/+$/, ''));
    useDocumentMetadata(
        title ? `PalletX | ${title}` : 'PalletX',
        sub || t('app_meta_description'),
        language,
    );

    return (
        <div
            className="staff-screen flex flex-col lg:flex-row min-h-screen bg-brand-bg text-brand-text font-sans selection:bg-brand-accent selection:text-brand-on-accent">
            <Sidebar username={user?.username} canManagePallets={canManagePallets} isMaintenanceOnly={isMaintenanceOnly}
                     canAccessMaintenance={canAccessMaintenance} canAccessLab={canAccessLab}
                     mobileOpen={mobileNavOpen} onMobileClose={closeMobileNav}/>

            <main className="staff-main min-w-0 flex-1 p-3 sm:p-5 xl:p-8 space-y-4 xl:space-y-6 w-full">
                {/* Top Header */}
                <div
                    className="flex flex-wrap justify-between items-center gap-3 pb-3 xl:pb-4 border-b border-brand-border/50">
                    <div className="flex min-w-0 flex-1 items-start gap-2 sm:gap-3">
                        <button
                            type="button"
                            onClick={event => {
                                event.currentTarget.focus();
                                setMobileNavOpen(true);
                            }}
                            className="lg:hidden mt-0.5 flex size-11 shrink-0 items-center justify-center rounded-xl border border-brand-border bg-brand-surface text-brand-accent transition-colors hover:bg-brand-surface-high"
                            aria-label={t('nav_open')}
                            aria-controls="mobile-navigation"
                            aria-expanded={mobileNavOpen}
                        >
                            <Menu size={22}/>
                        </button>
                        {back && <BackLink to={back.to} label={back.label}
                            className="flex size-11 shrink-0 items-center justify-center rounded-xl border border-brand-border bg-brand-surface text-brand-text-muted transition-colors hover:border-brand-accent/50 hover:text-brand-accent focus-visible:outline-2 focus-visible:outline-brand-accent">
                            <ArrowLeft size={19} aria-hidden="true"/>
                        </BackLink>}
                        <div className="min-w-0">
                            <h2 className="text-base sm:text-xl xl:text-2xl wrap-anywhere font-extrabold text-brand-text">{title}</h2>
                            <p className="mt-0.5 hidden sm:block text-sm font-medium text-brand-text-muted xl:mt-1">{sub}</p>
                        </div>
                    </div>

                    <QuickSearch/>
                    <div className="min-w-0 max-w-full">
                        <DisplayPreferences account={user ? {name: user.FullName, subtitle: isGuest ? t('guest_department') : accessGroups.join(' · '), logout} : undefined}/>
                    </div>
                </div>

                {/* Dynamic Widoki (Admin, Operator, Maintenance, Live) */}
                <ViewBoundary animate>{children ?? <Outlet/>}</ViewBoundary>
            </main>
        </div>
    );
};
