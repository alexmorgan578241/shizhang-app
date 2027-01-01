// Release: bump the app-version meta and both asset query strings in index.html together.
(() => {
  'use strict';
  const el=id=>document.getElementById(id);
  const current=document.querySelector('meta[name=app-version]').content;
  const button=el('release'), hint=el('releaseHint');
  const book=!!el('book');
  const editing=()=>!!document.querySelector('dialog[open]') ||
    (!book && !el('entry').hidden) || !!el(book?'token':'key').value ||
    (!book && el('login').querySelector('button').disabled);
  const temporary=()=>book ? !el('book').hidden && !hasRecord :
    !document.querySelector('main').hidden && !localStorage.getItem('medbox.device.v1');
  let checking=false, pending=false, timer, leaving=false, manual=false;
  button.textContent='v'+current+' ↻';
  function apply(){
    clearTimeout(timer);
    if(!pending || leaving || document.hidden)return;
    if(editing() || busy){
      hint.textContent='有新版本，操作结束后更新';
      timer=setTimeout(apply,650);
      return;
    }
    if(!manual && temporary()){
      hint.textContent='有新版本，点版本号更新并重新登录';
      return;
    }
    leaving=true;
    const target=new URL(location.href);
    target.searchParams.set('_refresh',Date.now());
    location.replace(target.href);
  }
  async function check(force=false){
    if(document.hidden||leaving)return;
    if(force){
      if(editing()||busy){hint.textContent='请先完成当前操作，再点版本号刷新';return}
      if(temporary()&&!confirm('本次未记住令牌，刷新后需要重新登录。继续吗？'))return;
      manual=true;
      hint.textContent='检查更新中…';
    }
    if(checking)return;
    checking=true;
    try{
      const res=await fetch('./index.html?check='+Date.now(),{cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(10000)});
      if(!res.ok)throw Error();
      const version=(await res.text()).match(/<meta name="app-version" content="(\d+\.\d+\.\d+)">/)?.[1];
      if(!version)throw Error();
      const next=version.split('.').map(Number),now=current.split('.').map(Number);
      const diff=next.findIndex((n,i)=>n!==now[i]);
      if(diff>=0 && next[diff]<now[diff])throw Error();
      if(manual && (editing()||busy)){manual=false;hint.textContent='请先完成当前操作'}
      if(!manual && diff>=0 && Date.now()-Number(new URL(location.href).searchParams.get('_refresh'))<30000){
        hint.textContent='新版正在发布，请稍后点版本号刷新';
        return;
      }
      pending=manual||diff>=0;
      if(pending)apply();
    }catch{
      if(manual)hint.textContent='暂时无法刷新，稍后重试';
      manual=false;
    }finally{checking=false}
  }
  button.onclick=()=>check(true);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)check()});
  window.addEventListener('pageshow',e=>{if(e.persisted){leaving=false;check()}});
  check();
})();
