'use strict';

function validDate(day) {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const date = new Date(day+'T00:00:00Z');
  return !isNaN(+date) && date.toISOString().slice(0,10) === day;
}
function decodeEntries(rows) {
  if (!Array.isArray(rows)) throw Error('备份缺少账本。');
  const ids = new Set();
  return rows.map(e => {
    if(!e || typeof e.id!=='string' || !/^[\w-]{1,80}$/.test(e.id) || ids.has(e.id) ||
      !['income','expense'].includes(e.type) || !validDate(e.date) ||
      !Number.isSafeInteger(e.cents) || e.cents<=0 || e.cents>999999999 ||
      typeof e.category!=='string' || !e.category.trim() || e.category.length>100 ||
      typeof e.note!=='string' || e.note.length>200) throw Error('账本记录格式不正确。');
    ids.add(e.id);
    return {id:e.id,type:e.type,date:e.date,cents:e.cents,category:e.category.trim(),note:e.note};
  });
}
const money=n=>(n/100).toFixed(2);
function walletView(){
  const rows=state.entries.filter(e=>e.date.startsWith(walletMonth)).sort((a,b)=>b.date.localeCompare(a.date));
  const income=rows.filter(e=>e.type==='income').reduce((n,e)=>n+e.cents,0);
  const expense=rows.filter(e=>e.type==='expense').reduce((n,e)=>n+e.cents,0);
  return `<section class="stack"><div class="date-line"><h2>💰 资源账本</h2>
    <input id="wallet-month" type="month" aria-label="账本月份" value="${walletMonth}">
    <button type="button" class="primary" data-entry="">记一笔</button></div>
    <div class="panel wallet-stats"><div>收入<strong>¥ ${money(income)}</strong></div><div>支出<strong>¥ ${money(expense)}</strong></div><div>结余<strong>¥ ${money(income-expense)}</strong></div></div>
    <div class="stack">${rows.map(e=>`<button type="button" class="wallet-entry" data-entry="${e.id}">
      <span><strong>${esc(e.category)}</strong><small>${e.date}${e.note?' · '+esc(e.note):''}</small></span>
      <span class="wallet-${e.type}">${e.type==='income'?'+':'−'}¥ ${money(e.cents)}</span>
    </button>`).join('')||'<p class="panel hint">这个月还没有收支。</p>'}</div></section>`;
}
function editEntry(id){
  const entry=state.entries.find(e=>e.id===id);
  openModal(entry?'💰 编辑收支':'💰 记一笔',`<form id="account-entry" class="stack" data-id="${entry?.id||''}">
    <label class="field">类型<select name="type"><option value="expense">支出</option><option value="income" ${entry?.type==='income'?'selected':''}>收入</option></select></label>
    <label class="field">金额（元）<input name="amount" inputmode="decimal" required maxlength="10" placeholder="0.00" value="${entry?money(entry.cents):''}"></label>
    <label class="field">日期<input type="date" name="date" required value="${entry?.date||stamp()}"></label>
    <label class="field">分类<input name="category" required maxlength="40" value="${esc(entry?.category||'')}" placeholder="餐饮、交通、生活费"></label>
    <label class="field">备注<input name="note" maxlength="200" value="${esc(entry?.note||'')}"></label>
    <p class="error" data-error role="alert" hidden></p>
    <div class="actions">${entry?'<button type="button" class="danger" data-entry-delete="'+entry.id+'">删除</button>':''}<button class="primary">保存</button></div>
  </form>`);
}
function saveEntry(form){
  const data=Object.fromEntries(new FormData(form));
  const amount=data.amount.trim(), category=data.category.trim();
  if(!/^(?:0|[1-9]\d{0,6})(?:\.\d{1,2})?$/.test(amount)||Number(amount)<=0)return showError(form,'金额要大于 0，最多两位小数。');
  if(!category)return showError(form,'请填写分类。');
  if(!validDate(data.date))return showError(form,'请选择一个有效日期。');
  const [yuan,fen='']=amount.split('.');
  const entry={id:form.dataset.id||uid(),type:data.type,date:data.date,cents:Number(yuan)*100+Number(fen.padEnd(2,'0')),category,note:data.note.trim()};
  const at=state.entries.findIndex(e=>e.id===entry.id);
  if(at>=0)state.entries[at]=entry;else state.entries.push(entry);
  walletMonth=entry.date.slice(0,7);changed();modal.close();toast('💾 收支已保存');
}
function readDesktop(text){
  if(text.length>1024*1024)throw Error('请选择 1 MB 以内的存档。');
  const data=JSON.parse(text);
  if(!data||!Array.isArray(data.tasks)||!Array.isArray(data.entries))throw Error('这份文件不是电脑版 Navis 存档。');
  const next=structuredClone(state);
  const tasksById=new Set(Object.values(next.lanes).flat().map(t=>t.id));
  const entriesById=new Set(next.entries.map(e=>e.id));
  let tasks=0,entries=0;
  for(const old of data.tasks){
    if(!old||typeof old.id!=='string'||!validDate(old.date)||typeof old.title!=='string'||!old.title.trim())throw Error('电脑版日程记录有误。');
    const id='pc-'+old.id;
    if(tasksById.has(id))continue;
    const time=parseTime(typeof old.time==='string'?old.time:'');
    let range=time;
    if(time&&Number.isInteger(old.minutes)&&old.minutes>0){
      const start=Number(time.slice(0,2))*60+Number(time.slice(3,5)), end=start+old.minutes;
      if(end<1440)range=time+'–'+String(Math.floor(end/60)).padStart(2,'0')+':'+String(end%60).padStart(2,'0');
    }
    const location=old.source==='campus-buddy'&&old.location?' · '+old.location:'';
    const title=(old.title.trim()+location).slice(0,100);
    next.lanes[autoLane(time)].push({...task(id,title,range,!!time&&!old.planned,old.date),doneOn:old.done?old.date:''});
    tasksById.add(id);tasks++;
  }
  for(const old of data.entries){
    if(!old||typeof old.id!=='string')throw Error('电脑版账本记录有误。');
    const id='pc-'+old.id;
    if(entriesById.has(id))continue;
    next.entries.push({id,type:old.type,date:old.date,cents:old.cents,category:old.category||'其他',note:String(old.note||'').slice(0,200)});
    entriesById.add(id);entries++;
  }
  return {next:decode(JSON.stringify(next)),tasks,entries};
}