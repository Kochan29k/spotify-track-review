const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const path=require('node:path');
function review(){
  const read=file=>fs.readFileSync(path.join(__dirname,'..',file),'utf8');
  const c=vm.createContext({URL,console,crypto});
  vm.runInContext(read('scanner-bridge.js'),c);
  const app=read('app.js').split('    loadSaved();')[0];
  vm.runInContext(app+'Object.assign(globalThis,{validateContractFile,normalizeContractTrack,state});})();',c);
  return c;
}
const url='https://raw.githubusercontent.com/Hazzz895/FckCensorData/refs/heads/main/tracks/123';
const item={source_id:'123',records:[{url,titles:['Example'],artists:['Artist'],duration_ms:90000}]};
const id='A'.repeat(22);
const row={spotify_id:id,uri:'spotify:track:'+id,title:'Example',artists:['Artist'],candidates:[{source_id:'123',score:91}]};
test('Scanner imports queue v1 with stable keys and no automatic decisions',()=>{
  const c=review(), bridge=c.ScannerBridge;
  const {records}=bridge.convert([row],[item]);
  assert.equal(records.length,1);
  assert.equal(c.validateContractFile('spotify-track-review-queue',records).length,0);
  const track=c.normalizeContractTrack(records[0].value);
  assert.equal(track.audioUrl,url);
  assert.equal(track.candidates[0].spotify_id,id);
  assert.equal(track.id,bridge.convert([row],[item]).records[0].value.queue_id);
  assert.equal(Object.keys(c.state.decisions).length,0);
  assert.throws(()=>bridge.convert([row,row],[item]));
  assert.throws(()=>bridge.convert([row],[]));
  assert.throws(()=>bridge.convert([row],[{...item,records:[{url:'https://example.org/123'}]}]));
});
test('legacy backup exposes only active confirmations to the review queue',()=>{
  const c=review(), first={source_id:'123',replacement_url:url,spotify_id:id};
  const copy={format:'anticensor-local-decisions',version:1,state:{matches:[first,{...first,spotify_id:'B'.repeat(22),recheck_required:true}],decisions:[]}};
  const rows=c.ScannerBridge.fromBackup(copy).records;
  assert.equal(c.validateContractFile('spotify-track-review-queue',rows).length,0);
  assert.equal(rows[0].value.candidates.length,1);
  assert.equal(rows[0].value.candidates[0].match_signals[0],'local_confirmed');
  copy.state.decisions.push({...first,status:'rejected'});
  assert.throws(()=>c.ScannerBridge.fromBackup(copy));
});
