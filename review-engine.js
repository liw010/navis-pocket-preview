// Shared by the PC service and the installed pocket app. The cloud only sees
// this projection, never a serialized Navis workspace.
(function(root){
'use strict';
const table='nav_review_v1', columns='task,label,slot,slot_rev,done,done_rev';
const validId=id=>/^fin26-\d{8}-\d{4}$/.test(id);
const day=d=>/^\d{4}-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().startsWith(d);
function validSlot(slot){
  const [date,start,n,...extra]=slot.split('|');
  return !extra.length&&day(date)&&(!start||/^([01]\d|2[0-3]):[0-5]\d$/.test(start))&&
    /^[1-9]\d{0,3}$/.test(n)&&+n+(start?60*Number(start.slice(0,2))+Number(start.slice(3)):0)<=1440;
}
function unwrap({data,error}){if(error)throw error;return data;}
const part=(r,f)=>({value:r[f],rev:r[f+'_rev']});
function create(api){
  let book=api.load(), busy=false, queued=false, timer, conflicts=[], choice;
  const save=()=>api.save(book);
  function schedule(delay=350){
    clearTimeout(timer);
    timer=setTimeout(tick,delay);
  }
  function resolve(c,local){
    if(!c||!conflicts.some(x=>JSON.stringify(x)===JSON.stringify(c)))return;
    choice={...c,keep:local};schedule(0);
  }
  async function tick(){
    if(busy){queued=true;return;}
    if(api.blocked())return;
    busy=true;
    let pending=false;
    try{
      const client=await api.client();
      if(!client)return;
      const rows=unwrap(await client.from(table).select(columns).order('task'));
      if(api.blocked())return;
      for(const r of rows)if(!validId(r.task)||!validSlot(r.slot)||(r.done&&!day(r.done)))throw Error('invalid row');
      if(!rows.length&&!api.provision){api.status('等待电脑上传');return;}
      if(api.provision)await api.provision(client,rows);
      if(api.blocked())return;
      api.seed?.(rows,book);
      const issues=[],writes=[];
      // Merge the two independently versioned fields using one local snapshot.
      // There are no awaits between reading local state and committing pulls.
      for(const r of rows){
        const id=r.task, t=api.read(id,r,book[id]);if(!t)continue;
        const prev=book[id]||={};
        for(const f of ['done','slot']){
          const here=t[f], remote=part(r,f), there=remote.value;
          let base=prev[f];
          if(here===there){prev[f]=remote;continue;}
          if(f==='slot'?!validSlot(here):here&&!day(here)){pending=true;continue;}
          if(base?.sending!==undefined&&base.sending===there&&remote.rev===base.rev+1)base=remote;
          if(!base){
            // Bring forward a first local check only if there has been no cloud undo.
            if(f==='done'&&here&&!there&&remote.rev===0)base=remote;
            else if(f==='done'&&!here)base={value:here,rev:-1};
          }
          if(!base||(base.value!==here&&base.rev!==remote.rev&&base.value!==there)){
            const issue={id,f,label:r.label,here,there,rev:remote.rev};
            if(choice&&Object.keys(issue).every(k=>choice[k]===issue[k])){
              base=choice.keep?remote:{value:here,rev:-1};choice=null;
            }else{issues.push(issue);continue;}
          }
          if(base.value===here){
            api.apply(id,f,there);prev[f]=remote;
          }else{
            prev[f]={...remote,sending:here};
            writes.push({id,f,here,rev:remote.rev});
          }
        }
      }
      api.commit();
      save();
      conflicts=issues;
      for(const {id,f,here,rev} of writes){
        if(api.blocked()){queued=true;break;}
        const idx=f+'_rev';
        const result=unwrap(await client.from(table).update({[f]:here,[idx]:rev+1})
          .eq('task',id).eq(idx,rev).select('task'));
        if(result.length!==1){queued=true;break;}
        book[id][f]={value:here,rev:rev+1};
        save();
      }
      if(issues.length)api.status('有 '+issues.length+' 处待确认',issues[0]);
      else if(pending)api.status('请检查复习时段');
      else if(queued)api.status('正在同步…');
      else api.status('已同步 '+rows.length+' 项');
    }catch(err){
      if(api.rollback)api.rollback();
      book=api.load();
      api.status(err?.status===401||err?.code==='PGRST301'?'请重新连接':'待重试 · 本机保留');
    }finally{
      busy=false;
      if(queued){queued=false;schedule(500);}
    }
  }
  return {tick,schedule,resolve};
}
const review={table,columns,validId,validSlot,create,unwrap};
if(typeof module==='object'&&module.exports)module.exports=review;
else root.NavisReview=review;
})(globalThis);
