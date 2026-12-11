import {DatabaseSync,backup} from 'node:sqlite';
import {mkdir,readFile,writeFile,rename,unlink,readdir,stat} from 'node:fs/promises';
import {createCipheriv,randomBytes} from 'node:crypto';
import {join} from 'node:path';
import {validateEvent} from './core.mjs';

const SQL=String.raw\`
PRAGMA journal_mode=WAL;
PRAGMA foreign_keys=ON;
PRAGMA synchronous=FULL;
PRAGMA busy_timeout=5000;
CREATE TABLE IF NOT EXISTS devices(
 device_id TEXT PRIMARY KEY, channel TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS events(
 event_id TEXT PRIMARY KEY, device_id TEXT NOT NULL, origin TEXT NOT NULL,
 event_code TEXT NOT NULL, sequence INTEGER, gateway_id TEXT,
 captured_at TEXT NOT NULL, received_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 synced_at TEXT, FOREIGN KEY(device_id) REFERENCES devices(device_id),
 UNIQUE(device_id,sequence)
);
CREATE INDEX IF NOT EXISTS events_pending ON events(synced_at,received_at);
CREATE TABLE IF NOT EXISTS jobs(
 id TEXT PRIMARY KEY,city TEXT NOT NULL,quantity_m3 REAL NOT NULL,
 status TEXT NOT NULL,scheduled_at TEXT,updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS state(key TEXT PRIMARY KEY,value TEXT);
\`;
export async function createLocalStore(dataDir,devices=[]){
 await mkdir(dataDir,{recursive:true,mode:0o700});
 const path=join(dataDir,'backstage.sqlite');
 const database=new DatabaseSync(path);
 database.exec(SQL);
 database.prepare("INSERT OR IGNORE INTO devices(device_id,channel,active) VALUES('painel-web','web',1)").run();
 for(const id of devices){
  if(!/^[a-z0-9][a-z0-9_-]{2,47}$/.test(id))throw Error('ID de rádio inválido na allowlist.');
  database.prepare("INSERT INTO devices(device_id,channel,active) VALUES(?,'lorawan',1) ON CONFLICT(device_id) DO UPDATE SET active=1,channel='lorawan'").run(id);
 }
 const add=database.prepare("INSERT OR IGNORE INTO events(event_id,device_id,origin,event_code,sequence,gateway_id,captured_at) VALUES(?,?,?,?,?,?,?)");
 const deviceOk=database.prepare('SELECT active,channel FROM devices WHERE device_id=?');
 const existing=database.prepare('SELECT event_id FROM events WHERE device_id=? AND sequence=?');
 function record(payload,origin){
  const value=validateEvent(payload,origin);
  const d=deviceOk.get(value.device_id);
  if(!d?.active||d.channel!==origin)throw Error('Dispositivo bloqueado na allowlist.');
  if(origin==='lorawan'){
   const earlier=existing.get(value.device_id,value.sequence);
   if(earlier)return {event_id:earlier.event_id,duplicate:true};
  }
  const res=add.run(value.event_id,value.device_id,value.origin,value.event_code,
   value.sequence,value.gateway_id,value.captured_at);
  return {event_id:value.event_id,duplicate:res.changes===0};
 }
 const list=database.prepare("SELECT event_id,device_id,origin,event_code,sequence,gateway_id,captured_at,received_at,synced_at FROM events ORDER BY received_at DESC LIMIT 100");
 const outbox=database.prepare("SELECT event_id,device_id,origin,event_code,sequence,gateway_id,captured_at FROM events WHERE synced_at IS NULL ORDER BY received_at,event_id LIMIT 40");
 const mark=database.prepare("UPDATE events SET synced_at=CURRENT_TIMESTAMP WHERE event_id=? AND synced_at IS NULL");
 const getState=database.prepare("SELECT value FROM state WHERE key=?");
 const putState=database.prepare("INSERT INTO state(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value");
 const upsertJob=database.prepare("INSERT INTO jobs(id,city,quantity_m3,status,scheduled_at,updated_at) VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET city=excluded.city,quantity_m3=excluded.quantity_m3,status=excluded.status,scheduled_at=excluded.scheduled_at,updated_at=excluded.updated_at");
 function reconcile(acked,jobs,{snapshotComplete=false}={}){
  database.exec('BEGIN IMMEDIATE');
  try{
   for(const id of acked)if(typeof id==='string')mark.run(id);
   if(snapshotComplete){
    database.exec('DELETE FROM jobs');
    for(const job of jobs)upsertJob.run(job.id,job.city,job.quantity_m3,job.status,job.scheduled_at||null,new Date().toISOString());
   }
   putState.run('last_sync',new Date().toISOString());
   database.exec('COMMIT');
  }catch(e){database.exec('ROLLBACK');throw e}
 }
 return {
  database,path,record,events:()=>list.all(),pending:()=>outbox.all(),
  jobs:()=>database.prepare('SELECT * FROM jobs ORDER BY scheduled_at LIMIT 100').all(),
  status:()=>({
   pending:Number(database.prepare('SELECT count(*) AS n FROM events WHERE synced_at IS NULL').get().n),
   total:Number(database.prepare('SELECT count(*) AS n FROM events').get().n),
   last_sync:getState.get('last_sync')?.value||null,
   snapshot:Number(database.prepare('SELECT count(*) AS n FROM jobs').get().n)
  }),
  reconcile,close:()=>database.close()
 };
}
export async function encryptedBackup(store,dir,keyBase64){
 const key=Buffer.from(keyBase64||'','base64');
 if(key.length!==32)throw Error('BACKSTAGE_BACKUP_KEY deve conter exatamente 32 bytes em base64.');
 await mkdir(dir,{recursive:true,mode:0o700});
 const name='backstage-'+new Date().toISOString().replace(/[:.]/g,'-');
 const temporary=join(dir,name+'.tmp.sqlite');
 const destination=join(dir,name+'.sqlite.aes');
 try{
  await backup(store.database,temporary);
  const plain=await readFile(temporary);
  const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv);
  const encrypted=Buffer.concat([cipher.update(plain),cipher.final()]);
  const tag=cipher.getAuthTag();
  await writeFile(destination+'.tmp',Buffer.concat([
   Buffer.from('BS01'),iv,tag,encrypted
  ]),{mode:0o600,flag:'wx'});
  await rename(destination+'.tmp',destination);
  return destination;
 }finally{
  await unlink(temporary).catch(()=>{});
  await unlink(destination+'.tmp').catch(()=>{});
 }
}
export async function pruneBackups(dir,keep=14){
 const names=(await readdir(dir)).filter(n=>n.endsWith('.sqlite.aes')).sort().reverse();
 for(const name of names.slice(keep))await unlink(join(dir,name));
 return Math.min(keep,names.length);
}
