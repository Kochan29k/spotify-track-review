// Convert Scanner reports and old AntiCensor backups into queue v1, never into decisions.
(function(root) {
  'use strict';
  const sid = value => typeof value==='string' && /^\d+$/.test(value);
  const spotify = value => typeof value==='string' && /^[a-zA-Z0-9]{22}$/.test(value);
  const strings = list => Array.isArray(list) ? list.filter(x=>typeof x==='string' && x.trim()) : [];
  function validFile(id,url) {
    return sid(id) && typeof url==='string' && /^https:\/\/raw\.githubusercontent\.com\/(?:Hazzz895\/FckCensorData|fcensor-data\/FkCensorData(?:_\d+)?)\/(?:refs\/heads\/)?main\/tracks\/\d+$/i.test(url) && url.endsWith('/'+id);
  }
  function convert(rows,catalog,backup=false) {
    if (!Array.isArray(rows)||!Array.isArray(catalog)) throw Error('Нужны массивы matches.json и catalog.json.');
    const sources=new Map(), seen=new Set(), groups=new Map(), rejected=new Set();
    let skipped=0;
    for(const item of catalog) {
      if (!sid(item?.source_id)||sources.has(item.source_id)||!Array.isArray(item.records))
        throw Error('Неверный или повторяющийся ID в catalog.json.');
      sources.set(item.source_id,item);
    }
    for(const t of rows) {
      if (!spotify(t?.spotify_id) || t.manual_id || t.recheck_required) {skipped++;continue;}
      if (!backup && t.uri!=='spotify:track:'+t.spotify_id) throw Error('Spotify ID не совпадает с URI.');
      if (seen.has(t.spotify_id)) {
        if (backup) throw Error('Две локальные пары для одного Spotify ID.');
        rejected.add(t.spotify_id);
      }
      seen.add(t.spotify_id);
    }
    for(const t of rows) {
      if (!spotify(t?.spotify_id)||t.manual_id||t.recheck_required) continue;
      if (rejected.has(t.spotify_id)) {skipped++;continue;}
      const options=backup?[t]:t.candidates;
      if(!Array.isArray(options)) throw Error('В отчёте отсутствует список кандидатов.');
      if(!options.length) skipped++;
      for (const option of options) {
        const id=option?.source_id, item=sources.get(id);
        if (!sid(id)||(!backup&&!item)) throw Error('Сверьте файлы одного запуска Scanner. Не найден ID источника.');
        const audio=backup ? {url:t.replacement_url} : item.records.find(r=>validFile(id,r?.url));
        if (!validFile(id,audio?.url)) {skipped++;continue;}
        const title=strings(audio.titles)[0] || strings(item?.records.flatMap(r=>r.titles||[]))[0] || 'Источник '+id;
        if (!groups.has(id)) {
          const group={schema:'spotify-track-review-queue',schema_version:1,record_type:'queue_item',
            queue_id:(backup?'submission-':'scanner-')+id,source_id:id,source_title:title,
            source_artists:strings(audio.artists),replacement_url:audio.url,candidates:[]};
          if(Number.isSafeInteger(audio.duration_ms)&&audio.duration_ms>0)group.source_duration_ms=audio.duration_ms;
          groups.set(id,group);
        }
        const group=groups.get(id);
        if (group.replacement_url!==audio.url) throw Error('Разные версии аудио для ID '+id);
        if (group.candidates.some(c=>c.spotify_id===t.spotify_id)) continue;
        const signals=backup?['local_confirmed']:['scanner',...strings(option.flags).map(s=>'scanner_'+s)];
        if(item?.possible_internal_id)signals.push('recheck_required');
        const c={spotify_id:t.spotify_id,spotify_url:'https://open.spotify.com/track/'+t.spotify_id,
          availability:t.playable===true?'available':'unknown',match_signals:signals};
        if(!backup){
          c.title=typeof t.title==='string'?t.title:'';
          c.artists=strings(t.artists);
          if(typeof t.album==='string')c.album=t.album;
          if(Number.isFinite(option.score))c.automated_score=option.score;
          if(Number.isSafeInteger(t.duration_ms)&&t.duration_ms>0)c.duration_ms=t.duration_ms;
        }
        group.candidates.push(c);
      }
    }
    if (!groups.size) throw Error('Нет новых пар с подходящими ссылками на аудио.');
    const records=Array.from(groups.values(),(value,index)=>{
      value.queue_id+='-'+value.candidates.map(c=>c.spotify_id).sort().join('-');
      return {value,line:index+1};
    });
    return {records,skipped};
  }
  function fromBackup(value) {
    const state=value?.state;
    if(value?.format!=='anticensor-local-decisions'||value.version!==1||!Array.isArray(state?.matches)||!Array.isArray(state.decisions))
      throw Error('Неизвестная версия копии AntiCensor.');
    const blocked=new Set(state.decisions.filter(d=>!d.superseded_by && (d.recheck_required || d.status!=='confirmed')).map(d=>d.source_id+':'+d.spotify_id));
    return convert(state.matches.filter(m=>!blocked.has(m.source_id+':'+m.spotify_id)),[],true);
  }
  root.ScannerBridge={convert,fromBackup,validFile};
})(globalThis);
