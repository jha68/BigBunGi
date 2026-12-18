"""Local Worker fixtures only: guest import, response loss, account switch and AI erasure."""
import asyncio
import os
from urllib.parse import urlparse
from browser_profile import confirm_first_transfer, expect_profile, profile_action
from playwright.async_api import async_playwright, expect

BASE=os.environ.get('APP_URL','http://127.0.0.1:3000')
assert urlparse(BASE).hostname in ('127.0.0.1','localhost')

async def api(page,path,method='GET',data=None,account=None):
    return await page.evaluate("""async ({path,method,data,account})=>{
      const r=await fetch('/api'+path,{method,headers:{'Content-Type':'application/json',...(account?{'X-BigBunGi-Account':account}:{})},...(data===null?{}:{body:JSON.stringify(data)})});
      return {status:r.status,data:await r.json()};
    }""",dict(path=path,method=method,data=data,account=account))

async def login(context,page,name,suffix):
    response=await context.request.get(BASE+'/__test__/login/'+name)
    user=await response.json()
    await page.goto(BASE+'/?login='+suffix+'#t1-01')
    return user['id']

async def mock_cache_import(browser,errors):
    context=await browser.new_context()
    await context.add_init_script("""if (window === window.top && location.protocol === 'http:' && !localStorage.getItem('mock-fixture')) {
      localStorage.setItem('mock-fixture','yes');
      const attempt={id:'guest-old-attempt',round:2,startedAt:1000,deadline:3000,submittedAt:2000,
        answers:{},code:{},files:{},retries:{'r02-01':{code:'SELECTED_RETRY'},'r02-02':{code:'UNSELECTED_RETRY'}}};
      localStorage.setItem('bigbungi.saas.guest.mock',JSON.stringify({completed:{2:attempt},retryMarks:{},retryMarkTimes:{}}));
    }""")
    page=await context.new_page();page.on('pageerror',lambda e:errors.append(str(e)))
    await page.goto(BASE+'/start')
    aid=(await(await context.request.get(BASE+'/__test__/login/A')).json())['id']
    remote=(await api(page,'/state',account=aid))['data']
    remote['state']['mockExam']={'completed':{'2':{'id':'newer-cached-attempt','round':2,'startedAt':4000,'deadline':6000,'submittedAt':5000,'answers':{},'code':{},'files':{}}},'retryMarks':{},'retryMarkTimes':{}}
    assert (await api(page,'/state','PUT',remote,aid))['status']==200
    await page.evaluate("({id,mock})=>localStorage.setItem(`bigbungi.saas.${id}.mock`,JSON.stringify(mock))",{'id':aid,'mock':remote['state']['mockExam']})
    await page.goto(BASE+'/?login=mock-import#t1-01')
    await page.get_by_role('checkbox',name='2회 · r02-01 재풀이 코드 · 이전 기록',exact=True).check()
    await expect(page.get_by_role('button',name='선택한 1개 항목 가져오기',exact=True)).to_be_disabled()
    await page.get_by_role('checkbox',name='2회 · 완료한 모의시험 · 이전 기록',exact=True).check()
    await page.get_by_role('button',name='선택한 2개 항목 가져오기',exact=True).click()
    await expect_profile(page, "서버 저장됨")
    merged=(await api(page,'/state',account=aid))['data']['state']['mockExam']['completed']['2']
    assert merged['id']=='guest-old-attempt' and merged['retries']['r02-01']['code']=='SELECTED_RETRY'
    assert 'r02-02' not in merged['retries']
    cached=await page.evaluate("id=>JSON.parse(localStorage.getItem(`bigbungi.saas.${id}.mock`))",aid)
    assert cached['completed']['2']['id']=='guest-old-attempt','Older explicit import must win over newer cached exam'
    await context.close()
    print('Mock retry dependencies, explicit legacy selection and account cache reconciliation passed.',flush=True)

