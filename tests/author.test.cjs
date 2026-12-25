const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
test('owner button previews the active approvals, submits once and refreshes rules',async()=>{
  const table={},el=id=>table[id]??={};
  const id='A'.repeat(22),url='https://raw.githubusercontent.com/Hazzz895/FckCensorData/refs/heads/main/tracks/1';
  const row={id:'1',t:'Example',a:['Artist'],url};
  const candidate={spotify_id:id,title:row.t,artists:row.a};
  const line={schema:'spotify-track-review-decisions',schema_version:1,record_type:'decision',decision_id:'d',
    status:'confirmed',scope:'candidate',source_id:'1',replacement_url:url,spotify_ids:[id],reviewed_at:new Date().toISOString()};
  let rules=[],writes=0;
  const c=vm.createContext({document:{getElementById:el},location:{origin:'http://127.0.0.1:47833'},
    setTimeout:()=>0,clearTimeout(){},fetch:async(route,opts)=>{
      const body=JSON.parse(opts.body);
      if(route==='/review'){
        assert.equal(body.expected,1);
        assert.equal(body.revision,'v1');
        assert.deepEqual(body.decisions,[line]);
        assert.equal(body.rows[0].candidates[0].spotify_id,id);
        rules=[{spotify_id:id,yandex_id:'1',status:'verified_review'}];writes++;
      }
      return {ok:true,json:async()=>({index:[row],rules,revision:'v1',added:1,installed:true,token:'fixture',expires:Date.now()+10000})};
    }});
  for(const file of ['scanner-bridge','collection','author'])
    vm.runInContext(fs.readFileSync(path.join(__dirname,'..',file+'.js'),'utf8'),c);
  c.mountAuthor({decisions:()=>[line],validate(){}},()=>[{source_id:'1',replacement_url:url,candidates:[candidate]}],async()=>{});
  el('author-pin').value='0123';
  el('author-login').onsubmit({preventDefault(){}});
  await new Promise(r=>setImmediate(r));
  assert.equal(el('author-add').disabled,false);
  await Promise.all([el('author-add').onclick(),el('author-add').onclick()]);
  assert.equal(writes,1);
  assert.equal(el('author-add').disabled,true);
  assert.match(el('author-status').textContent,/установлено/);
});
