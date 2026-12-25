// Shared by CLI, Spicetify and Track Review. Ranking never confirms a pair.
const ACMatcher = ((Names)=>{
'use strict';
const uniq = list => [...new Set(list.filter(Boolean))];
const decode = s => String(s || '').replace(/\\([\[\]*_()|])/g, '$1')
  .replace(/&amp;|&#38;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();
const norm = value => decode(value).normalize('NFKC').toLowerCase().replace(/ё/g, 'е')
  .replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const stem = name => decode(name).replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
  .replace(/\s+[-–—]\s+.*/, '').replace(/\s+(?:feat\.?|ft\.?|featuring)\s+.+$/i,'');
const base = name => norm(stem(name)) || norm(name);
const titleKeys = title => Names.keys(stem(title).trim()||title);
const milliseconds = n => Number.isSafeInteger(n) && n>0 && n<=86400000 ? n : null;
function versions(name) {
  const words = ' ' + norm(name) + ' ';
  return Object.entries({
    remix: / (remix|rmx|ремикс) /, live: / (live|лайв|концертная) /,
    piano: / (piano|пиано|фортепиано) /, acoustic: / (acoustic|акустика|акустическая|unplugged) /,
    instrumental: / (instrumental|инструментал|минус|karaoke) /,
    remaster: / (remaster\w*|ремаст[а-я]*) /, demo: / (demo|демо) /,
    slow: / (slowed|slower) /, fast: / (sped up|speed up|nightcore) /,
    edit: / (edit|extended|radio version) /, cover: / (cover|кавер) /,
    clean: / (clean|censored|цензурная) /, explicit: / (explicit|uncensored|без цензуры) /
  }).filter(([,re])=>re.test(words)).map(([key])=>key).join('+');
}
function put(map,key,value) {
  if (!key) return;
  if (!map.has(key)) map.set(key,new Set());
  map.get(key).add(value);
}
function parseReadme(text, markdown) {
  const out = new Map();
  for (const line of text.split(markdown ? /\r?\n/ : /<tr>/)) {
    const row = line.split('</tr>')[0];
    const track = markdown
      ? row.match(/\[((?:\\.|[^\]\\])+)\]\(https:\/\/music\.yandex\.ru\/track\/(\d+)\)/)
      : row.match(/\/track\/(\d+)">([^<]+)<\/a>/);
    if (!track) continue;
    const artists = markdown
      ? [...row.matchAll(/\[((?:\\.|[^\]\\])+)\]\(https:\/\/music\.yandex\.ru\/artist\/\d+\)/g)]
      : [...row.matchAll(/\/artist\/\d+">([^<]+)<\/a>/g)];
    out.set(track[markdown?2:1],{title:decode(track[markdown?1:2]),artists:artists.map(m=>decode(m[1]))});
  }
  return out;
}
function catalog(files,aliases=[],index=[]) {
  const byId = new Map(), byTitle = new Map(), byArtist = new Map(), sizes = {};
  const bySpelling=new Map(), byCredit=new Map();
  for (const [idx,source] of ['Hazzz895','fcensor-data'].entries()) {
    const manifest = JSON.parse(files[2*idx].replace(/^\uFEFF/,''));
    const rows = parseReadme(files[2*idx+1],idx===1);
    const meta = new Map(), albums = new Map(), seen = new Set();
    for (const s of manifest.sources) {
      for (const [key,t] of Object.entries(s.tracks || {})) meta.set(key,t);
      for (const a of Object.values(s.albums || {})) {
        for (const t of (a.volumes || []).flat()) put(albums,String(t.id ?? t),decode(a.title));
      }
    }
    for (const s of manifest.sources) for (const st of s.tracksStorages || []) {
      const entries = [...(st.trackIds || []), ...Object.entries(st.tracks || {}).map(([id,value])=>({id,storage_ref:value}))];
      for (const entry of entries) {
        const key = String(entry.id ?? entry);
        if (!/^\d+$/.test(key)) throw Error('Unexpected source ID');
        const t = meta.get(key) || {}, row = rows.get(key);
        const titles = uniq([decode(t.title),row?.title]);
        const artists = uniq([...(t.artists || []).map(a=>decode(a.name ?? a)),...(row?.artists || [])]);
        const template = st.urlTemplate.replace(/^https?:\/\//, '');
        if (!template.startsWith('raw.githubusercontent.com/') || !template.includes('%%')) throw Error('Unexpected storage template');
        // A numeric storage mapping is preserved for review; never infer a verified target from it.
        const storage_ref = entry.storage_ref ?? null;
        const url = storage_ref === null ? 'https://' + template.replace('%%',key) : null;
        const duration_ms = milliseconds(entry.durationMs) ?? milliseconds(t.durationMs);
        const record = {source, titles, artists, duration_ms, url, storage_ref, v:entry.v ?? null};
        if (!byId.has(key)) byId.set(key,{source_id:key, possible_internal_id:/^600000001\d{6}$/.test(key), records:[], albums:[]});
        const item = byId.get(key);
        item.records.push(record);
        item.albums = uniq([...item.albums,...(albums.get(key) || [])]);
        for (const title of titles) {
          put(byTitle,norm(title),key);
          put(byTitle,base(title),key);
          for (const form of titleKeys(title)) put(bySpelling,form,key);
        }
        for (const artist of artists) {
          put(byArtist,norm(artist),key);
          for (const form of Names.keys(artist)) put(byCredit,form,key);
        }
        seen.add(key);
      }
    }
    sizes[source] = seen.size;
  }
  // Alternative titles are scoped to a source ID and still require matching credits.
  const alternatives=new Map();
  for (const {source_id,titles} of aliases) {
    if (typeof source_id!=='string' || !byId.has(source_id) || !Array.isArray(titles) ||
        !titles.length || !titles.every(t=>typeof t==='string' && norm(t))) throw Error('Invalid title alias: '+source_id);
    for (const title of titles) put(alternatives,norm(title),source_id);
  }
  const activeUrls=new Map(index.map(item=>[String(item.id),item.url]));
  return {byId,byTitle,byArtist,bySpelling,byCredit,alternatives,activeUrls,sizes};
}

function masked(pattern, other) {
  const parts = decode(pattern).split(/\*+|#{2,}/).map(norm);
  if (parts.length < 2 || parts.join('').length < 3) return false;
  return new RegExp('^'+parts.join('.*')+'$','u').test(norm(other));
}
function similar(a,b,min=5) {
  let x=Names.loose(base(a)), y=Names.loose(base(b));
  if (!x || !y) return false;
  if (x===y) return true;
  if (x.replace(/\D/g,'')!==y.replace(/\D/g,'')) return false;
  if (min===5 && Math.min(base(a).length,base(b).length)>=5 &&
      (base(a).startsWith(base(b)+' ') || base(b).startsWith(base(a)+' '))) return true;
  if (x.length>y.length) [x,y]=[y,x];
  if (x.length<min) return false;
  if (min===5 && y.startsWith(x) && x.length/y.length>=0.6) return true;
  if (y.length-x.length>1) return false;
  let i=0;
  while (i<x.length && x[i]===y[i]) i++;
  return x.slice(i+Number(x.length===y.length))===y.slice(i+1);
}
const collab=s=>norm(decode(s).replace(/\s+[xх&×]\s+/gi,' '));
function assess(track, item, competingDurations, alias, activeUrl) {
  const titles=uniq(item.records.flatMap(r=>r.titles));
  const artists=uniq(item.records.flatMap(r=>r.artists).map(norm));
  const names=track.artists.map(norm).filter(Boolean);
  const exact=!!norm(track.title) && titles.some(t=>norm(t)===norm(track.title));
  const primary=!!names[0] && item.records.some(r=>norm(r.artists[0])===names[0]);
  const common=names.some(n=>artists.includes(n));
  const alternateArtist=exact && track.artists.some(a=>collab(a) &&
    item.records.some(r=>r.artists.some(b=>collab(a)===collab(b))));
  const credits=item.records.map(r=>r.artists[0]).filter(Boolean);
  const sameCredit=!!names[0] && credits.some(a=>Names.equivalent(a,track.artists[0]));
  const initials=exact && names[0]?.length>=2 && credits.some(a=>norm(a).split(' ').map(w=>w[0]).join('')===names[0]);
  const creditTypo=exact && names[0] && credits.some(a=>similar(a,track.artists[0],7));
  if (!common && !alternateArtist && !sameCredit && !initials && !creditTypo) return null;
  const sameBase=base(track.title) && titles.some(t=>base(t)===base(track.title));
  const mask=common && titles.some(t=>masked(track.title,t)||masked(t,track.title));
  const versionMismatch=!!item.markers?.some(v=>!versions(track.title).split("+").includes(v)) || titles.some(t=>versions(t)!==versions(track.title));
  const durations=uniq(item.records.map(r=>r.duration_ms));
  const selected=activeUrl && item.records.find(r=>r.url===activeUrl);
  const otherVersion=!!activeUrl && !selected?.duration_ms && !!durations.length;
  const distance=!otherVersion && milliseconds(track.duration_ms) && durations.length
    ? selected?.duration_ms ? Math.abs(track.duration_ms-selected.duration_ms)
      : Math.min(...durations.map(d=>Math.abs(track.duration_ms-d))) : null;
  const spelling=!exact && !sameBase && titles.find(t=>titleKeys(t).some(k=>titleKeys(track.title).includes(k)));
  const translated=alias && (primary||sameCredit);
  const translit=spelling && Names.crossScript(spelling,track.title);
  const aligned=distance!==null && distance<=1500;
  const variant=!exact && !sameBase && !mask;
  if (variant && !translated && !((primary || sameCredit) && (
    (spelling && (aligned || (distance===null && Names.latin(spelling).length>=3))) ||
    (aligned && (durations.some(d=>competingDurations.has(d)) || titles.some(t=>similar(t,track.title)))) ||
    (primary && distance===null && titles.some(t=>similar(t,track.title,8)))
  ))) return null;
  const durationConflict=durations.length>1;
  const album=!!norm(track.album) && item.albums.some(a=>norm(a)===norm(track.album));
  const flags=[];
  if (versionMismatch) flags.push('version');
  if (durationConflict) flags.push('sources_disagree');
  if (otherVersion) flags.push('other_url_duration');
  if (distance!==null && distance>3000) flags.push('duration');
  if (!primary) flags.push(sameCredit?'artist_spelling':common?'secondary_artist':initials?'artist_initials':'artist_variant');
  if (primary && !item.records.some(r=>r.artists.map(norm).join('|')===names.join('|'))) flags.push('credits');
  if (item.records.some(r=>r.titles.length && !r.titles.some(t=>norm(t)===norm(track.title))) && exact)
    flags.push('title_conflict');
  if (!exact) flags.push(translated?'title_alias':mask?'masked_title':translit?'transliteration':spelling?'spelling':'title_variant');
  if ([...titles,track.title].some(t=>/\*|#{2,}/.test(t))) flags.push('masked');
  if (item.records.some(r=>r.storage_ref!==null)) flags.push('storage_ref');
  const fullCredit=primary && !flags.includes('credits');
  const score=Math.max(0,(exact?30:translated?25:sameBase?22:spelling?20:variant?6:12)+
    (primary?25:sameCredit?18:10)+(fullCredit?5:0)+(album?5:0)+
    (distance===null?0:distance<=500?25:distance<=1500?22:distance<=3000?16:distance<=5000?7:distance>10000?-20:0)+
    (versionMismatch?-30:10)-(durationConflict?20:0));
  return {source_id:item.source_id,score,delta_ms:distance,flags,album_match:album};
}
function find(track, db) {
  const keys=new Set([...(db.byTitle.get(norm(track.title))||[]),...(db.byTitle.get(base(track.title))||[])]);
  for (const form of titleKeys(track.title)) for (const key of db.bySpelling.get(form)||[]) keys.add(key);
  const aliases=db.alternatives.get(norm(track.title))||new Set();
  for (const id of aliases) keys.add(id);
  const competingDurations=new Set();
  for (const key of keys) for (const r of db.byId.get(key).records) {
    if (r.duration_ms && norm(r.artists[0])===norm(track.artists[0])) competingDurations.add(r.duration_ms);
  }
  const nearby=[];
  const sameArtists=new Set(db.byArtist.get(norm(track.artists[0]))||[]);
  for (const form of Names.keys(track.artists[0]))
    for (const id of db.byCredit.get(form)||[]) sameArtists.add(id);
  for (const key of sameArtists) {
    const records=db.byId.get(key).records;
    const close=records.find(r=>milliseconds(track.duration_ms) && r.duration_ms &&
      Math.abs(r.duration_ms-track.duration_ms)<=1500 && Names.equivalent(r.artists[0],track.artists[0]) &&
      r.titles.some(t=>versions(t)===versions(track.title)));
    if (close) nearby.push({source_id:key,delta_ms:Math.abs(close.duration_ms-track.duration_ms)});
    if (close || /\*|#{2,}/.test(track.title) || records.some(r=>r.titles.some(t=>
      /\*|#{2,}/.test(t) || (!r.duration_ms && similar(t,track.title,8))))) keys.add(key);
  }
  const candidates=[...keys].map(k=>assess(track,db.byId.get(k),competingDurations,aliases.has(k),db.activeUrls.get(k))).filter(Boolean)
    .sort((a,b)=>b.score-a.score||a.source_id.localeCompare(b.source_id));
  const best=candidates[0];
  let status='unmatched';
  if (best) {
    if (candidates.length>1 || best.flags.length) status='review';
    else if (best.delta_ms!==null && best.delta_ms<=1500) status='strong_candidate';
    else status='candidate';
  }
  // With no title evidence, suggest an audition only. Never count these as matches.
  const hints=best?[]:nearby.sort((a,b)=>a.delta_ms-b.delta_ms).slice(0,3);
  return {status,candidates,hints};
}

function run(scan, db, manual, prepared) {
  if (scan.format!=='anticensor-scanner-v1' || !Array.isArray(scan.rows) || !scan.rows.length)
    throw Error('Invalid scan');
  const known=new Map(), used=new Map();
  for (const m of manual) {
    if (known.has(m.spotify_id)) throw Error('Duplicate manual Spotify ID');
    known.set(m.spotify_id,m);
    if (m.status!=='Не совпадает') put(used,String(m.yandex_id),m.spotify_id);
  }
  const holdout={tested:0, first:0, other:0, absent:0, strong:0, strong_wrong:0};
  const rows=scan.rows.map((t,i)=>{
    if (t.position!==i+1) throw Error('Unexpected position at row '+(i+1));
    const auto=prepared ? prepared[i] : find(t,db);
    const m=known.get(t.spotify_id);
    const manual_id=m ? String(m.yandex_id) : null;
    let status=auto.status;
    if (m) {
      if (m.status==='Не совпадает') status='blocked';
      else {
        status=db.byId.has(manual_id)?'manual':'missing_manual';
        holdout.tested++;
        const rank=auto.candidates.findIndex(c=>c.source_id===manual_id);
        holdout[rank===0?'first':rank>0?'other':'absent']++;
        if (auto.status==='strong_candidate') {
          holdout.strong++;
          if (rank!==0) holdout.strong_wrong++;
        }
      }
    }
    return {...t,status,manual_id,manual_status:m?.status??null,automatic_status:auto.status,
      candidates:auto.candidates,...(auto.hints.length?{duration_hints:auto.hints}:{})};
  });
  // Multiple Spotify releases may legitimately refer to the same recording.
  for (const t of rows) if (!t.manual_id && t.candidates.length)
    put(used,t.candidates[0].source_id,t.spotify_id);
  for (const t of rows) if (!t.manual_id && t.candidates.length) {
    const best=t.candidates[0];
    if (used.get(best.source_id)?.size>1) best.flags.push('shared_source');
    if (!t.spotify_id) best.flags.push('missing_spotify_id');
    if (t.original_spotify_id && t.original_spotify_id!==t.spotify_id) best.flags.push('relinked');
    if (best.flags.length) t.status='review';
  }
  const count=items=>items.reduce((counts,t)=>{
    counts[t.status]=(counts[t.status]||0)+1;
    return counts;
  },{});
  const unavailable=rows.filter(t=>t.playable===false);
  const ids=rows.map(t=>t.spotify_id).filter(Boolean);
  const summary={scanned_at:scan.scanned_at,total:scan.total,expected:scan.expected,warning:scan.warning,
    rows:rows.length,with_spotify_id:ids.length,unique_spotify_ids:new Set(ids).size,
    playable:rows.filter(t=>t.playable===true).length,unavailable:unavailable.length,
    unknown_playability:rows.filter(t=>t.playable==null).length,
    sources:db.sizes,union:db.byId.size,statuses:count(rows),unavailable_statuses:count(unavailable),
    ids_with_duration:[...db.byId.values()].filter(x=>x.records.some(r=>r.duration_ms)).length,
    unmatched_with_hints:rows.filter(t=>t.status==='unmatched' && t.duration_hints?.length).length,
    strong_possible_internal_ids:rows.filter(t=>t.status==='strong_candidate' &&
      db.byId.get(t.candidates[0].source_id).possible_internal_id).length,holdout};
  return {rows,unavailable,summary};
}

function fromIndex(rows) {
  const db={byId:new Map(),byTitle:new Map(),byArtist:new Map(),byCredit:new Map(),
    bySpelling:new Map(),alternatives:new Map(),activeUrls:new Map(),sizes:{active:rows.length}};
  for(const row of rows) {
    const id=String(row.id), url=row.u||row.url;
    if(!/^\d+$/.test(id)||!row.t||!Array.isArray(row.a)||db.byId.has(id)) throw Error('Invalid catalog ID '+id);
    const record={titles:[row.t],artists:row.a,url,duration_ms:milliseconds(row.duration_ms),storage_ref:null,source:'active'};
    db.byId.set(id,{source_id:id,records:[record],possible_internal_id:/^600000001\d{6}$/.test(id),albums:row.albums||[],markers:row.v||[]});
    db.activeUrls.set(id,url);
    put(db.byTitle,norm(row.t),id); put(db.byTitle,base(row.t),id);
    for(const form of titleKeys(row.t))put(db.bySpelling,form,id);
    for(const artist of row.a) {
      put(db.byArtist,norm(artist),id);
      for(const form of Names.keys(artist))put(db.byCredit,form,id);
    }
  }
  return db;
}
async function batch(scan,db,manual,progress,signal) {
  const prepared=[];
  for(const row of scan.rows) {
    if(signal?.aborted) throw Error('Сканирование остановлено');
    prepared.push(find(row,db));
    if(prepared.length%50===0) {
      progress?.(prepared.length,scan.rows.length);
      await new Promise(done=>setTimeout(done,0));
    }
  }
  if(signal?.aborted) throw Error('Сканирование остановлено');
  return run(scan,db,manual,prepared);
}
async function enrich(index,signal) {
  const roots=['Hazzz895/FckCensorData','fcensor-data/FkCensorData'];
  const files=await Promise.all(roots.flatMap(repo=>['list_v2.json','README.md'].map(async file=>{
    const url='https://raw.githubusercontent.com/'+repo+'/refs/heads/main/'+file;
    const response=await fetch(url,{signal,credentials:'omit',referrerPolicy:'no-referrer',redirect:'error'});
    if(!response.ok)throw Error('HTTP '+response.status);
    return response.text();
  })));
  const db=catalog(files,[],index.map(t=>({id:t.id,url:t.u||t.url})));
  for(const row of index) {
    const source=db.byId.get(String(row.id));
    if(!source?.records.some(r=>r.url===(row.u||row.url)))throw Error('Catalog changed');
  }
  return db;
}
return {run,find,catalog,parseReadme,fromIndex,batch,norm,versions,enrich};
})(typeof ScannerNames!=='undefined'?ScannerNames:require('./review/names.js'));
if (typeof module!=='undefined') module.exports=ACMatcher;
