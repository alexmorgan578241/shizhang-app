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
    const task=op==='put'?store.put(record,'active'):store[op]('active')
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
}
let hasRecord=false
async function forgetDevice(){
 await deviceStore('delete')
 hasRecord=false;$('forget').hidden=true
}
async function resume(){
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
 }catch{
  $('problem').textContent='无法读取本机登录，请手动连接。'
 }finally{lock(false);$('connect').textContent='连接账本'}
 if(value){
  token=value;$('connect').textContent='正在自动连接…'
  await sync(true);$('connect').textContent='连接账本'
 }
}
async function request(path,body){
 let r
 try{r=await fetch(api+path,{method:body?'PUT':'GET',headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json',...(body?{'Content-Type':'application/json'}:{})},cache:'no-store',redirect:'error',credentials:'omit',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(20000),body:body?JSON.stringify(body):undefined})}
 catch{fail('网络异常，操作结果未确认。请切回页面核对最新记录。')}
 if(r.status===401&&hasRecord)await forgetDevice().catch(()=>{})
 if(!r.ok)fail(({401:'令牌无效或已过期。',403:'访问受限，请检查 Contents 读写权限或 API 限额。',404:'未找到私有账本，请检查令牌授权的仓库。',409:'其他设备已更新账本，请先记下改动，取消编辑后会自动同步。',422:'版本冲突或数据无效，请切回页面核对最新记录。'})[r.status]||'操作未确认，请切回页面核对最新记录。')
 return r.json()
}
async function check(){
 const r=await request('')
 if(!r.private||r.visibility!=='private'||r.id!==1520535703||r.default_branch!=='main')fail('仓库身份、隐私状态或分支异常，已停止读写。')
}
function show(m){
 start()
 if([...$('month').options].some(o=>o.value===m)){$('month').value=m;reset()}
 $('notice').textContent='已同步 · '+new Date().toLocaleTimeString('zh-CN')+' · 共 '+ledger.length+' 条'
}
function lock(state){
 busy=state
 for(const id of ['remember','forget','connect','add','logout','restoreBtn','close','remove','submit'])$(id).disabled=state
}
async function sync(first=false,manual=false){
 if(busy||$('editor').open||!token)return
 lock(true)
 $('notice').textContent='正在同步…'
 try{
 await check()
 const obj=await request(file+'?ref=main')
 if(obj.encoding!=='base64'||!obj.sha)fail('账本格式异常或文件过大，已停止读取。')
 const rows=JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(obj.content),x=>x.charCodeAt(0))))
 if(!valid(rows))fail('账单校验失败，未加载。')
 ledger=rows;sha=obj.sha
 $('login').hidden=true;$('book').hidden=false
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
 }catch(e){
 if(first)token=''
 $(first?'problem':'notice').textContent=e instanceof SyntaxError?'文件无法解析。':e.message
 }finally{lock(false)}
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
$('restoreBtn').onclick=()=>$('restore').click()
let pendingRead=false
function refreshWhenReady(){
 if(!sha||!token||document.hidden)return
 if($('editor').open){pendingRead=true;return}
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
 if(bytes.length>980000)fail('已接近单文件容量限制，请先备份归档。')
 let raw='';for(let i=0;i<bytes.length;i+=8192)raw+=String.fromCharCode(...bytes.subarray(i,i+8192))
 await check()
 const obj=await request(file,{message:'更新账本',branch:'main',sha,content:btoa(raw)})
 if(!obj.content?.sha)fail('写入未确认，请核对最新记录。')
 sha=obj.content.sha;ledger=rows;show(m);return true
 }catch(e){pendingRead=true;alert(e.message);return false}finally{lock(false);if(pendingRead&&!$('editor').open)refreshWhenReady()}
}
const presets=new Set(Array.from($('cat').options,o=>o.value))
function updateCategory(){
 const custom=$('customOption').selected
 $('customLabel').hidden=!custom
 $('customCat').disabled=!custom
 $('customCat').required=custom
}
$('cat').onchange=()=>{updateCategory();if(!$('customCat').disabled)$('customCat').focus()}
function openEntry(i){
 if(busy)return;index=i;const now=new Date(), day=new Date(now-now.getTimezoneOffset()*60000).toISOString().slice(0,10)
 const [d,t,n,v,k,c,p,w]=ledger[i]||[day,'','','','支出','','']
 const category=$('cat')
 category.querySelectorAll('[data-extra]').forEach(o=>o.remove())
 for(const name of new Set(ledger.map(r=>r[5]))){
  if(presets.has(name)&&name!=='__custom__')continue
  const option=new Option(name,name)
  option.dataset.extra='1'
  category.insertBefore(option,$('customOption'))
 }
 $('customCat').value=''
 $('title').textContent=i<0?'记一笔':'修改记录';$('remove').hidden=i<0
 for(const [id,value] of Object.entries({date:d,what:n,amount:v?(v/100).toFixed(2):'',kind:k,cat:c}))$(id).value=value
 updateCategory()
 $('pending').checked=!!w;$('editor').showModal();$('amount').focus()
}
$('add').onclick=()=>openEntry(-1)
$('close').onclick=()=>$('editor').close()
$('rows').onclick=e=>{const b=e.target.closest('button[data-index]');if(b)openEntry(+b.dataset.index)}
$('entry').onsubmit=async e=>{
 e.preventDefault()
 const get=id=>$(id).value.trim(),s=get('amount')
 if(!/^\d{1,10}(?:\.\d{1,2})?$/.test(s)||Number(s)<=0)return alert('金额必须大于零，最多两位小数')
 const r=[get('date'),ledger[index]?.[1]??new Date().toTimeString().slice(0,5),get('what'),Math.round(Number(s)*100),get('kind'),$('customOption').selected?get('customCat'):get('cat'),ledger[index]?.[6]??'',$('pending').checked?'待核对':'']
 const rows=ledger.slice();rows[index<0?rows.length:index]=r
 if(await save(rows,r[0].slice(0,7)))$('editor').close()
}
$('remove').onclick=async()=>{if(index>=0&&confirm('删除这笔记录？')&&await save(ledger.filter((_,i)=>i!==index),$('month').value))$('editor').close()}
$('backup').onclick=()=>{
 let a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(ledger)],{type:'application/json'}));a.download='shizhang-'+Date.now()+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000)
}
$('restore').onchange=async e=>{
 const version=sha;const f=e.target.files[0];if(!f)return;e.target.value=''
 try{const rows=JSON.parse(await f.text());if(!valid(rows))throw Error()
 if(version!==sha||busy)return alert('数据已更新，请重新选择文件');if(confirm('用备份中的 '+rows.length+' 条记录替换私有仓库中的 '+ledger.length+' 条？请先备份当前账本。'))save(rows,'')
 }catch{alert('备份格式不正确，未修改账本')}
}
let filter='全部',visible=[]
function start(){
 const data=ledger
 $('month').innerHTML=[...new Set(data.map(r=>r[0].slice(0,7)))].sort().reverse().map(m=>'<option value="'+m+'">'+m.replace('-',' 年 ')+' 月</option>').join('')+'<option value="">全部月份</option>'
 reset()
}
function reset(){filter='全部';$('q').value='';render()}
function render(){
 const data=(ledger).filter(r=>r[0].startsWith($('month').value)).sort((a,b)=>(b[0]+b[1]).localeCompare(a[0]+a[1]))
 const sum=t=>data.reduce((s,r)=>s+(!r[7]&&r[4]===t?r[3]:0),0),out=sum('支出'),inc=sum('收入'),refund=sum('退款')
 $('net').textContent=money(out-refund)
 $('totals').innerHTML=[['收入',inc],['退款',refund],['结余',inc-out+refund]].map(([t,n])=>'<div><small>'+t+'</small><b>'+money(n)+'</b></div>').join('')
 const cats=new Map()
 for(const r of data)if(!r[7]&&r[4]==='支出')cats.set(r[5],(cats.get(r[5])||0)+r[3])
 $('cats').replaceChildren()
 if(!out)$('cats').textContent='暂无支出'
 for(const [i,[c,n]] of [...cats].sort((a,b)=>b[1]-a[1]).entries()){
 let el=document.createElement('button')
 el.innerHTML='<div class=line><span>'+esc(c)+'　<small>'+Math.round(n/out*100)+'%</small></span><b>'+money(n)+'</b></div><div class=bar><div style="width:'+n/out*100+'%;background:'+['#198575','#e6a444','#6689cc','#b58cc8','#74aea6'][i%5]+'"></div></div>'
 el.onclick=()=>{filter='支出';$('q').value=c;render();$('tabs').scrollIntoView({block:'center'})};$('cats').append(el)}
 $('tabs').replaceChildren()
 for(const t of ['全部','支出','收入','退款','转账','待核对']){
 let b=document.createElement('button');b.textContent=t+(t==='待核对'?' '+data.filter(r=>r[7]).length:'');b.className=t===filter?'on':'';b.onclick=()=>{filter=t;$('q').value='';render()};$('tabs').append(b)}
 visible=data.filter(r=>(filter==='全部'||filter===(r[7]?'待核对':r[4]))&&[r[0],r[1],r[2],r[3],r[4],r[5],r[7],r[3]/100].join(' ').toLowerCase().includes($('q').value.trim().toLowerCase()))
 $('count').textContent=visible.length+' 条'
 $('rows').innerHTML=visible.map((row)=>{const [d,t,name,v,k,c,p,why]=row;return '<button class=item data-index='+ledger.indexOf(row)+' type=button><span class=icon>'+esc(c)+'</span><div><b>'+esc(name)+'</b><small>'+esc(d.slice(5)+' '+t)+'</small>'+(why?'<br><small style="color:#946100">'+esc(why)+'</small>':'')+'</div><div style="flex:none;text-align:right"><b class="'+(!why&&['退款','收入'].includes(k)?'plus':'')+'">'+(v==null?'待确认':money(v))+'</b><small>'+(why?'待核对':esc(k))+'</small></div></button>'}).join('')||'<p>没有符合条件的记录</p>'
 $('exportBtn').disabled=!visible.length
}
$('month').onchange=reset;$('q').oninput=render
$('exportBtn').onclick=()=>{
const csv=[['日期','时间','商户','金额（元）','类型','分类','待核对原因'],...visible.map(r=>[...r.slice(0,6),r[7]].map((x,i)=>i===3&&x!=null?(x/100).toFixed(2):x))].map(r=>r.map(x=>'"'+String(x??'').replace(/^([=+@-])/,"'$1").replaceAll('"','""')+'"').join(',')).join('\r\n')
let a=document.createElement('a');a.href=URL.createObjectURL(new Blob(['\ufeff'+csv],{type:'text/csv;charset=utf-8'}));a.download=('拾账')+($('month').value||'全部')+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000)}
resume()
