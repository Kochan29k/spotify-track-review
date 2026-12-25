// Local catalog, review candidates and resumable searches. No credentials in IndexedDB.
function mountCollection(api) {
  const $=id=>document.getElementById('pool-'+id), model=ReviewCollection;
  let snapshot={index:[],rules:[],rows:[],done:[],revision:0}, db,engine,storage,plan,stopped=false,busy=false;
  const message=text=>{$('message').textContent=text;};
  const errors=e=>message(e.message||String(e));
  let author;
  const invalidate=()=>{plan=null;$('draft').disabled=true;$('plan').replaceChildren();author?.update();};
  const disable=flag=>{
    busy=flag;
    for (const name of ['merge','open','start','files','retry','preview','review','save']) $(name).disabled=flag;
  };
  async function lock(fn) {
    if (busy)return;
    disable(true);
    try {await fn();} catch(e){errors(e);} finally {disable(false);}
  }
  const run=fn=>()=>lock(fn);
  async function commit(next) {
    const revision=snapshot.revision+1;
    if(storage) await new Promise((resolve,reject)=>{
      const tx=storage.transaction('catalog','readwrite'), table=tx.objectStore('catalog');
      tx.oncomplete=resolve;
      tx.onabort=()=>reject(tx.error||Error('База изменена в другом окне. Перезагрузите страницу.'));
      const check=table.get('revision');
      check.onsuccess=()=>{
        if((check.result||0)!==snapshot.revision){tx.abort();return;}
        table.put(revision,'revision');
        for(const key of ['index','rules','rows','done'])if(next[key]!==snapshot[key])table.put(next[key],key);
      };
    });
    snapshot={...next,revision};
    invalidate();
  }
  function setup(){
    db=model.catalog(snapshot.index,snapshot.rules);
    engine=ACMatcher.fromIndex(snapshot.index);
  }
  function ensure(){if(!db)throw Error('Сначала загрузите каталог и правила AntiCensor.');}
  function allRows(){return snapshot.rows.concat(author?.activeRows()||[]);}
  function current(){
    return api.tracks().map(t=>({
      source_id:t.sourceId||t.id,replacement_url:t.audioUrl||t.sourceUrl,source_duration_ms:t.raw?.source_duration_ms,
      candidates:(api.candidates?api.candidates(t):t.candidates).map(c=>({spotify_id:api.candidateId?api.candidateId(c):c.spotify_id,title:c.title,artists:c.artistList?.length?c.artistList:c.artist?[c.artist]:[],
        album:c.album,duration_ms:c.duration_ms,availability:c.availability,match_signals:Array.isArray(c.matchSignals)?c.matchSignals:[]}))
    }));
  }
  function update(){
    if(!db){$('stats').textContent='Загрузите каталог для объединения отчётов';return;}
    const gaps=model.gaps(db,allRows(),api.history(),snapshot.done);
    $('stats').textContent=[snapshot.index.length+' источников',snapshot.rows.reduce((n,r)=>n+r.candidates.length,0)+' пар',
      gaps.length+' для поиска',snapshot.done.length+' проверено через API',storage?'Сохранено локально':'Только в памяти'].join('   ·   ');
    results();
  }
  function results(){
    if(!db)return;
    const input=$('query').value.trim(),q=ACMatcher.norm(input);
    const rows=$('gaps').checked?model.gaps(db,allRows(),api.history(),[]):snapshot.index;
    const ids=new Set(allRows().map(r=>r.source_id));
    const list=$('results');list.replaceChildren();
    $('yandex').hidden=!input;
    $('yandex').href='https://music.yandex.ru/search?text='+encodeURIComponent(input);
    const words=q.split(' ').filter(Boolean);
    const found=rows.filter(r=>{const text=ACMatcher.norm([r.id,r.t,...r.a].join(' '));
      return words.every(w=>text.includes(w)||ScannerNames.latin(text).includes(ScannerNames.latin(w)));});
    const info=document.createElement('p');info.className='hint';info.textContent='Найдено '+found.length+(found.length>30?' · первые 30, уточните запрос':'');
    list.append(info);
    for(const row of found.slice(0,30)){
      const box=document.createElement('article'),title=document.createElement('strong'),meta=document.createElement('small');
      title.textContent=row.t+' · '+row.a.join(', ');
      const internal=/^600000001\d{6}$/.test(row.id);
      meta.textContent=(internal?'Возможный внутренний ID ':'ID ')+row.id+(row.duration_ms?' · '+Math.round(row.duration_ms/1000)+' с':'')+
        (ids.has(row.id)?' · есть кандидаты':'')+' · '+(row.url.includes('/Hazzz895/')?'Hazzz895':'fcensor-data');
      box.append(title,meta);
      for(const [label,url] of [['Поиск в Яндекс Музыке','https://music.yandex.ru/search?text='+encodeURIComponent(row.t+' '+row.a.join(' '))],
        ['Проверить ID',internal?null:'https://music.yandex.ru/track/'+row.id]]){
        if(!url)continue;
        const link=document.createElement('a');link.href=url;link.target='_blank';link.rel='noopener noreferrer';link.textContent=label+' ↗';box.append(link);
      }
      list.append(box);
    }
  }
  let debounce;
  $('query').oninput=()=>{clearTimeout(debounce);debounce=setTimeout(results,180);};
  $('gaps').onchange=results;
  $('files').onchange=async e=>{
    const files=Array.from(e.target.files);e.target.value='';
    if(!files.length)return;
    await lock(async()=>{
      if(files.length!==2)throw Error('Выберите вместе merged.json и spotify-matches.json.');
      const [index,rules]=await Promise.all(['merged.json','spotify-matches.json'].map(async name=>{
        const file=files.find(f=>f.name===name);
        if(!file||file.size>32000000)throw Error('Нужен файл '+name+' до 32 МБ.');
        return JSON.parse((await file.text()).replace(/^\uFEFF/,''));
      }));
      const catalog=model.catalog(index,rules),matcher=ACMatcher.fromIndex(index);
      const merged=model.merge([],snapshot.rows,catalog,'saved',matcher);
      if(merged.counts.skipped) {
        const stale=snapshot.rows.filter(r=>catalog.sources.get(r.source_id)?.url!==r.replacement_url);
        if(!confirm('Устаревших пар — '+merged.counts.skipped+'. Скачать их отдельно и оставить в новой подборке только актуальные?'))return;
        api.downloadText('spotify-candidates-stale.jsonl',stale.map(r=>JSON.stringify(r)).join('\n')+'\n');
      }
      await commit({...snapshot,index,rules,rows:merged.rows});
      db=catalog;engine=matcher;update();message('Каталог проверен. Можно добавлять открытые очереди.');
    });
  };
  $('merge').onclick=run(async()=>{
    ensure();
    const rows=current();if(!rows.length)throw Error('Откройте отчёт через «Загрузить файлы».');
    message('Сопоставляю кандидатов…');
    await new Promise(done=>setTimeout(done,0));
    const merged=model.merge(snapshot.rows,rows,db,'import',engine);
    if(!api.isAuto?.())await author?.candidates(rows.filter(r=>db.sources.get(r.source_id)?.url===r.replacement_url));
    const {added,duplicates,skipped,conflicts}=merged.counts;
    await commit({...snapshot,rows:merged.rows});update();
    message('Добавлено '+added+' · повторы '+duplicates+' · пропущено '+skipped+' · конфликтных пар '+conflicts);
  });
  $('save').onclick=run(async()=>{
    ensure();
    if(!snapshot.rows.length)throw Error('Подборка пуста.');
    api.downloadText('spotify-candidates.jsonl',snapshot.rows.map(row=>JSON.stringify(row)).join('\n')+'\n');
  });
  $('open').onclick=run(async()=>{
    ensure();
    if(!snapshot.rows.length)throw Error('Сначала добавьте кандидатов.');
    if(confirm('Открыть накопленные карточки вместо текущей очереди? Оценки сохранятся.'))api.open(snapshot.rows);
  });
  $('stop').onclick=()=>{stopped=true;message('Остановлю после текущего запроса.');};
  $('retry').onclick=run(async()=>{
    ensure();if(!confirm('Разрешить повторный поиск для ранее проверенных пустых результатов? Кандидаты сохранятся.'))return;
    await commit({...snapshot,done:[]});update();message('Пустые результаты можно искать повторно.');
  });
  $('start').onclick=run(async()=>{
    ensure();
    const limit=Number($('limit').value);
    if(!Number.isInteger(limit)||limit<1||limit>100)throw Error('Выберите от 1 до 100 запросов.');
    if(!storage)throw Error('Поиск с продолжением требует доступного IndexedDB.');
    const decisions=api.history(),work=model.gaps(db,allRows(),decisions,snapshot.done).slice(0,limit);
    if(!work.length)throw Error('Нет пропущенных источников.');
    if(!api.ready())throw Error('Настройте доступ во вкладке «Поиск в Spotify».');
    stopped=false;$('stop').disabled=false;
    let completed=0,added=0;
    try{
      for(const row of work){
        if(stopped)break;
        message('Поиск '+(completed+1)+' из '+work.length+' · '+row.t);
        const result=await model.search(row,engine,db,decisions,api.request);
        const merged=result.candidates.length?model.merge(snapshot.rows,[result],db,'api',engine):null;
        await commit({...snapshot,rows:merged?.rows||snapshot.rows,done:[...snapshot.done,model.version(row)]});
        if(result.candidates.length)await author?.candidates([result]);
        completed++;added+=merged?.counts.added||0;
        if(completed<work.length)await new Promise(done=>setTimeout(done,400));
      }
      message((stopped?'Остановлено. ':'')+'Проверено '+completed+' · новых пар '+added+'.');
    }catch(error){
      message('Сохранено шагов '+completed+'. '+error.message+' Продолжение начнётся с непройденного запроса.');
    }finally{$('stop').disabled=true;update();}
  });
  function preview(lines){
    ensure();invalidate();
    if(!lines.length)throw Error('Нет решений для сверки.');
    api.validate(lines);
    plan=model.preview(db,lines,[...snapshot.rows,...current()]);
    const list=$('plan'), summary=document.createElement('p');
    summary.textContent='К проверке '+plan.proposed.length+' · повторы '+plan.duplicates.length+' · блокировки '+plan.blocked.length;
    list.append(summary);
    for(const item of [...plan.blocked,...plan.proposed]){
      const text=document.createElement('p');
      const r=item.rule||item;
      text.textContent=(item.issue||r.spotify_title)+' · '+(r.yandex_id||r.source_id)+' ↔ '+r.spotify_id;
      list.append(text);
    }
    $('draft').disabled=!plan.proposed.length || !!plan.blocked.length;
    message(plan.blocked.length?'Устраните конфликты перед выгрузкой.':'Сверьте каждую версию аудио. Черновик не меняет рабочие правила.');
  }
  $('preview').onclick=run(async()=>preview(api.decisions()));
  $('review').onchange=e=>{
    const file=e.target.files[0];e.target.value='';
    if(file)lock(async()=>{invalidate();if(file.size>32000000)throw Error('Файл слишком большой.');
      preview((await file.text()).trim().split(/\r?\n/).filter(s=>s.trim()).map(s=>JSON.parse(s)));});
  };
  $('draft').onclick=()=>{if(plan?.proposed.length&&!plan.blocked.length)api.downloadJson('anticensor-review-draft.json',plan);};
  lock(async()=>{
    try{
      storage=await new Promise((resolve,reject)=>{
        const req=indexedDB.open('track-review-collection-v1',1);
        req.onupgradeneeded=()=>req.result.createObjectStore('catalog');
        req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
      });
      const table=storage.transaction('catalog').objectStore('catalog');
      const values=await Promise.all(Object.keys(snapshot).map(key=>new Promise((resolve,reject)=>{
        const req=table.get(key);req.onsuccess=()=>resolve([key,req.result??snapshot[key]]);req.onerror=()=>reject(req.error);
      })));
      snapshot=Object.fromEntries(values);
      if(snapshot.index.length)setup();
    }catch(e){storage=null;message('Локальное хранилище недоступно. Скачайте подборку перед закрытием.');}
    update();
  });
  if(typeof mountAuthor==='function')author=mountAuthor(api,current,async(index,rules)=>{
    if(busy)throw Error('Дождитесь окончания операции в каталоге.');
    const catalog=model.catalog(index,rules),matcher=ACMatcher.fromIndex(index);
    disable(true);
    try{
      await commit({...snapshot,index,rules});
      db=catalog;engine=matcher;update();
    }finally{disable(false);}
  },()=>snapshot.rows);
  return {update,invalidate,progress:body=>author?.progress(body),manual:()=>author?.manual()};
}
