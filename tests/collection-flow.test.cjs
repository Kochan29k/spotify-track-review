// In-memory UI fixture: no browser profile, network, credentials or file changes.
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
function memoryStore(){
  const entries=new Map();
  const request=result=>{const obj={result};queueMicrotask(()=>obj.onsuccess());return obj;};
  const store={get:key=>request(entries.get(key)),put:(v,k)=>entries.set(k,structuredClone(v))};
  return {open:()=>request({transaction(){
    const tx={objectStore:()=>store,abort:()=>tx.onabort()};
    setImmediate(()=>tx.oncomplete?.());return tx;
  }})};
}
class Element{
  constructor(){this.children=[];this.value='';}
  append(...items){this.children.push(...items);}
  replaceChildren(){this.children=[];}
}
async function setup(indexedDB){
  const table={},el=name=>table[name]??=new Element();
  const document={getElementById:id=>el(id.slice(5)),createElement:()=>new Element()};
  const c=vm.createContext({console,URL,document,indexedDB,setTimeout:fn=>setImmediate(fn),clearTimeout:clearImmediate,confirm:()=>true});
  for(const file of ['scanner-bridge','scanner-names','scanner-engine','collection','collection-ui'])
    vm.runInContext(fs.readFileSync(path.join(__dirname,'..',file+'.js'),'utf8'),c);
  const calls=[], state={};
  c.mountCollection({tracks:()=>[],decisions:()=>[],history:()=>[],ready:()=>true,open:r=>state.rows=r,request:async q=>{
    calls.push(q);
    if(q==='Second Artist' && !state.retry)throw Error('HTTP 429');
    return [{id:q[0].repeat(22),name:q.split(' ')[0],artists:[{name:'Artist'}],duration_ms:100000}];
  }});
  await new Promise(resolve=>setImmediate(resolve));
  el('limit').value='5';
  return {calls,state,el};
}
test('new collection resumes after a quota error with the first unfinished source',async()=>{
  const storage=memoryStore();
  const {el,calls}=await setup(storage);
  const tracks=['First','Second'].map((t,i)=>({id:String(i),url:'https://raw.githubusercontent.com/Hazzz895/FckCensorData/refs/heads/main/tracks/'+i,t,a:['Artist'],duration_ms:100000}));
  const input=el('files');
  input.files=[{name:'merged.json',text:async()=>JSON.stringify(tracks)},{name:'spotify-matches.json',text:async()=>'[]'}];
  await input.onchange({target:input});
  await el('start').onclick();
  assert.match(el('message').textContent,/429/);
  assert.deepEqual(calls,['First Artist','Second Artist']);
  const next=await setup(storage);
  next.state.retry=true;
  await next.el('start').onclick();
  assert.deepEqual(next.calls,['Second Artist']);
  await next.el('open').onclick();
  assert.equal(next.state.rows.length,2);
  assert.ok(next.state.rows.every(row=>row.candidates.length===1));
  await next.el('start').onclick();
  assert.equal(next.calls.length,1);
});
