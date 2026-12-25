// Pure data operations. Imported recommendations are never decisions.
(function(root) {
  'use strict';
  const valid=id=>typeof id==='string' && /^[A-Za-z0-9]{22}$/.test(id);
  const strings=list=>Array.isArray(list)?list.filter(s=>typeof s==='string'&&s.trim()):[];
  const uniq=values=>Array.from(new Set(values));
  const version=r=>JSON.stringify([r.id,r.url,r.t,r.a,r.duration_ms||null,r.v||[]]);
  function catalog(index,rules) {
    if(!Array.isArray(index)||!index.length||!Array.isArray(rules))throw Error('Нужны merged.json и spotify-matches.json из одной сборки.');
    const sources=new Map(),known=new Map();
    for(const row of index){
      if(!ScannerBridge.validFile(row?.id,row.url)||!row.t||typeof row.t!=='string'||!strings(row.a).length||sources.has(row.id))
        throw Error('Каталог повреждён или содержит повторные ID.');
      sources.set(row.id,row);
    }
    for(const rule of rules){
      if(!valid(rule?.spotify_id)||!sources.has(rule.yandex_id)||known.has(rule.spotify_id))throw Error('Правила не соответствуют каталогу.');
      known.set(rule.spotify_id,rule);
    }
    return {sources,known};
  }
  function queueRow(row){
    return {schema:'spotify-track-review-queue',schema_version:1,record_type:'queue_item',queue_id:'pool-'+row.id,
      source_id:row.id,source_title:row.t,source_artists:row.a,replacement_url:row.url,
      source_duration_ms:row.duration_ms,candidates:[]};
  }
  function merge(previous,rows,db,origin,engine) {
    const groups=new Map(),owners=new Map(),counts={added:0,duplicates:0,skipped:0,conflicts:0};
    for(const [batch,source] of [[previous,'saved'],[rows,origin]]){
      for(const row of batch) {
        const current=db.sources.get(row.source_id);
        if(!current || current.url!==row.replacement_url) {
          if(source==='saved')throw Error('В накопленных данных есть устаревшие ссылки. Сохраните их в файл и откройте новую подборку.');
          counts.skipped+=row.candidates.length||1;continue;
        }
        for(const item of row.candidates){
          const id=item.spotify_id;
          if(!valid(id)){counts.skipped++;continue;}
          const signals=strings(item.match_signals);
          const provenance=source==='saved'?[]:[source];
          const artistList=strings(item.artists);
          const track={title:typeof item.title==='string'?item.title:'',artists:artistList,
            album:typeof item.album==='string'?item.album:'',duration_ms:Number.isSafeInteger(item.duration_ms)?item.duration_ms:undefined};
          const ranked=source!=='saved'&&track.title&&artistList.length&&engine?
            ACMatcher.find(track,engine).candidates.find(c=>c.source_id===current.id):null;
          const score=ranked?.score ?? (source==='saved'?item.automated_score:undefined);
          const evidence=uniq([...signals,...provenance,...(ranked?.flags||[]),
            ...(source!=='saved'&&track.title&&artistList.length&&engine&&!ranked?['recheck_required']:[])]);
          if(!groups.has(current.id))groups.set(current.id,queueRow(current));
          const group=groups.get(current.id);
          const existing=group.candidates.find(c=>c.spotify_id===id);
          if(existing){
            existing.match_signals=uniq([...existing.match_signals,...evidence]);
            if(!existing.title&&track.title)Object.assign(existing,track);
            if(Number.isFinite(score))existing.automated_score=score;
            counts.duplicates++;continue;
          }
          const record={...track,spotify_id:id,spotify_url:'https://open.spotify.com/track/'+id,
            availability:['available','region_unavailable'].includes(item.availability)?item.availability:'unknown',
            match_signals:evidence,automated_score:Number.isFinite(score)?score:undefined};
          group.candidates.push(record);
          if(!owners.has(id))owners.set(id,new Set());
          owners.get(id).add(current.id);
          if(source!=='saved')counts.added++;
        }
      }
    }
    for(const group of groups.values())for(const c of group.candidates){
      const known=db.known.get(c.spotify_id);
      if(owners.get(c.spotify_id).size>1 || known&&(known.status==='Не совпадает'||known.yandex_id!==group.source_id)) {
        c.match_signals=uniq([...c.match_signals,'recheck_required','id_conflict']);counts.conflicts++;
      }
    }
    return {rows:Array.from(groups.values()),counts};
  }
  function gaps(db,rows,decisions=[],done=[]) {
    const skip=new Set(rows.filter(r=>r.candidates.length).map(r=>r.source_id));
    for(const rule of db.known.values())if(rule.status!=='Не совпадает')skip.add(rule.yandex_id);
    for(const d of decisions)if(['confirmed','no_spotify_match'].includes(d.status)&&db.sources.get(d.source_id)?.url===d.replacement_url)skip.add(d.source_id);
    const completed=new Set(done);
    return [...db.sources.values()].filter(r=>!skip.has(r.id)&&!completed.has(version(r)));
  }
  async function search(row,engine,db,decisions,request) {
    const rejected=new Set(decisions.filter(d=>d.status==='rejected'&&d.source_id===row.id&&d.replacement_url===row.url).flatMap(d=>d.spotify_ids));
    const data=await request(row.t+' '+row.a[0]);
    if(!Array.isArray(data))throw Error('Некорректный ответ поиска Spotify');
    const result=queueRow(row);
    for(const t of data){
      if(!valid(t?.id)||db.known.has(t.id)||rejected.has(t.id)||!Array.isArray(t.artists)||!t.name)continue;
      const candidate={title:t.name,artists:t.artists.map(a=>a.name).filter(Boolean),album:t.album?.name||'',duration_ms:t.duration_ms};
      const found=ACMatcher.find(candidate,engine);
      const match=found.candidates.find(c=>c.source_id===row.id);
      if(!match)continue;
      result.candidates.push({...candidate,spotify_id:t.id,spotify_url:'https://open.spotify.com/track/'+t.id,
        automated_score:match.score,match_signals:['api',...match.flags,...(found.candidates.length>1?['recheck_required']:[])],
        availability:t.is_playable===true?'available':'unknown'});
    }
    return result;
  }
  function preview(db,records,rows) {
    const proposed=[],blocked=[],duplicates=[],decisions=new Map(),owners=new Map(),bySource=new Map();
    for(const d of records) {
      if(!d.decision_id||d.schema!=='spotify-track-review-decisions'||d.schema_version!==1||d.record_type!=='decision')throw Error('Ожидаются решения Track Review v1.');
      const prior=decisions.get(d.decision_id);
      if(prior && JSON.stringify(prior)!==JSON.stringify(d))throw Error('Конфликт decision_id. Сверьте журнал.');
      decisions.set(d.decision_id,d);
    }
    for(const d of decisions.values()) {
      if(!bySource.has(d.source_id))bySource.set(d.source_id,[]);
      bySource.get(d.source_id).push(d);
      if(d.status!=='confirmed')continue;
      const id=d.spotify_ids?.[0];
      if(!owners.has(id))owners.set(id,new Set());
      owners.get(id).add(d.source_id);
    }
    for(const d of decisions.values()) {
      if(d.status!=='confirmed')continue;
      const id=d.spotify_ids?.[0],row=db.sources.get(d.source_id),known=db.known.get(id);
      const candidate=rows.find(r=>r.source_id===d.source_id&&r.replacement_url===d.replacement_url)?.candidates.find(c=>c.spotify_id===id);
      const conflict=bySource.get(d.source_id).some(other=>other.status!=='confirmed'&&
        (other.scope==='source'||other.spotify_ids?.includes(id)));
      const issue=!valid(id)||d.scope!=='candidate'||!Array.isArray(d.spotify_ids)||d.spotify_ids.length!==1?'Некорректная пара':
        !row||row.url!==d.replacement_url?'Изменился источник или URL':
        owners.get(id).size>1||conflict||known&&(known.yandex_id!==d.source_id||known.status==='Не совпадает')?'Конфликт правила или решений':
        !candidate?'Нет кандидата для сверки':candidate.match_signals?.includes('id_conflict')?'Несколько источников Spotify ID':'';
      if(issue){blocked.push({source_id:d.source_id,spotify_id:id,issue});continue;}
      if(known||proposed.some(p=>p.rule.spotify_id===id)){duplicates.push(id);continue;}
      proposed.push({decision_id:d.decision_id,replacement_url:row.url,version:row.v||[],duration_ms:row.duration_ms,
        rule:{spotify_id:id,yandex_id:d.source_id,spotify_title:candidate.title||row.t,artists:candidate.artists?.length?candidate.artists:row.a,status:'verified_review'}});
    }
    return {format:'anticensor-review-draft-v1',proposed,blocked,duplicates};
  }
  root.ReviewCollection={catalog,merge,version,gaps,search,preview};
})(globalThis);