async def main():
  async with async_playwright() as p:
    browser=await p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),headless=True)
    context=await browser.new_context(viewport={'width':1440,'height':1000})
    await context.add_init_script("""if (window === window.top && location.protocol === 'http:' && !localStorage.getItem('seeded-fixture')) {
      localStorage.setItem('seeded-fixture','yes');
      localStorage.setItem('bigbungi.saas.guest.practice',JSON.stringify({drafts:{'t1-03':'LEGACY_GUEST_CODE'},notes:{'t1-02':'OLD_GUEST_NOTE'}}));
    }""")
    page=await context.new_page(); errors=[]
    page.on('pageerror',lambda e: errors.append(str(e)))
    sent=[]
    lose_import_response=False
    async def lose_response(route):
      if not lose_import_response or route.request.method!='POST':await route.continue_();return
      response=await route.fetch();assert response.status==200
      sent.append(route.request.post_data_json)
      await route.abort('failed')
    await page.route('**/api/state/import',lose_response)
    await page.goto(BASE+'/start')
    a=await(await context.request.get(BASE+'/__test__/login/A')).json(); aid=a['id']
    server={'drafts':{'t1-01':'SERVER_CODE','t1-03':'KEEP_SERVER_THREE'},'notes':{'t1-01':'KEEP_SERVER_NOTE','t1-02':'ERASE_SERVER_NOTE'},'answers':{},'progress':{},'highlights':{}}
    current=(await api(page,'/state',account=aid))['data']
    assert (await api(page,'/state','PUT',{'revision':current['revision'],'state':server},aid))['status']==200
    await api(page,'/logout','POST',{},aid)
    await page.goto(BASE+'/?guest=code#t1-01')
    editor=page.get_by_role('textbox',name='Python 코드 편집기')
    await editor.click();await page.keyboard.press('Control+a');await page.keyboard.insert_text('print("GUEST_CHANGED_CODE")')
    # Navigation uses the app's journal flush before leaving the guest editor.
    await profile_action(page, "Google 로그인", "link")
    await expect(page.get_by_role('heading',name='학습 기록을 계정에 보관하세요')).to_be_visible()
    await page.goto(BASE+'/?guest=note#t1-02')
    await page.get_by_role('tab',name='노트',exact=True).click()
    await page.get_by_role('button',name='노트 편집',exact=True).click()
    await page.get_by_label('풀이 노트',exact=True).fill('')
    await profile_action(page, "Google 로그인", "link")
    await expect(page.get_by_role('heading',name='학습 기록을 계정에 보관하세요')).to_be_visible()
    await login(context,page,'A','import-a')
    await expect(page.get_by_role('heading',name='이 브라우저의 변경분 가져오기')).to_be_visible()
    await expect(page.get_by_role('checkbox',name='t1-01 · 코드 · 수정됨',exact=True)).to_be_checked()
    await expect(page.get_by_role('checkbox',name='t1-02 · 노트 · 수정됨',exact=True)).to_be_checked()
    await expect(page.get_by_role('checkbox',name='t1-03 · 코드 · 이전 기록',exact=True)).not_to_be_checked()
    await page.set_viewport_size({'width':390,'height':844})
    assert await page.evaluate('document.documentElement.scrollWidth<=innerWidth')
    await page.screenshot(path='/tmp/bigbungi-guest-import.png',full_page=True)
    await page.set_viewport_size({'width':1440,'height':1000})
    # A concurrent server edit must cause a new review, never a blind overwrite.
    remote=(await api(page,'/state',account=aid))['data'];remote['state']['notes']['t1-03']='CONCURRENT_SERVER_NOTE'
    await api(page,'/state','PUT',remote,aid)
    await page.get_by_role('button',name='선택한 2개 항목 가져오기',exact=True).click()
    await expect(page.get_by_role('alert')).to_contain_text('계정 기록이 바뀌었습니다')
    lose_import_response=True
    await page.get_by_role('button',name='선택한 2개 항목 가져오기',exact=True).click()
    await expect(page.get_by_role('alert')).to_contain_text('서버에 연결하지 못했습니다')
    lose_import_response=False
    assert len(sent)==1
    # Pending import stays bound to A when Google account selection changes to B.
    bid=await login(context,page,'B','import-b')
    await expect(page.get_by_role('alert')).to_contain_text('다른 계정으로 가져오던 요청')
    await expect(page.get_by_role('button',name='이전 가져오기 결과 확인')).to_be_disabled()
    assert (await api(page,'/state',account=bid))['data']['state'] is None
    await login(context,page,'A','resume-a')
    await expect(page.get_by_role('button',name='이전 가져오기 결과 확인')).to_be_enabled()
    remote=(await api(page,'/state',account=aid))['data'];remote['state']['drafts']['t1-01']='print("EDIT_AFTER_IMPORT")'
    await api(page,'/state','PUT',remote,aid)
    await page.get_by_role('button',name='이전 가져오기 결과 확인').click()
    await expect(page.get_by_role('textbox',name='Python 코드 편집기')).to_contain_text('EDIT_AFTER_IMPORT')
    merged=(await api(page,'/state',account=aid))['data']['state']
    assert merged['notes']['t1-01']=='KEEP_SERVER_NOTE' and merged['notes']['t1-02']==''
    assert merged['notes']['t1-03']=='CONCURRENT_SERVER_NOTE' and merged['drafts']['t1-03']=='KEEP_SERVER_THREE'
    print('Guest field selection, deliberate empty note, conflict review, lost response and A/B binding passed.',flush=True)
    await context.close()
    await mock_cache_import(browser,errors)

    context=await browser.new_context(viewport={'width':1440,'height':1000})
    page=await context.new_page();page.on('pageerror',lambda e: errors.append(str(e)))
    await login(context,page,'A','ai-a')
    async def remaining():
        return (await api(page,'/session'))['data']['entitlements']['total']
    initial=await remaining()
    await page.get_by_role('tab',name='AI 질문',exact=True).click()
    captured=[]
    page.on('request',lambda request: captured.append(request.post_data_json) if request.method=='POST' and request.url==BASE+'/api/ai' else None)
    await page.get_by_label('AI에게 질문',exact=True).fill('삭제 확인용 질문')
    await page.get_by_role('button',name='AI 질문 보내기').click()
    await confirm_first_transfer(page, 'gemini')
    await expect(page.locator('.gemini-turn')).to_contain_text('모의 AI 답변')
    await expect(page.locator('.gemini-history-status')).to_contain_text('AI 대화 저장됨')
    assert await remaining()==initial-1
    other=await context.new_page();await other.goto(BASE+'/?ai=second#t1-01')
    await other.get_by_role('tab',name='AI 질문',exact=True).click()
    await expect(other.locator('.gemini-turn')).to_contain_text('모의 AI 답변')
    page.once('dialog',lambda dialog:dialog.accept())
    await page.get_by_role('button',name='이 문제의 AI 대화 지우기',exact=True).click()
    await expect(page.locator('.gemini-turn')).to_have_count(0)
    await expect(page.locator('.gemini-history-status')).to_contain_text('AI 대화 저장됨')
    await expect(other.locator('.gemini-turn')).to_have_count(0)
    old=captured[0]
    assert (await api(page,'/ai/'+old['requestId'],account=aid))['data']['status']=='deleted'
    assert (await api(page,'/ai','POST',old,aid))['status']==410
    assert await remaining()==initial-1, 'Clearing history or replaying a deleted request must not reset or consume allowance'
    await page.get_by_label('AI에게 질문',exact=True).fill('새 대화 질문')
    await page.get_by_role('button',name='AI 질문 보내기').click()
    await expect(page.locator('.gemini-turn')).to_contain_text('모의 AI 답변')
    assert captured[-1]['epoch']==1 and captured[-1]['requestId']!=old['requestId']
    assert await remaining()==initial-2
    print('AI transcript and recovery erasure, cross-tab clear and account allowance after deletion passed.',flush=True)
    assert errors==[],errors
    await browser.close()

if __name__=='__main__':asyncio.run(main())
