'use strict';

const $=id=>document.getElementById(id),money=v=>'¥'+(v/100).toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2}),esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
function valid(rows){
 return Array.isArray(rows)&&rows.every(r=>Array.isArray(r)&&[7,8].includes(r.length)&&r.every((v,i)=>i===3?Number.isSafeInteger(v)&&v>0&&v<1e12:typeof v==='string'&&v.length<=200)&&/^\d{4}-\d\d-\d\d$/.test(r[0])&&Number.isFinite(Date.parse(r[0]))&&new Date(r[0]).toISOString().slice(0,10)===r[0]&&['收入','支出','退款','转账'].includes(r[4])&&r[2].trim()&&r[5].trim())&&rows.reduce((s,r)=>s+r[3],0)<Number.MAX_SAFE_INTEGER
}
let token='',sha='',busy=false,index=-1,ledger=[]
const api='https://api.github.com/repos/alexmorgan578241/shizhang'
const file='/contents/data/ledger.json'
const fail=msg=>{throw new Error(msg)}
// A non-extractable key avoids storing a plaintext token. Same-origin scripts
// can still use the key, so opt in only on a trusted device and trusted origin.
function deviceStore(op,record){
 return new Promise((resolve,reject)=>{
  const open=indexedDB.open('shizhang-device-v1',1)
  open.onupgradeneeded=()=>open.result.createObjectStore('login')
  open.onerror=open.onblocked=()=>reject(new Error('storage'))
  open.onsuccess=()=>{
   const db=open.result
   try{
    const tx=db.transaction('login',op==='get'?'readonly':'readwrite')
    const store=tx.objectStore('login')
    const task=op==='put'?store.put(record,'active'):store[op==='snapshot'?'get':op]('active')
    // Never recreate a session after logout or replace a different login.
    if(op==='snapshot')task.onsuccess=()=>{
     const current=task.result
     if(current&&current.expires===record.expires&&Date.now()<current.expires)
      store.put({...current,snapshot:record},'active')
    }
    tx.oncomplete=()=>resolve(task.result)
    tx.onabort=()=>reject(new Error('storage'))
   }catch(e){reject(e)}finally{db.close()}
  }
 })
}
async function rememberToken(value){
 const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
 const iv=crypto.getRandomValues(new Uint8Array(12))
 const expires=Date.now()+30*86400000
 const data=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:new TextEncoder().encode(String(expires))},key,new TextEncoder().encode(value))
 await deviceStore('put',{key,iv,data,expires})
 session={key,expires}
}
let hasRecord=false,session=null,revision=0,reading=false
function snapshotParams(iv,expires){
 return {name:'AES-GCM',iv,additionalData:new TextEncoder().encode('shizhang:1520535703:v1:'+expires)}
}
let cacheSequence=0
async function cacheBook(){
 if(!session||!sha||Date.now()>=session.expires)return
 const {key,expires}=session,seq=++cacheSequence
 try{
  const iv=crypto.getRandomValues(new Uint8Array(12))
  const bytes=new TextEncoder().encode(JSON.stringify({ledger,sha,limits,limitSha,limitFailed}))
  const data=await crypto.subtle.encrypt(snapshotParams(iv,expires),key,bytes)
  if(seq===cacheSequence&&session?.key===key)await deviceStore('snapshot',{iv,data,expires})
 }catch{if(session?.key===key)$('notice').textContent+=' · 未能缓存到本机'}
}
async function restoreBook(rec){
 if(!rec.snapshot)return false
 try{
  const {iv,data}=rec.snapshot
  const bytes=await crypto.subtle.decrypt(snapshotParams(iv,rec.expires),rec.key,data)
  const last=JSON.parse(new TextDecoder().decode(bytes))
  if(!valid(last.ledger)||!last.sha||!validLimits(last.limits))return false
  ledger=last.ledger;sha=last.sha;limits=last.limits;limitSha=last.limitSha;limitFailed=last.limitFailed
  start(null);$('book').hidden=false;$('boot').hidden=true
  return true
 }catch{return false}
}
async function forgetDevice(){
 session=null;cacheSequence++
 await deviceStore('delete')
 hasRecord=false;$('forget').hidden=true
}
async function resume(){
 try{await startup()}finally{
  $('boot').hidden=true
  $('login').hidden=!$('book').hidden
 }
}
async function startup(){
 if(!('indexedDB' in window))return
 lock(true)
 $('connect').textContent='正在检查本机登录…'
 let value=''
 try{
  const rec=await deviceStore('get')
  if(!rec)return
  hasRecord=true;$('forget').hidden=false
  if(!Number.isFinite(rec.expires)||Date.now()>=rec.expires){
   await forgetDevice();$('problem').textContent='记住登录已到期，请重新输入令牌。';return
  }
  const raw=await crypto.subtle.decrypt({name:'AES-GCM',iv:rec.iv,additionalData:new TextEncoder().encode(String(rec.expires))},rec.key,rec.data)
  value=new TextDecoder().decode(raw)
  session={key:rec.key,expires:rec.expires}
  await restoreBook(rec)
 }catch{
  $('problem').textContent='无法读取本机登录，请手动连接。'
 }finally{lock(false);$('connect').textContent='连接账本'}
 if(value){
  token=value;$('connect').textContent='正在自动连接…'
  if(sha){$('connect').textContent='连接账本';sync();return}
  await sync(true);$('connect').textContent='连接账本'
 }
}
async function request(path,body,optional=false){
 let r
 try{r=await fetch(api+path,{method:body?'PUT':'GET',headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json',...(body?{'Content-Type':'application/json'}:{})},cache:'no-store',redirect:'error',credentials:'omit',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(20000),body:body?JSON.stringify(body):undefined})}
 catch{fail('网络异常，操作结果未确认。请切回页面核对最新记录。')}
 if(r.status===401&&hasRecord){
  $('book').hidden=true;token='';sha='';ledger=[];limits={};limitSha=''
  $('problem').textContent='令牌已失效，请重新登录。'
  $('login').hidden=false
  await forgetDevice().catch(()=>{})
  if(editing())location.reload()
  fail('令牌已失效，请重新登录。')
 }
 if(optional&&r.status===404)return null
 if(!r.ok)fail(({401:'令牌无效或已过期。',403:'访问受限，请检查 Contents 读写权限或 API 限额。',404:'未找到私有账本，请检查令牌授权的仓库。',409:'其他设备已更新账本，请先记下改动，取消编辑后会自动同步。',422:'版本冲突或数据无效，请切回页面核对最新记录。'})[r.status]||'操作未确认，请切回页面核对最新记录。')
 return r.json()
}
async function check(){
 const r=await request('')
 if(!r.private||r.visibility!=='private'||r.id!==1520535703||r.default_branch!=='main')fail('仓库身份、隐私状态或分支异常，已停止读写。')
}
function show(m){
 start(m)
 $('notice').textContent='已同步 · '+new Date().toLocaleTimeString('zh-CN')
}
function lock(state){
 if(state)revision++
 busy=state
 for(const id of ['remember','forget','connect','add','logout','close','remove','submit','budgetEdit','budgetSave','budgetClose','budgetOff','limit'])$(id).disabled=state
}
async function sync(first=false,manual=false){
 if(busy||editing()||!token||reading)return
 reading=true
 if(first)lock(true)
 const epoch=revision
 $('notice').textContent=first?'正在同步…':'上次同步数据 · 更新中'
 try{
 await check()
 if(epoch!==revision)return
 const [obj,budget]=await Promise.all([request(file+'?ref=main'),readLimits()])
 if(epoch!==revision||!token)return
 if(editing()){pendingRead=true;return}
 if(obj.encoding!=='base64'||!obj.sha)fail('账本格式异常或文件过大，已停止读取。')
 const rows=JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(obj.content),x=>x.charCodeAt(0))))
 if(!valid(rows))fail('账单校验失败，未加载。')
 limitFailed=!budget
 if(budget){limits=budget.data;limitSha=budget.sha}
 ledger=rows;sha=obj.sha
 $('login').hidden=true;$('book').hidden=false
 $('boot').hidden=true
 show(first?null:$('month').value)
 if(manual){
  try{
   if($('remember').checked){
    await rememberToken(token);hasRecord=true
    $('notice').textContent+=' · 已记住登录'
   }else if(hasRecord)await forgetDevice()
  }catch{
   $('notice').textContent='已连接，但未能更新本机登录。请检查浏览器存储权限。'
  }
 }
 cacheBook()
 }catch(e){
 if(epoch!==revision)return
 if(first)token=''
 $(first?'problem':'notice').textContent=e instanceof SyntaxError?'文件无法解析。':e.message
 }finally{
  reading=false
  if(first)lock(false)
  if(pendingRead&&!busy&&!editing())refreshWhenReady()
 }
}
$('signin').onsubmit=async e=>{
 e.preventDefault()
 if(busy)return
 const value=$('token').value.trim()
 $('token').value=''
 if(!value.startsWith('github_pat_')){$('problem').textContent='仅接受 GitHub 细粒度令牌。';return}
 token=value;$('problem').textContent='';$('connect').textContent='正在连接…'
 await sync(true,true);$('connect').textContent='连接账本'
}
$('logout').onclick=$('forget').onclick=async()=>{
 if(busy)return
 lock(true)
 try{
  if('indexedDB' in window)await forgetDevice()
  token='';sha='';ledger=[];$('book').hidden=true
  location.reload()
 }catch{alert('未能清除令牌。请在浏览器设置中清除此站点的数据。')}
 finally{lock(false)}
}
let pendingRead=false
function refreshWhenReady(){
 if(!sha||!token||document.hidden)return
 if(editing()){pendingRead=true;return}
 if(reading){pendingRead=true;return}
 if(!busy){pendingRead=false;return sync()}
}
$('editor').onclose=()=>{if(pendingRead)return refreshWhenReady()}
document.addEventListener('visibilitychange',refreshWhenReady)
window.addEventListener('online',refreshWhenReady)
window.addEventListener('pageshow',e=>{if(e.persisted)location.reload()})
$('editor').oncancel=e=>{if(busy)e.preventDefault()}
async function save(rows,m){
 if(busy||!token||!sha)return false
 if(!valid(rows)){alert('请检查日期、用途、分类和金额');return false}
 lock(true)
 try{
 const bytes=new TextEncoder().encode(JSON.stringify(rows))
 if(bytes.length>980000)fail('已接近单文件容量限制，请先整理私有仓库中的历史记录。')
 let raw='';for(let i=0;i<bytes.length;i+=8192)raw+=String.fromCharCode(...bytes.subarray(i,i+8192))
 await check()
 const obj=await request(file,{message:'更新账本',branch:'main',sha,content:btoa(raw)})
 if(!obj.content?.sha)fail('写入未确认，请核对最新记录。')
 sha=obj.content.sha;ledger=rows;show(m);await cacheBook();return true
 }catch(e){pendingRead=true;alert(e.message);return false}finally{lock(false);if(pendingRead&&!editing())refreshWhenReady()}
}
const presets=new Set(Array.from($('cat').options,o=>o.value))
function openEntry(i,chosen=''){
 if(busy)return;index=i;const now=new Date(), day=new Date(now-now.getTimezoneOffset()*60000).toISOString().slice(0,10)
 const [d,t,n,v,k,c,p,w]=ledger[i]||[day,'','','','支出',chosen,'']
 const category=$('cat')
 category.querySelectorAll('[data-extra]').forEach(o=>o.remove())
 if(c&&!presets.has(c)){
  const option=new Option(c,c)
  option.dataset.extra='1'
  category.append(option)
 }
 $('title').textContent=i<0?'记一笔':'修改记录';$('remove').hidden=i<0
 for(const [id,value] of Object.entries({date:d,what:n,amount:v?(v/100).toFixed(2):'',cat:c}))$(id).value=value
 $('editor').showModal();$('amount').focus()
}
$('add').onclick=()=>{if(!busy)$('quick').showModal()}
$('dismissQuick').onclick=()=>$('quick').close()
$('quick').onclick=e=>{
 const picker=$('quick')
 if(e.target===picker){picker.close();return}
 const button=e.target.closest('button[data-cat]')
 if(!button||busy)return
 picker.close()
 openEntry(-1,button.dataset.cat)
}
$('quick').onclose=()=>{if(pendingRead&&!editing())refreshWhenReady()}
$('close').onclick=()=>$('editor').close()
$('rows').onclick=e=>{const b=e.target.closest('button[data-index]');if(b)openEntry(+b.dataset.index)}
$('entry').onsubmit=async e=>{
 e.preventDefault()
 const get=id=>$(id).value.trim(),s=get('amount')
 if(!/^\d{1,10}(?:\.\d{1,2})?$/.test(s)||Number(s)<=0)return alert('金额必须大于零，最多两位小数')
 const r=[get('date'),ledger[index]?.[1]??new Date().toTimeString().slice(0,5),get('what'),Math.round(Number(s)*100),'支出',get('cat'),ledger[index]?.[6]??'','']
 const rows=ledger.slice();rows[index<0?rows.length:index]=r
 if(await save(rows,r[0].slice(0,7)))$('editor').close()
}
$('remove').onclick=async()=>{if(index>=0&&confirm('删除这笔记录？')&&await save(ledger.filter((_,i)=>i!==index),$('month').value))$('editor').close()}
function isExpense(r){return r[4]==='支出'&&!r[7]}
let selected=null,returnY=0,analysisOpen=false,dailyY=0
function currentMonth(){
 const now=new Date()
 return now.getFullYear()+'-'+String(now.getMonth()+1).padStart(2,'0')
}
function start(m){
 const today=currentMonth()
 const months=new Set([today,...Object.keys(limits),...ledger.filter(isExpense).map(r=>r[0].slice(0,7))])
 if(m)months.add(m)
 const next=m||today
 if(next!==$('month').value)selected=null
 $('month').innerHTML=[...months].sort().reverse().map(v=>'<option value="'+v+'">'+v.replace('-',' 年 ')+' 月</option>').join('')
 $('month').value=next
 render()
}
function render(){
 const month=$('month').value,groups=new Map(),daily=[]
 let total=0,count=0
 ledger.forEach((r,i)=>{
  if(!isExpense(r)||r[0].slice(0,7)!==month)return
  const c=r[5]
  if(!groups.has(c))groups.set(c,{sum:0,items:[]})
  const g=groups.get(c)
  daily.push({r,i});g.items.push({r,i});g.sum+=r[3];total+=r[3];count++
 })
 if(!groups.has(selected))selected=null
 const group=groups.get(selected)
 const ranking=analysisOpen&&!group



 $('categoryTitle').hidden=!analysisOpen
 $('dailyHeading').hidden=analysisOpen
 $('stats').hidden=analysisOpen
 $('back').hidden=!analysisOpen
 $('back').textContent=group?'返回分类':'返回流水'
 $('categoryTitle').textContent=group?selected+'明细':ranking?'月度统计':'每日流水'

 $('overview').hidden=!ranking
 $('detail').hidden=ranking
 $('summary').textContent=month.replace('-',' 年 ')+' 月 · '+(group?selected:'累计支出')
 $('net').textContent=money(group?group.sum:total)
 $('count').textContent=(group?group.items.length:count)+' 笔'
 drawBudget(month,total)
 $('rows').innerHTML=''
 $('cats').replaceChildren()
 if(ranking){
  if(!count)$('cats').textContent='本月暂无支出，点击「记一笔」开始记录'
  const sorted=[...groups].sort((a,b)=>b[1].sum-a[1].sum)
  sorted.forEach(([name,g],i)=>{
   const btn=document.createElement('button')
   btn.className='rank'
   btn.type='button'
   btn.innerHTML='<span class=pos>'+String(i+1).padStart(2,'0')+'</span><div class=body><div class=line><span class=name>'+esc(name)+'<small>'+g.items.length+' 笔</small></span><b>'+money(g.sum)+'</b></div><div class=bar><div style="background:#198575;width:'+g.sum/total*100+'%"></div></div></div>'
   btn.onclick=()=>{returnY=window.scrollY;selected=name;render();window.scrollTo(0,0)}
   $('cats').append(btn)
  })
  return
 }
 const entries=group?group.items:daily
 if(!entries.length){$('rows').textContent='本月暂无支出，点击「记一笔」开始记录';return}
 const days=new Map()
 entries.sort((a,b)=>(b.r[0]+b.r[1]).localeCompare(a.r[0]+a.r[1])||b.i-a.i)
 for(const item of entries){
  const day=item.r[0]
  if(!days.has(day))days.set(day,[])
  days.get(day).push(item)
 }
 $('rows').innerHTML=[...days].map(([date,items])=>{
  const sum=items.reduce((s,x)=>s+x.r[3],0)
  return '<div class="line day"><b>'+Number(date.slice(5,7))+'月'+Number(date.slice(8))+'日</b><span>小计 '+money(sum)+'</span></div>'+
   items.map(({r,i})=>'<button class=item data-index='+i+' type=button>'+(group?'':'<span class=icon>'+esc(r[5])+'</span>')+'<div><b>'+esc(r[2])+'</b><small>'+esc(r[1].slice(0,5))+'</small></div><b>'+money(r[3])+'</b></button>').join('')
 }).join('')
}
$('stats').onclick=()=>{dailyY=window.scrollY;analysisOpen=true;selected=null;render();window.scrollTo(0,0)}
$('back').onclick=()=>{
 const fromCategory=selected!==null
 if(!fromCategory)analysisOpen=false
 selected=null;render();window.scrollTo(0,fromCategory?returnY:dailyY)
}
$('month').onchange=()=>{dailyY=0;selected=null;render();window.scrollTo(0,0)}

