export function palletHistoryDestination(area: 'admin' | 'maintenance' | 'reports', palletId: string, search = '') {
    return {
        to: {pathname: `/${area}/pallets/${encodeURIComponent(palletId)}/history`, search},
        state: {backToPreviousEntry: true},
    };
}
