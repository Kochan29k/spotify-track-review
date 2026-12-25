const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const c=vm.createContext({URL,crypto,console});
for(const script of ['scanner-names','scanner-engine','scanner-bridge','collection'])
  vm.runInContext(fs.readFileSync(path.join(__dirname,'..',script+'.js'),'utf8'),c);
const engine=vm.runInContext('ACMatcher',c);
const model=c.ReviewCollection;
const tracks=['1','2','3','4'].map((id,i)=>({id,url:'https://raw.githubusercontent.com/Hazzz895/FckCensorData/refs/heads/main/tracks/'+id,t:['Test','Дождь','Third','Last'][i],a:['Artist'],duration_ms:100500}));
const index=engine.fromIndex(tracks);
const id='A'.repeat(22),id2='B'.repeat(22);
const db=model.catalog(tracks,[{spotify_id:id2,yandex_id:'2',status:'verified_review'}]);
const first={source_id:'1',replacement_url:tracks[0].url,candidates:[{title:'Test',artists:['Artist'],duration_ms:100501,spotify_id:id}]};
const decision={schema:'spotify-track-review-decisions',schema_version:1,record_type:'decision',decision_id:'d',source_id:'1',scope:'candidate',status:'confirmed',spotify_ids:[id],replacement_url:first.replacement_url};
test('merge remembers sources, scores same pair once, surfaces multiple owners and changed audio',()=>{
  const r=model.merge([],[first],db,'scanner',index);
  const m=model.merge(r.rows,[first],db,'checker',index);
  assert.equal(m.counts.duplicates,1);assert.equal(m.rows[0].candidates.length,1);
  const item=m.rows[0].candidates[0];
  assert.equal(item.automated_score,95);
  assert.deepEqual(Array.from(item.match_signals),['scanner','checker']);
  const other={...first,source_id:'3',replacement_url:tracks[2].url};
  const disputed=model.merge(m.rows,[other],db,'api',index);
  assert.equal(disputed.counts.conflicts,2);
  assert.equal(model.preview(db,[decision],disputed.rows).blocked.length,1);
  assert.equal(model.merge([],[{...first,replacement_url:'https://example.org'}],db,'api').counts.skipped,1);
  assert.equal(m.rows[0].candidates[0].match_signals.includes('id_conflict'),false);
});
test('search skips known, already scanned and reviewed sources. No applied status on API results',async()=>{
  const pending=model.gaps(db,[first],[{source_id:'3',replacement_url:tracks[2].url,status:'no_spotify_match'}]);
  assert.equal(pending.length,1);assert.equal(pending[0].id,'4');
  assert.equal(model.gaps(db,[first],[],tracks.slice(2).map(model.version)).length,0);
  let requests=0;
  const request=async query=>{requests++;assert.equal(query,'Test Artist');return [{id,name:'Test',artists:[{name:'Artist'}],duration_ms:100501}]};
  const r=await model.search(tracks[0],index,db,[],request);
  assert.equal(requests,1);assert.equal(r.candidates.length,1);assert.equal(r.candidates[0].status,undefined);
  assert.equal((await model.search(tracks[0],index,db,[{...decision,status:'rejected'}],request)).candidates.length,0);
  await assert.rejects(model.search(tracks[0],index,db,[],async()=>{throw Error('429')}),/429/);
});
test('preview rejects stale, conflicting, repeated and unsupported decisions without writing rules',()=>{
  const p=lines=>model.preview(db,lines,[first]);
  assert.equal(p([decision,decision]).proposed.length,1);
  assert.equal(p([{...decision,replacement_url:'another'}]).blocked.length,1);
  assert.equal(p([decision,{...decision,decision_id:'d2',status:'rejected'}]).blocked.length,1);
  assert.equal(p([{...decision,spotify_ids:[id2]}]).blocked.length,1);
  assert.throws(()=>p([decision,{...decision,status:'rejected'}]));
  assert.equal(p([{...decision,status:'ambiguous'}]).proposed.length,0);
  assert.equal(db.known.size,1);
});
