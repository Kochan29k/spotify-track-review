// Only the local owner build can write. File and hosted editions keep the portable exports.
function mountAuthor(api,current,setCatalog,stored=()=>[]){
  const $=key=>document.getElementById('author-'+key);
  const panel=document.getElementById('author');
  if(location.origin!=='http://127.0.0.1:47833'){
    if(location.protocol==='file:'){
      panel.hidden=false;$('login').hidden=true;
      $('status').textContent='Для записи в базу запустите AntiCensor-Review.cmd в папке AntiCensor. Сначала сохраните решения и исходную очередь, у локальной страницы отдельное хранилище.';
    }
    return;
  }
  panel.hidden=false;
  let poll,seq,feed,failed=false,polling=false,pending=0,delivery=Promise.resolve();
  let session,catalog,payload,busy=false,expiry,timer;
  const status=text=>{$('status').textContent=text;};
  function reset(){
    clearTimeout(expiry);
    clearInterval(poll);poll=seq=feed=null;failed=false;
    $('peer').textContent='';$('open').hidden=true;
    session=catalog=payload=null;
    $('login').hidden=false;
    for(const id of ['add','off','sync'])$(id).hidden=true;
    $('summary').textContent='';
  }
  async function request(route,body={}){
    const headers={'Content-Type':'application/json'};
    if(session)headers.Authorization='Bearer '+session.token;
    const r=await fetch('/'+route,{method:'POST',headers,body:JSON.stringify(body),credentials:'omit',redirect:'error'});
    const data=await r.json();
    if(r.status===401)reset();
    if(!r.ok)throw Error(data.error||'Не удалось обратиться к помощнику');
    return data;
  }
  function snapshot(){
    const decisions=api.decisions().filter(d=>!api.isAuto?.()||d.status!=='confirmed'||catalog.db.known.get(d.spotify_ids[0])?.yandex_id!==d.source_id);
    if(decisions.length)api.validate(decisions);
    const active=current(),db=catalog.db;
    const plan=ReviewCollection.preview(db,decisions,active);
    const rows=[];
    for(const d of decisions){
      if(d.status!=='confirmed')continue;
      const src=db.sources.get(d.source_id);
      const item=active.find(r=>r.source_id===d.source_id&&r.replacement_url===d.replacement_url);
      if(item?.source_duration_ms>0&&src?.duration_ms&&item.source_duration_ms!==src.duration_ms)
        throw Error('Изменилась длительность замены '+d.source_id+'. Обновите очередь.');
      const candidate=item?.candidates.find(c=>c.spotify_id===d.spotify_ids[0]);
      if(candidate&&src)rows.push({source_id:src.id,source_title:src.t,source_artists:src.a,
        version:src.v||[],duration_ms:src.duration_ms,replacement_url:d.replacement_url,candidates:[candidate]});
    }
    return {plan,data:{revision:catalog.revision,expected:plan.proposed.length,rows,decisions}};
  }
  function preview(){
    payload=null;
    $('add').disabled=true;
    if(!session||!catalog||busy)return;
    try{
      const {plan,data}=snapshot();
      $('summary').textContent='Повторы '+plan.duplicates.length+' · конфликты '+plan.blocked.length+
        (plan.blocked.length?' · '+plan.blocked[0].issue:' · Spotify перезапустится при записи');
      $('add').textContent='Добавить в AntiCensor · '+data.expected;
      if(data.expected&&!plan.blocked.length){payload=data;$('add').disabled=false;}
    }catch(e){$('summary').textContent=e.message;}
  }
  function update(){
    clearTimeout(timer);
    $('add').disabled=true;
    timer=setTimeout(preview,150);
  }
  async function run(fn){
    if(busy)return;
    busy=true;
    for(const id of ['add','off','sync','pin'])$(id).disabled=true;
    try{await fn();}catch(e){status(e.message||'Проверьте помощник и обновите каталог.');}
    finally{
      busy=false;
      for(const id of ['off','sync','pin'])$(id).disabled=false;
      preview();
    }
  }
  async function sync(background=false){
    const start=session;
    let data=background?await request('updates',{revision:catalog?.revision,seq}):await request('catalog');
    if(!start||session!==start||background&&(busy||pending))return;
    $('peer').textContent=data.spotify?'Spotify подключён':'Очередь доступна без Spotify';
    if(data.unchanged)return;
    if(background&&([...document.querySelectorAll('audio')].some(a=>!a.paused)||document.activeElement?.matches('textarea,input')))return;
    const db=ReviewCollection.catalog(data.index,data.rules);
    if(!background||data.revision!==catalog?.revision)await setCatalog(data.index,data.rules);
    if(session!==start||background&&pending)return;
    catalog={revision:data.revision,db};
    let warning='';
    if(data.feed&&!feed){
      const rows=stored().filter(r=>{
        const src=db.sources.get(r.source_id);
        return src&&src.url===r.replacement_url&&r.candidates?.length&&
          (!r.source_duration_ms||!src.duration_ms||src.duration_ms===r.source_duration_ms);
      });
      if(rows.length)try{
        if((await request('candidates',{rows})).added)data=await request('catalog');
      }catch{warning=' Сохранённую подборку не удалось перенести.';}
      if(start!==session)return;
    }
    if(data.feed){
      feed=data.feed;
      $('open').hidden=api.showAutomatic(feed);
      seq=feed.seq;
      if(!poll)poll=setInterval(()=>{
        if(session&&!busy&&!failed&&!polling&&!pending&&!document.hidden){
          polling=true;
          sync(true).catch(e=>status('Синхронизация · '+e.message)).finally(()=>{polling=false;});
        }
      },8000);
    }
    status('Подключено · '+data.index.length+' источников · '+data.rules.length+' правил.'+warning+
      (feed?.warnings?' Не прочитано отчётов: '+feed.warnings:'')+
      (api.isAuto?.()?' Категории могут пересекаться.':' Открытая очередь сохранена.'));
    preview();
  }
  $('open').onclick=()=>{if(feed&&confirm('Открыть очередь базы? Сохраните исходный файл текущей очереди. Решения останутся в браузере.')){
    api.showAutomatic(feed,true);$('open').hidden=true;preview();
  }};
  function send(route,body){
    if(!session)return;
    const start=session;
    pending++;
    delivery=delivery.then(async()=>{
      if(start!==session)return;
      await request(route,body);
    }).catch(e=>{failed=true;status('Не синхронизировано · '+e.message+' · сохраните экспорт перед обновлением');}).finally(()=>{pending--;});
    return delivery;
  }
  $('login').onsubmit=e=>{
    e.preventDefault();
    const pin=$('pin').value.trim();$('pin').value='';
    run(async()=>{
      if(!/^\d{4}$/.test(pin))throw Error('Введите 4 цифры PIN Track Review');
      session=await request('pair',{pin});
      $('login').hidden=true;
      for(const id of ['add','off','sync'])$(id).hidden=false;
      expiry=setTimeout(()=>{reset();status('Сессия завершена. Подключитесь заново.');},session.expires-Date.now());
      await sync();
    });
  };
  $('sync').onclick=()=>run(async()=>{await delivery;if(failed&&!confirm("Есть несинхронизированные правки. Загрузить решения помощника?"))return;await sync();failed=false;});
  $('off').onclick=()=>run(async()=>{try{await request('disconnect');}finally{reset();status('Отключено');}});
  $('add').onclick=()=>run(async()=>{
    await delivery;
    if(!payload||JSON.stringify(payload)!==JSON.stringify(snapshot().data))throw Error('Решения изменились. Проверьте сводку.');
    status('Идёт проверка и сборка. Оставьте страницу открытой…');
    const result=await request('review',payload);
    const message='Добавлено '+result.added+' · '+(result.installed?'установлено в Spotify':'уже в базе');
    try{await sync();status(message);}catch{status(message+'. Обновите каталог.');}
  });
  return {update,progress:body=>send('progress',body),candidates:rows=>send('candidates',{rows}),
    activeRows:()=>session&&feed?feed.rows.filter(r=>!r.categories.includes('missing')):[],
    manual:()=>{if(session&&feed)$('open').hidden=false;}};
}
