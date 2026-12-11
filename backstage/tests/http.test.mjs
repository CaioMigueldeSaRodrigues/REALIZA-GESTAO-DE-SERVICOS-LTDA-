import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {sign} from '../core.mjs';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
test('API Back Stage permanece funcional sem cloud e exige autenticação local',async()=>{
 const tmp=await mkdtemp(join(tmpdir(),'realiza-local-http-'));
 const port=44000+Math.floor(Math.random()*14000);
 const token=randomBytes(32).toString('hex');
 const key=randomBytes(32).toString('base64');
 const gatewayKey=randomBytes(32).toString('hex');
 const radioId='lora-0011223344556677';
 const proc=spawn(process.execPath,['backstage/server.mjs'],{
  cwd:new URL('../../',import.meta.url).pathname,
  env:{...process.env,BACKSTAGE_PORT:String(port),BACKSTAGE_BIND:'127.0.0.1',
   BACKSTAGE_DATA_DIR:join(tmp,'database'),BACKSTAGE_BACKUP_DIR:join(tmp,'backup'),
   BACKSTAGE_BACKUP_KEY:key,BACKSTAGE_OPERATOR_TOKEN:token,
   BACKSTAGE_CLOUD_SYNC_URL:'',BACKSTAGE_ALLOWED_DEVICE_IDS:radioId,
   BACKSTAGE_GATEWAY_KEY:gatewayKey},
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
  // Endpoint isolation, including operator-only actions.
  for(const [route,method] of [['/api/status','GET'],['/api/jobs','GET'],
    ['/api/backup','POST'],['/api/sync','POST'],['/api/events','POST']]){
   const unauth=await fetch(url+route,{method,headers:{'Content-Type':'application/json'},
    ...(method==='POST'?{body:'{}'}:{})});
   assert.equal(unauth.status,401,'Unauthorized route: '+route);
  }
  const tampered=await fetch(url+'/api/gateway/events',{
   method:'POST',headers:{
    'Content-Type':'application/json','x-contingency-timestamp':String(Date.now()),
    'x-contingency-signature':'f'.repeat(64)
   },
   body:JSON.stringify({device_id:radioId,sequence:77,event_code:'delay',gateway_id:'gateway-local'})
  });
  assert.equal(tampered.status,401);
  const radio=JSON.stringify({device_id:radioId,origin:'lorawan',sequence:77,
   event_code:'arrived',gateway_id:'gateway-local'});
  const stamp=Date.now();
  const signedHeaders={'Content-Type':'application/json',
   'x-contingency-timestamp':String(stamp),
   'x-contingency-signature':sign(radio,stamp,gatewayKey)};
  const radioAck=await fetch(url+'/api/gateway/events',{
   method:'POST',headers:signedHeaders,body:radio
  });
  assert.equal(radioAck.status,202);
  const radioReplay=await fetch(url+'/api/gateway/events',{
   method:'POST',headers:signedHeaders,body:radio
  });
  assert.equal(radioReplay.status,202);
  assert.equal((await radioReplay.json()).duplicate,true);
  const invalidRadio=JSON.stringify({device_id:radioId,sequence:78,
   event_code:'mark_paid',gateway_id:'gateway-local'});
  const invalidSigned=await fetch(url+'/api/gateway/events',{
   method:'POST',headers:{...signedHeaders,
    'x-contingency-signature':sign(invalidRadio,stamp,gatewayKey)
   },body:invalidRadio
  });
  assert.equal(invalidSigned.status,400);
  assert.equal(guest.status,401);
  const headers={Authorization:'Bearer '+token,'Content-Type':'application/json'};
  const sent=await fetch(url+'/api/events',{method:'POST',headers,body:JSON.stringify({event_code:'delay'})});
  assert.equal(sent.status,201);
  const list=await(await fetch(url+'/api/events',{headers})).json();
  assert.equal(list.items.length,2);
  assert.ok(list.items.some(x=>x.event_code==='delay'));
  assert.ok(list.items.some(x=>x.event_code==='arrived'));
  assert.ok(list.items.every(x=>x.synced_at===null));
  const sync=await fetch(url+'/api/sync',{method:'POST',headers});
  assert.equal(sync.ok,false);
  const still=await(await fetch(url+'/api/status',{headers})).json();
  assert.equal(still.pending,2);
  const backup=await fetch(url+'/api/backup',{method:'POST',headers});
  assert.equal(backup.ok,true);
 }finally{
  proc.kill('SIGTERM');
  await sleep(150);
  if(proc.exitCode===null)proc.kill('SIGKILL');
  await rm(tmp,{force:true,recursive:true});
 }
},{timeout:15000});
