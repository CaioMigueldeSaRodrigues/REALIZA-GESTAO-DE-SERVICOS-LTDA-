import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomBytes,randomUUID} from 'node:crypto';
import {createLocalStore,encryptedBackup} from '../backstage/store.mjs';
import {validateEvent,sign,verifySigned,cloudPayload} from '../backstage/core.mjs';

const now=Date.now();
test('Assinatura HMAC protege o gateway local contra adulteração e replay antigo',()=>{
 const key=randomBytes(40).toString('hex');
 const payload=JSON.stringify({device_id:'lora-0011',sequence:12,event_code:'delay'});
 const timestamp=now;
 const headers={'x-contingency-timestamp':String(timestamp),'x-contingency-signature':sign(payload,timestamp,key)};
 assert.equal(verifySigned(payload,headers,key,{now}),true);
 assert.equal(verifySigned(payload+' ',headers,key,{now}),false);
 assert.equal(verifySigned(payload,headers,key,{now:now+600000}),false);
 assert.equal(verifySigned(payload,headers,key.slice(0,10),{now}),false);
});
test('Eventos transportam somente código operacional e metadados mínimos',()=>{
 const e=validateEvent({event_code:'delay',name:'Dado pessoal não autorizado',
  phone:'5599999999999',notes:'não deve trafegar'},'web',{now});
 assert.equal(e.device_id,'painel-web');
 assert.equal(e.origin,'web');
 assert.equal(e.event_code,'delay');
 assert.equal('phone' in e,false);
 assert.equal('notes' in e,false);
 assert.equal('name' in e,false);
 assert.ok(e.event_id);
 assert.throws(()=>validateEvent({event_code:'payment_approved'},'web',{now}),/não autorizado/);
 assert.throws(()=>validateEvent({event_code:'check_in',device_id:'lora-1',sequence:-1,gateway_id:'gate1'},'lorawan',{now}),/Sequência/);
});
test('Back Stage opera totalmente offline, faz dedupe e reinicia preservando a fila',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'realiza-backstage-'));
 let store;
 try{
  store=await createLocalStore(join(dir,'data'),['lora-0011223344556677']);
  const web=store.record({event_code:'request_contact'},'web');
  const radio={event_code:'arrived',device_id:'lora-0011223344556677',
   sequence:51,gateway_id:'gateway-local'};
  const first=store.record(radio,'lorawan');
  const duplicate=store.record(radio,'lorawan');
  assert.equal(duplicate.duplicate,true);
  assert.equal(first.event_id,duplicate.event_id);
  assert.equal(store.status().pending,2);
  assert.throws(()=>store.record({...radio,device_id:'lora-desconhecido',sequence:52},'lorawan'),/Dispositivo bloqueado/);
  const outbound=cloudPayload(store.pending());
  assert.equal(outbound.events.length,2);
  assert.ok(outbound.events.some(x=>x.event_id===web.event_id));
  store.reconcile([web.event_id],[{id:randomUUID(),city:'Pouso Alegre',quantity_m3:20,
   status:'programada',scheduled_at:null}],{snapshotComplete:true});
  assert.equal(store.status().pending,1);
  assert.equal(store.jobs().length,1);
  const key=randomBytes(32).toString('base64');
  const file=await encryptedBackup(store,join(dir,'backups'),key);
  const encrypted=await readFile(file);
  assert.equal(encrypted.subarray(0,4).toString(),'BS01');
  assert.equal(encrypted.includes(Buffer.from('Pouso Alegre')),false);
  store.close();store=undefined;
  const reboot=await createLocalStore(join(dir,'data'),['lora-0011223344556677']);
  try{
   assert.equal(reboot.status().pending,1);
   assert.equal(reboot.jobs().length,1);
   assert.equal(reboot.events().length,2);
  }finally{reboot.close()}
 }finally{if(store)store.close();await rm(dir,{recursive:true,force:true})}
});
