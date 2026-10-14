import asyncio, json
from playwright.async_api import async_playwright
async def main():
  async with async_playwright() as p:
    b=await p.chromium.launch(args=['--allow-file-access-from-files']); pg=await b.new_page(viewport={'width':1280,'height':760}); errs=[]
    pg.on('pageerror',lambda e: errs.append('PAGEERR '+str(e)))
    pg.on('console',lambda m: errs.append(m.text) if m.type=='error' else None)
    await pg.goto('http://127.0.0.1:8765/test/harness.html'); await pg.wait_for_timeout(200)
    await pg.screenshot(path='/home/claude/work/pbi_landing.png')
    await pg.wait_for_timeout(1500); print('pre', await pg.evaluate('[window.__fetch, !!window.__all]'), errs)
    await pg.wait_for_function('window.__ready===true', timeout=20000); await pg.wait_for_timeout(600)
    print('fetches', await pg.evaluate('window.__fetch'), 'tracks', await pg.evaluate('window.__tb.st.S.tracks.length'), 'np', await pg.evaluate('window.__tb.st.S.np'))
    print('clock window', await pg.evaluate('[window.__tb.st.survey.start, Math.round(window.__tb.st.S.tmin), Math.round(window.__tb.st.S.tmax)]'))
    box=await pg.locator('#cv').bounding_box(); v=await pg.evaluate('({...window.__tb.st.view})')
    sc=lambda ix,iy:(box['x']+ix*v['s']+v['ox'], box['y']+iy*v['s']+v['oy'])
    await pg.keyboard.press('g'); x,y=sc(1323,308); x2,y2=sc(1366,444)
    await pg.mouse.move(x,y); await pg.mouse.down(); await pg.mouse.move(x2,y2,steps=6); await pg.mouse.up(); await pg.wait_for_timeout(1200)
    print('gate count', await pg.evaluate('window.__tb.st.proj.gates.map(g=>window.__tb.A.gate[g.id].n)'))
    print('log', await pg.evaluate('window.__log'))
    # simulate Power BI echoing the persisted state, then a data refresh with same rows -> state should survive
    await pg.evaluate("window.__update(window.__all, false)"); await pg.wait_for_timeout(300)
    print('gates after echo', await pg.evaluate('window.__tb.st.proj.gates.length'))
    # highlight uncounted & filter report
    await pg.click('.tab[data-tab="movements"]'); await pg.wait_for_timeout(300)
    await pg.click('tr[data-do="uncounted"]'); await pg.wait_for_timeout(300)
    await pg.click('#filterHl'); await pg.wait_for_timeout(200)
    f=await pg.evaluate('window.__filter'); print('filter', f['target'], len(f['values']), f['values'][:3])
    # export xlsx
    await pg.click('#exportBtn'); await pg.click('#exportMenu [data-export="xlsx"]'); await pg.wait_for_timeout(800)
    print('download', await pg.evaluate('window.__dl'))
    await pg.screenshot(path='/home/claude/work/pbi_loaded.png')
    # new visual instance from persisted state (report reopened)
    st=await pg.evaluate('JSON.parse(JSON.stringify((()=>{const p={};return p})()))')
    print('errors', errs[:10])
    await b.close()
asyncio.run(main())
