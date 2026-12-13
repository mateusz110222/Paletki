import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {renderToStaticMarkup} from 'react-dom/server';
import {MemoryRouter} from 'react-router';
import {LanguageProvider} from '../src/i18n/LanguageContext';
import {MaintenanceHubView} from '../src/views/MaintenanceHubView';
import {palletHistoryDestination} from '../src/lib/palletHistoryNavigation';

test('maintenance offers four destinations in a two-column grid including shared history lookup', () => {
    const html = renderToStaticMarkup(<LanguageProvider><MemoryRouter><MaintenanceHubView/></MemoryRouter></LanguageProvider>);
    const destinations = Array.from(html.matchAll(/href="([^"]+)"/g), match => match[1]);
    assert.deepEqual(destinations, ['/maintenance/service', '/maintenance/washing', '/maintenance/defects', '/maintenance/history']);
    assert.match(html, /@min-\[43rem\]:grid-cols-2/);
    assert.doesNotMatch(html, /grid-cols-3/);
    assert.match(html, /Historia paletki/);
});

test('pallet history uses the previous entry for every in-app source and a fallback for direct visits', async context => {
    Object.defineProperty(globalThis, 'window', {configurable: true, value: {location: {origin: 'http://qa.test'}}});
    context.after(() => {Reflect.deleteProperty(globalThis, 'window');});
    const [{AuthProvider}, {MainLayout}] = await Promise.all([
        import('../src/auth/AuthContext'), import('../src/layout/MainLayout'),
    ]);
    const renderHistoryHeader = (initialEntries: React.ComponentProps<typeof MemoryRouter>['initialEntries']) => renderToStaticMarkup(
        <LanguageProvider><AuthProvider><MemoryRouter initialEntries={initialEntries}>
            <QueryClientProvider client={new QueryClient()}><MainLayout/></QueryClientProvider>
        </MemoryRouter></AuthProvider></LanguageProvider>,
    );

    for (const [area, source] of [
        ['maintenance', '/maintenance/service?tab=repairs&searchTerm=ETC'],
        ['maintenance', '/maintenance/washing'],
        ['maintenance', '/maintenance/history'],
        ['admin', '/admin?status=Damaged'],
        ['reports', '/reports?status=Damaged'],
    ] as const) {
        const {to, state} = palletHistoryDestination(area, 'ETC/32004');
        assert.equal(to.pathname, `/${area}/pallets/ETC%2F32004/history`);
        assert.match(renderHistoryHeader([source, {...to, state}]),
            /<button[^>]*aria-label="Wróć do poprzedniego widoku"/, source);
    }
    assert.match(renderHistoryHeader(['/maintenance/pallets/ETC32004/history']),
        /aria-label="Wyszukaj inną paletkę"[^>]*href="\/maintenance\/history"/);
    assert.match(renderHistoryHeader(['/admin/pallets/ETC32004/history']),
        /aria-label="Wróć do bazy palet"[^>]*href="\/admin"/);
    assert.match(renderHistoryHeader(['/reports/pallets/ETC32004/history?status=Damaged']),
        /aria-label="Wróć do raportu"[^>]*href="\/reports\?status=Damaged"/);
});
