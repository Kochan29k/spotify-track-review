const test=require('node:test'),assert=require('node:assert/strict');
const vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
test('queue restores selection, keeps multiple editions, pages and manual imports',()=>{
  const nodes=new Map(),sent=[];
  const make=()=>({style:{},dataset:{},classList:{toggle(){},remove(){}},append(){},replaceChildren(){},setAttribute(){}});
  const querySelector=k=>{if(!nodes.has(k))nodes.set(k,make());return nodes.get(k);};
  const ctx=vm.createContext({crypto,URL,console,sent,localStorage:{setItem(){}},document:{querySelector,querySelectorAll:()=>[],createElement:make}});
  const app=fs.readFileSync(path.join(__dirname,'..','app.js'),'utf8').split('    loadSaved();')[0];
  vm.runInContext(app+`renderReview=showToast=()=>{};collection={invalidate(){},progress:d=>sent.push(d)};
    Object.assign(globalThis,{showAutomatic,state,setCandidateDecision,buildContractDecisions,pickSection,manualMode});})();`,ctx);
  const rows=Array.from({length:83},(_,i)=>({queue_id:'auto-'+i,source_id:String(i+1),source_title:'Example',source_artists:['Artist'],
    replacement_url:'https://example.org/'+i,categories:[i?'ready':'missing'],candidates:i?['A','B'].map(x=>({spotify_id:x.repeat(22),rank:0,title:'Example',artists:['Artist']})):[]}));
  const feed={rows,counts:{ready:82,missing:1},cursor:'auto-82'};
  assert.ok(ctx.showAutomatic(feed));
  assert.equal(ctx.state.selectedId,'auto-82');
  assert.equal(querySelector('#page-count').textContent,'2 / 2');
  ctx.setCandidateDecision('confirmed');
  assert.equal(sent[0].id,'A'.repeat(22));
  assert.equal(ctx.buildContractDecisions().lines.length,1);
  ctx.pickSection('missing');
  assert.equal(ctx.state.selectedId,'auto-0');
  ctx.showAutomatic(feed);
  assert.equal(ctx.state.selectedId,'auto-0');
  rows[1].categories=['ready','approximate'];feed.counts.approximate=1;
  rows[1].candidates[0].match_signals=['offline','approximate','artist_duration'];
  ctx.showAutomatic(feed);
  ctx.pickSection('approximate');
  assert.equal(ctx.state.selectedId,'auto-1');
  assert.equal(ctx.state.tracks[1].candidates[0].matchSignals[2],'artist_duration');
  rows[2].candidates[0].match_signals=['desktop'];
  ctx.showAutomatic(feed);
  ctx.pickSection('desktop');
  assert.equal(ctx.state.selectedId,'auto-2');
  ctx.manualMode();
  assert.equal(ctx.showAutomatic(feed),false);
});

test('candidate badges use a separate row and do not repeat in metadata',()=>{
  const ctx=vm.createContext({URL,crypto,console});
  const app=fs.readFileSync(path.join(__dirname,'..','app.js'),'utf8').split('    loadSaved();')[0];
  vm.runInContext(app+'globalThis.card=candidateRowMarkup;})();',ctx);
  const id='A'.repeat(22);
  const html=matchSignals=>ctx.card({},{spotify_id:id,title:'Long title',artist:'Artist',matchSignals},{},id);
  const marked=html(['approximate','desktop','offline','duration']);
  assert.match(marked,/candidate-meta.*candidate-actions.*candidate-tags/);
  assert.equal((marked.match(/class="candidate-status/g)||[]).length,4);
  assert.doesNotMatch(marked,/approximate|offline/);
  assert.doesNotMatch(html([]),/candidate-tags/);
});
