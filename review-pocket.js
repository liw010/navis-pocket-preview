// Loaded after the pocket app. Private QR data is decoded on this device.
(()=>{
'use strict';
const api=window.NavisReview;
const button=$('#review'), base=STORE+':review:', linkKey=base+'device';
let link=null,client,engine,issue,message='',account,dirty=false,snapshot,stream,frame;
const parse=(k,otherwise)=>JSON.parse(localStorage.getItem(k)||'null')||otherwise;
const fields=v=>[v.url,v.publishable];
const scope=v=>base+new URL(v.url).hostname+':';
const makeClient=v=>window.supabase.createClient(...fields(v),{
  auth:{storageKey:scope(v)+'session',detectSessionInUrl:false},
  global:{fetch:(url,o)=>fetch(url,{...o,signal:o?.signal||AbortSignal.timeout?.(20000)})}
});
function status(text,conflict){
  message=text;issue=conflict;
  const ok=text.startsWith('已同步');
  button.textContent=conflict?'需确认':ok?'已同步':link?'待同步':'复习同步';
  button.setAttribute('aria-label','复习同步 · '+(text||'未配对'));
  button.dataset.mode=conflict?'alert':ok?'ok':'';
  if($('#review-status'))$('#review-status').textContent=text;
}
function minutes(s){return +s.slice(0,2)*60+Number(s.slice(-2));}
function range(start,n){
  if(!start)return '';
  const end=minutes(start)+Number(n);
  return end>=1440?start:start+'–'+String(Math.floor(end/60)).padStart(2,'0')+':'+String(end%60).padStart(2,'0');
}
function start(){
  const key=scope(link)+account;
  engine=api.create({
    load:()=>parse(key,{}),save:book=>localStorage.setItem(key,JSON.stringify(book)),
    blocked:()=>!link||!!storageError||modal.open||!!drag||!!$('#quick [name=title]')?.value||!!$('#add-skill input')?.value,
    async client(){
      if(!navigator.onLine){status('离线 · 本机保留');return;}
      if(localStorage.getItem(linkKey)!==JSON.stringify(link)){location.reload();return;}
      const session=await client.auth.getSession();
      if(session.error)throw session.error;
      if(session.data.session?.user.id!==account){status('登录已过期，请重新配对');return;}
      return client;
    },
    seed(rows,book){
      snapshot=state;dirty=false;
      const missing=rows.filter(r=>!book[r.task]&&!locate('pc-'+r.task));
      if(missing.length){
        const tasks=missing.map(r=>{
          const [date,time,n]=r.slot.split('|');
          return {id:r.task,date,title:r.label,time,minutes:+n,done:false};
        });
        state=readDesktop(JSON.stringify({tasks,entries:[]})).next;
        dirty=true;
      }
    },
    read(id,r,prev){
      const rec=locate('pc-'+id);if(!rec)return;
      const t=rec.t,[start,end]=t.time.split('–');
      const n=end?minutes(end)-minutes(start):(prev?.slot?.value||r.slot).split('|')[2];
      return {done:t.doneOn,slot:[t.date,start,n].join('|')};
    },
    apply(id,f,v){
      if(snapshot===state)state=structuredClone(state);
      const rec=locate('pc-'+id),t=rec.t;
      if(f==='done')t.doneOn=v;
      else{
        const [date,time,n]=v.split('|');
        t.date=date;t.time=range(time,n);
        const lane=autoLane(time);
        if(lane!==rec.lane){rec.list.splice(rec.index,1);state.lanes[lane].push(t);}
      }
      dirty=true;
    },
    commit(){
      if(dirty){
        localStorage.setItem(STORE,JSON.stringify(state));hud();render();
      }
      dirty=false;snapshot=null;
    },
    rollback(){if(snapshot)state=snapshot;snapshot=null;dirty=false;},
    status
  });
  engine.tick();
}
function stopScan(){
  if(stream)stream.getTracks().forEach(t=>t.stop());
  stream=null;clearTimeout(frame);
}
function readQR(image,w,h){
  if(!w||!h)return;
  const scale=Math.min(1,1000/Math.max(w,h)),canvas=document.createElement('canvas');
  canvas.width=Math.round(w*scale);canvas.height=Math.round(h*scale);
  const ctx=canvas.getContext('2d',{willReadFrequently:true});
  ctx.drawImage(image,0,0,canvas.width,canvas.height);
  const pixels=ctx.getImageData(0,0,canvas.width,canvas.height);
  return window.jsQR(pixels.data,pixels.width,pixels.height,{inversionAttempts:'dontInvert'})?.data;
}
async function pair(raw){
  stopScan();
  const hint=$('#pair-hint');if(!hint)return;
  hint.textContent='正在连接…';
  const video=$('#pair-video');if(video)video.hidden=true;
  try{
    const v=JSON.parse(raw);
    if(v.navis!==1||!/^https:\/\/[a-z0-9]{20}\.supabase\.co$/.test(v.url)||
      !/^sb_publishable_[\w-]+$/.test(v.publishable)||!/^navis-sync-[a-f0-9]+@example\.com$/.test(v.email)||
      typeof v.password!=='string'||v.password.length<24)throw Error();
    if(link&&v.url!==link.url)throw Error();
    const cfg={url:v.url,publishable:v.publishable};
    const next=client||makeClient(cfg);
    const result=api.unwrap(await next.auth.signInWithPassword({email:v.email,password:v.password}));
    const uid=result.user.id;
    if(account&&uid!==account)throw Error();
    const saved={...cfg,user:uid};
    localStorage.setItem(linkKey,JSON.stringify(saved));
    client=next;account=uid;link=saved;
    if(hint.isConnected)modal.close();
    status('正在同步…');
    if(engine)engine.schedule(0);else start();
    toast('已配对，正在读取复习任务');
  }catch{hint.textContent='配对失败。请联网，并扫描自己电脑上的 Navis 私人配对码。';}
}
async function scan(){
  const hint=$('#pair-hint'),video=$('#pair-video');stopScan();
  try{
    const s=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:'environment'},width:{ideal:1280}}});
    if(!video.isConnected||!modal.open){s.getTracks().forEach(t=>t.stop());return;}
    stream=s;video.srcObject=s;video.hidden=false;await video.play();
    hint.textContent='对准电脑上的完整二维码。画面只在本机处理。';
    function check(){
      if(!stream||!modal.open||!video.isConnected)return stopScan();
      const raw=readQR(video,video.videoWidth,video.videoHeight);
      if(raw)return void pair(raw);
      frame=setTimeout(check,240);
    }
    check();
  }catch{stopScan();video.hidden=true;hint.textContent='相机不可用。请在系统浏览器中允许相机，或选择配对码图片。';}
}
function show(){
  const current=issue;
  const label=x=>esc(x?x.replaceAll('|',' · ')+(current.f==='slot'?' 分钟':' 已完成'):'未完成');
  const connected=link&&!message.includes('过期')&&!message.includes('重新连接');
  const body=current?
    '<p>'+esc(current.label)+'</p><p>两端都修改了'+(current.f==='done'?'打卡':'时段')+'。选一条保留。</p>'+
    '<button id="review-local">手机　'+label(current.here)+'</button><button id="review-remote">云端　'+label(current.there)+'</button>':
    connected?'<button class="primary" id="review-now">立即同步</button>':
    '<p>在电脑版「期末复习」点「配对手机」，显示私人配对码。请只扫描自己电脑上的二维码。</p>'+
    '<video id="pair-video" style="width:100%;max-height:34vh" muted playsinline hidden></video>'+
    '<button class="primary" id="pair-scan">扫码配对</button><button id="pair-pick">选择配对码图片</button>'+
    '<input type="file" id="pair-photo" hidden accept="image/*"><p class="hint" role="status" id="pair-hint"></p>';
  openModal('复习同步','<div class="stack"><strong id="review-status" role="status">'+esc(message||'未配对')+'</strong>'+body+
    '<p class="hint">只同步期末复习任务的打卡和时段。首次配对会添加缺少的任务。改名和删除仅影响本机，账本及其他日程留在本机。</p>'+
    (link?'<button class="quiet" id="unpair">断开本机配对</button>':'')+'</div>');
  modal.addEventListener('close',stopScan,{once:true});
  if($('#pair-scan')){
    $('#pair-scan').onclick=scan;
    $('#pair-pick').onclick=()=>{stopScan();$('#pair-photo').click();};
    $('#pair-photo').onchange=async e=>{
      const file=e.target.files[0];if(!file)return;
      const url=URL.createObjectURL(file);
      try{
        const img=new Image();img.src=url;await img.decode();
        const data=readQR(img,img.naturalWidth,img.naturalHeight);if(!data)throw Error();
        await pair(data);
      }catch{if($('#pair-hint'))$('#pair-hint').textContent='没有识别到二维码，请选择清晰完整的配对码。';}
      finally{URL.revokeObjectURL(url);e.target.value='';}
    };
  }
  if(current)for(const keep of [true,false])$(keep?'#review-local':'#review-remote').onclick=()=>{
    modal.close();engine.resolve(current,keep);status('正在同步…');
  };
  if($('#review-now'))$('#review-now').onclick=()=>{modal.close();engine.schedule(0);};
  if($('#unpair'))$('#unpair').onclick=async()=>{
    if(!confirm('断开后保留手机上的记录，未上传的修改将暂停同步。确定断开？'))return;
    const key=scope(link)+'session';
    link=null;localStorage.removeItem(linkKey);
    try{await client.auth.signOut({scope:'local'});}catch{}
    localStorage.removeItem(key);location.reload();
  };
}
button.onclick=show;
window.addEventListener('navis:changed',()=>{if(engine){if(!issue)status(navigator.onLine?'等待同步…':'离线 · 本机保留');engine.schedule();}});
window.addEventListener('online',()=>engine?.schedule(0));
window.addEventListener('offline',()=>{if(engine&&!issue)status('离线 · 本机保留');});
window.addEventListener('storage',e=>{
  if(e.key===linkKey||e.key===STORE){
    if(modal.open||drag||$('#quick [name=title]')?.value){storageError='另一窗口有更新，请保存输入后刷新。';$('#storage-note').hidden=false;$('#storage-note').textContent=storageError;return;}
    location.reload();
  }
});
document.addEventListener('visibilitychange',()=>{if(document.hidden)stopScan();else engine?.schedule(0);});
modal.addEventListener('close',()=>engine?.schedule(200));
setInterval(()=>{if(!document.hidden)engine?.tick();},15000);
try{
  link=parse(linkKey,null);
  if(link){account=link.user;client=makeClient(link);status('正在同步…');start();}
  else status('');
}catch{status('请检查本机存储');}
})();