const limitFile='/contents/data/budgets.json'
let limits={},limitSha='',limitFailed=false
function editing(){return $('quick').open||$('editor').open||$('budgetDialog').open}
async function readLimits(){
 try{
  const obj=await request(limitFile+'?ref=main',null,true)
  if(obj&&(!obj.sha||obj.encoding!=='base64'))throw Error()
  const data=obj?JSON.parse(atob(obj.content)):{}
  if(!validLimits(data))throw Error()
  return {data,sha:obj?.sha||''}
 }catch{return null}
}
function validLimits(data){
 return !(!data||typeof data!=='object'||Array.isArray(data)||!Object.entries(data).every(([m,v])=>/^\d{4}-(0[1-9]|1[012])$/.test(m)&&Number.isSafeInteger(v)&&v>=0&&v<1e12))
}
function limitAt(month){
 const key=Object.keys(limits).sort().filter(k=>k<=month).pop()
 return limits[key]||0
}
function drawBudget(month,total,now=new Date()){
 $('budget').hidden=analysisOpen
 if(analysisOpen)return
 const cap=limitAt(month)
 $('budgetTitle').textContent=limitFailed?'额度读取失败':'每月额度'+(cap?' '+money(cap):'')
 $('budgetEdit').textContent=limitFailed?'重试':cap?'调整额度':'设置额度'
 $('progressBox').hidden=limitFailed||!cap
 if(limitFailed||!cap)return
 const [y,m]=month.split('-').map(Number),days=new Date(y,m,0).getDate()
 const delta=(y-now.getFullYear())*12+m-now.getMonth()-1
 const day=delta<0?days:delta>0?0:now.getDate()
 const target=Math.round(cap*day/days),diff=total-target
 const pct=n=>Number((100*n).toFixed(1))+'%'
 $('budget').classList.toggle('fast',diff>0)
 $('pace').textContent=total>cap?'已超额度 '+money(total-cap):
  delta<0?'月末结余 '+money(cap-total):delta>0?'月份尚未开始':
  diff===0?'与进度持平':(diff>0?'花得快 · 多花 ':'花得慢 · 少花 ')+money(Math.abs(diff))
 $('spent').style.width=Math.min(100,total/cap*100)+'%'
 $('marker').style.left=day/days*100+'%'
 $('spentLabel').textContent='已用 '+pct(total/cap)
 $('timeLabel').textContent='时间进度 '+day+'/'+days+' 天 · '+pct(day/days)
 $('paceNote').textContent='日均额度 '+money(Math.round(cap/days))+' · '+(delta===0?'截至今天':delta<0?'全月':'月初')+'参考 '+money(target)+(total<=cap&&delta>=0?' · 剩余 '+money(cap-total):'')
}
$('budgetEdit').onclick=()=>{
 if(busy)return
 if(limitFailed)return sync()
 const m=$('month').value,cap=limitAt(m)
 $('limit').value=cap?(cap/100).toFixed(2):''
 $('budgetOff').hidden=!cap
 $('budgetError').textContent=''
 $('limitHint').textContent='从 '+m.replace('-',' 年 ')+' 月起沿用，直到下次调整。按当月天数平均分配，进度含当天。'
 $('budgetDialog').showModal();$('limit').focus();$('limit').select()
}
$('budgetClose').onclick=()=>$('budgetDialog').close()
$('budgetDialog').onclose=$('editor').onclose
$('budgetDialog').oncancel=$('editor').oncancel
async function writeLimit(value){
 if(busy||!token||!sha||limitFailed)return
 const m=$('month').value,next={...limits,[m]:value}
 lock(true)
 try{
  await check()
  const obj=await request(limitFile,{message:'更新月度额度',branch:'main',...(limitSha?{sha:limitSha}:{}),content:btoa(JSON.stringify(next))})
  if(!obj.content?.sha)fail('保存未确认，请取消后核对额度。')
  limits=next;limitSha=obj.content.sha
  start(m);await cacheBook();$('budgetDialog').close()
 }catch(e){pendingRead=true;$('budgetError').textContent=e.message+' 请取消后核对额度。'}
 finally{lock(false)}
}
$('budgetForm').onsubmit=e=>{
 e.preventDefault()
 const v=$('limit').value.trim()
 if(!/^\d{1,10}(?:\.\d{1,2})?$/.test(v)||Number(v)<=0){$('budgetError').textContent='请输入正数，最多两位小数';return}
 return writeLimit(Math.round(Number(v)*100))
}
$('budgetOff').onclick=()=>{if(confirm('从所选月份起停用额度？之前月份不受影响。'))return writeLimit(0)}
function tickDay(){
 const now=new Date()
 setTimeout(()=>{if(sha&&!analysisOpen&&!editing()&&!busy)start($('month').value);tickDay()},new Date(now.getFullYear(),now.getMonth(),now.getDate()+1,0,0,1)-now)
}
tickDay()
resume()
if('serviceWorker' in (window.navigator||{}))window.addEventListener('load',()=>{
 window.navigator.serviceWorker.register('./sw.js',{updateViaCache:'none'}).catch(()=>{})
})
