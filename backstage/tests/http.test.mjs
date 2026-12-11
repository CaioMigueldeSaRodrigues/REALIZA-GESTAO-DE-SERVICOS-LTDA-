import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
test('API Back Stage permanece funcional sem cloud e exige autenticação local',async()=>{
 const tmp=await mkdtemp(join(tmpdir(),'realiza-local-http-'));
 const port=44000+Math.floor(Math.random()*14000);
 const token=randomBytes(32).toString('hex');
 const key=randomBytes(32).toString('base64');
 const proc=spawn(process.execPath,['backstage/server.mjs'],{
  cwd:new URL('../../',import.meta.url).pathname,
  env:{...process.env,BACKSTAGE_PORT:String(port),BACKSTAGE_BIND:'127.0.0.1',
   BACKSTAGE_DATA_DIR:join(tmp,'database'),BACKSTAGE_BACKUP_DIR:join(tmp,'backup'),
   BACKSTAGE_BACKUP_KEY:key,BACKSTAGE_OPERATOR_TOKEN:token,
   BACKSTAGE_CLOUD_SYNC_URL:'',BACKSTAGE_ALLOWED_DEVICE_IDS:''},
  stdio:['ignore','pipe','pipe']
 });
 let logs='';
 proc.stderr.on('data',b=>{logs+=b.toString()});
 const url='http://127.0.0.1:'+port;
 try{
  let ready=false;
  for(let i=0;i<60;i++){
   if(proc.exitCode!==null)break;
   try{const r=await fetch(url+'/api/health');if(r.ok){ready=true;break}}catch{}
   await sleep(80);
  }
  assert.ok(ready,'Servidor local não iniciou: '+logs.slice(0,900));
  const guest=await fetch(url+'/api/events');
  assert.equal(guest.status,401);
  const headers={Authorization:'Bearer '+token,'Content-Type':'application/json'};
  const sent=await fetch(url+'/api/events',{method:'POST',headers,body:JSON.stringify({event_code:'delay'})});
  assert.equal(sent.status,201);
  const list=await(await fetch(url+'/api/events',{headers})).json();
  assert.equal(list.items.length,1);
  assert.equal(list.items[0].event_code,'delay');
  assert.equal(list.items[0].synced_at,null);
  const sync=await fetch(url+'/api/sync',{method:'POST',headers});
  assert.equal(sync.ok,false);
  const still=await(await fetch(url+'/api/status',{headers})).json();
  assert.equal(still.pending,1);
  const backup=await fetch(url+'/api/backup',{method:'POST',headers});
  assert.equal(backup.ok,true);
 }finally{
  proc.kill('SIGTERM');
  await sleep(150);
  if(proc.exitCode===null)proc.kill('SIGKILL');
  await rm(tmp,{force:true,recursive:true});
 }
},{timeout:15000});
