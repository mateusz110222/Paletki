// Run from frontend after building dist. Requires Playwright and Chrome. No external API or credentials.
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const rows = Array.from({length:36},(_,id)=>({
    id:id+1,pallet_id:'G4CTFA'+id,project:'GEN4',model:'Control-FA-SOLDER',fis:2,nests:1,machine:'SSM',
    status:'Active',current_cycles:23,max_cycles:200,total_cycles:25,created_at:'2026-01-01T10:00:00Z',
    updated_at:'2026-01-01T10:00:00Z',created_by:'test'
}));
const policy = {revision:0,blocking:true,history:[],
    projects:['Alfa','Beta'].map((name,i)=>({name,id:i+1,blocking:null})),
    models:['A','B'].map((name,i)=>({name:'Model '+name,id:i+10,project_id:i+1,blocking:null,pallet_count:2}))};

async function review(browser) {
    const page = await browser.newPage({locale:'pl-PL'});
    page.setDefaultTimeout(5000);
    let monitorCalls = 0;
    const errors = [], writes = [];
    let failedRefresh = false;
    page.on('pageerror',error=>errors.push(error.message));
    await page.route('**/*',async route=>{
        const request = route.request();
        const url = new URL(request.url());
        const pathname = url.pathname;
        if (url.hostname !== 'paletki.test') return route.abort();
        if (pathname.startsWith('/assets/')) return route.fulfill({path:path.resolve('dist'+pathname)});
        if (request.resourceType()==='document') return route.fulfill({path:path.resolve('dist/index.html')});
        if (request.resourceType()!=='fetch') return route.abort();
        const send = json => route.fulfill({json});
        if (pathname.endsWith('/sync-monitor')) monitorCalls++;
        if (pathname.endsWith('/sync-monitor')) return send({database_ms:1,dead:0,retrying:0,pending:1,latest:[],jobs:[{id:'45',pallet_id:'TESTJOB',operation:'SYNC',status:'pending',attempts:0,available_at:rows[0].updated_at}]});
        if (request.method() !== 'GET') {
            writes.push({pathname,body:request.postDataJSON()});
            if (pathname.endsWith('/strain/blocking')) failedRefresh = true;
            return send({status:true,pallet:rows[0],reset:true});
        }
        if (pathname.endsWith('/strain/blocking')) return failedRefresh
            ? route.fulfill({status:503,json:{message:'unavailable'}}) : send(policy);
        if (pathname.endsWith('/pallets')) return send({pallets:rows,total_count:rows.length});
        if (pathname.endsWith('/G4CTFA0')) return send({pallet:rows[0]});
        if (pathname.endsWith('/pallets/reports')) return send({rows:[{...rows[0],operator:'Test',previous_status:'Damaged',
            description:'Sample',timestamp:rows[0].updated_at}],total_count:1});
        return send({ok:true,projects:[],models:[],history:[],pallets:[],items:[],rows:[],reports:[],stations:[],
            total_count:0,defects:[{id:1,name:'Test'}],blocking:true});
    });
    await page.addInitScript(()=>{
        localStorage.setItem('paletki_user_session_v2',JSON.stringify({user:{FullName:'Jan Testowy',username:'test',
            role:'staff',has_it_department_access:true,has_ur_department_access:true,has_me_department_access:true,
            is_guest:false,has_lab_access:true},token:'mock',expiresAt:new Date(Date.now()+3600000).toISOString()}));
    });
    const go = async route=>{
        await page.goto('http://paletki.test'+route);
        await page.locator('main').waitFor();
        await page.waitForLoadState('networkidle');
        assert.equal(new URL(page.url()).pathname,route);
    };
    const button = name => page.getByRole('button',{name}).first();
    await page.setViewportSize({width:1536,height:730});
    await go('/admin');
    await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{value:{
        writeText:async text=>{window.copiedNumber=text;}
    }}));
    await button(/Kopiuj numer palety G4CTFA0/).click();
    assert.equal(await page.evaluate(()=>window.copiedNumber),'G4CTFA0');
    await button(/^Zwiń menu$/).click();
    await button(/^Rozwiń menu$/).click();
    await page.waitForTimeout(300);
    assert.equal(monitorCalls,0);
    await page.locator('aside a[href="/fis-outbox"]').click();
    await button(/Oczekujące/).click();
    await page.getByText('TESTJOB',{exact:true}).waitFor();
    await button(/Oczekujące/).click();
    assert.ok(monitorCalls>0);
    await go('/admin');
    await page.evaluate(()=>scrollTo(0,320));
    const position = () => page.evaluate(()=>[scrollY,document.querySelector('aside').getBoundingClientRect().top]);
    assert.deepEqual(await position(),[320,0]);
    let prompts = 0;
    page.on('dialog',dialog=>{prompts++;return dialog.accept();});
    for (const action of [/Edytuj/i,/Zablokuj/i,/Usuń z ewidencji/i]) {
        await page.locator('tbody tr').nth(2).getByRole('button',{name:action}).first().click();
        await page.locator('.modal-panel').waitFor();
        assert.deepEqual(await position(),[320,0]);
        if (action.source==='Edytuj') await page.locator('.modal-panel input[type=number]').first().fill('5');
        await page.keyboard.press('Escape');
        await page.locator('.modal-panel').waitFor({state:'detached'});
        assert.deepEqual(await position(),[320,0]);
    }
    assert.equal(prompts,1);
    await page.keyboard.press('Control+k');
    await page.fill('#quick-code','G4CTFA0');
    await page.locator('dialog[open] a').filter({hasText:'GEN4'}).first().waitFor();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await page.waitForURL(/searchTerm=G4CTFA0/);
    await go('/reports');
    await button(/Analiza wyników/).click();
    await page.getByText('1 / 0 / 0 / 0',{exact:true}).first().waitFor();
    await button(/Zamknij analizę/).click();
    assert.equal(await page.getByText('1 / 0 / 0 / 0',{exact:true}).count(),0);
    const download = page.waitForEvent('download');
    await button(/Pobierz XLSX/i).click();
    assert.match((await download).suggestedFilename(),/xlsx$/);
    await go('/lab');
    await page.locator('main nav a[href="/lab/history"]').click();
    await page.getByText(/Nie zmieniono jeszcze/).waitFor();
    await go('/lab/blocking');
    await page.locator('main input:visible').first().fill('Beta');
    await page.getByText('Model B',{exact:true}).waitFor();
    assert.equal(await page.getByText('Model A',{exact:true}).count(),0);
    await page.getByRole('switch').first().click();
    await page.getByText(/Zapisano, ale/).waitFor();
    assert.equal(await page.getByRole('switch').count(),0);
    assert.equal(writes.at(-1).body.expected_revision,0);
    failedRefresh = false;
    await button(/Spróbuj ponownie/).click();
    await page.getByRole('switch').waitFor();
    await go('/operator');
    const scan = async selector=>{
        await page.fill(selector,'G4CTFA0');
        await page.press(selector,'Enter');
    };
    await scan('#pallet-scanner-input');
    await button(/Uszkodzenia mechaniczne/i).click();
    await page.selectOption('#operator-defect-select','1');
    await button(/Zgłoś Uszkodzenie/i).click();
    await button(/Potwierdź i wyślij/i).click();
    await page.waitForLoadState('networkidle');
    assert.equal(writes.at(-1).body.kind,'defect');
    await go('/maintenance/washing');
    await scan('#washing-scanner-input');
    await button(/Potwierdź mycie/i).click();
    await page.locator('dialog[open] button[type=submit]').click();
    await page.waitForLoadState('networkidle');
    assert.match(writes.at(-1).pathname,/confirm-washing$/);
    for (const [width,language,theme] of [[320,'pl','dark'],[360,'en','light'],[390,'pl','light']]) {
        await page.setViewportSize({width,height:820});
        await page.evaluate(([lang,mode])=>{
            localStorage.setItem('palletx.language',lang);
            localStorage.setItem('palletx-theme',mode);
        },[language,theme]);
        for (const route of ['/admin','/reports','/operator','/maintenance/service','/lab/blocking']) {
            await go(route);
            assert.deepEqual(await page.evaluate(()=>[document.documentElement.lang,document.documentElement.dataset.theme,
                document.documentElement.scrollWidth]),[language,theme,width],route);
            if (route==='/admin'||route==='/reports') {
                const table = page.locator('tbody').first();
                await table.waitFor();
                assert.ok(await table.evaluate(el=>el.scrollWidth<=el.clientWidth+1),route);
                if (route==='/admin') {
                    const sort = page.getByRole('combobox',{name:/Sortuj według|Sort by/i});
                    await sort.selectOption('project');
                    assert.equal(await sort.inputValue(),'project');
                    await table.getByRole('button',{name:/Edytuj|Edit/i}).first().click();
                    await page.locator('.modal-panel').waitFor();
                    assert.ok(await page.locator('.modal-panel label').evaluateAll(labels=>labels.every(label=>label.scrollWidth<=label.clientWidth+1)));
                    await page.keyboard.press('Escape');
                }
            }
        }
    }
    assert.deepEqual(errors,[]);
    console.log('Passed modal scroll, unsaved edits, stale LAB, scanner, washing and 15 responsive views');
}
(async()=>{
    const browser = await chromium.launch({channel:process.env.CHROME_CHANNEL || 'chrome'});
    try { await review(browser); } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
