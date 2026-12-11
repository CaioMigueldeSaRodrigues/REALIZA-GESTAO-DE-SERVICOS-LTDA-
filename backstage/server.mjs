import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {timingSafeEqual} from 'node:crypto';
import {createLocalStore,encryptedBackup,pruneBackups} from './store.mjs';
import {validateRsaPublicKey} from './backup-crypto.mjs';
import {validateMlKemPublicKey} from './backup-pq.mjs';
import {cloudPayload,sign,verifySigned,EVENT_CODES} from './core.mjs';

const here=dirname(fileURLToPath(import.meta.url));
const port=Number(process.env.BACKSTAGE_PORT||4317);
const host=process.env.BACKSTAGE_BIND||'127.0.0.1';
const dir=resolve(process.env.BACKSTAGE_DATA_DIR||join(here,'data'));
const backupDir=resolve(process.env.BACKSTAGE_BACKUP_DIR||join(here,'backup'));
const operatorKey=process.env.BACKSTAGE_OPERATOR_TOKEN||'';
const gatewayKey=process.env.BACKSTAGE_GATEWAY_KEY||'';
const cloudKey=process.env.CONTINGENCY_SYNC_KEY||'';
const backupKey=process.env.BACKSTAGE_BACKUP_KEY||'';
const rsaPublicKeyPath=process.env.BACKSTAGE_RSA_PUBLIC_KEY_FILE||'';
const rsaPublicKey=rsaPublicKeyPath?await readFile(resolve(rsaPublicKeyPath),'utf8'):null;
if(rsaPublicKey)validateRsaPublicKey(rsaPublicKey);
const mlKemPublicKeyPath=process.env.BACKSTAGE_MLKEM_PUBLIC_KEY_FILE||'';
const mlKemPublicKey=mlKemPublicKeyPath?await readFile(resolve(mlKemPublicKeyPath),'utf8'):null;
if(mlKemPublicKey){
 if(!rsaPublicKey)throw Error('BS03 híbrido exige BACKSTAGE_RSA_PUBLIC_KEY_FILE e BACKSTAGE_MLKEM_PUBLIC_KEY_FILE.');
 validateMlKemPublicKey(mlKemPublicKey);
}
const cloudUrl=process.env.BACKSTAGE_CLOUD_SYNC_URL||'';
const allowed=(process.env.BACKSTAGE_ALLOWED_DEVICE_IDS||'').split(',').map(x=>x.trim()).filter(Boolean);
const syncEvery=Math.max(60000,Number(process.env.BACKSTAGE_SYNC_INTERVAL_MS)||60000);
if(operatorKey.length<32)throw Error('Defina BACKSTAGE_OPERATOR_TOKEN com no mínimo 32 caracteres.');
if(!rsaPublicKey&&Buffer.from(backupKey,'base64').length!==32)
 throw Error('Configure BACKSTAGE_RSA_PUBLIC_KEY_FILE para BS02 ou a chave AES legada BACKSTAGE_BACKUP_KEY.');
if(host!=='127.0.0.1'&&host!=='::1')
 throw Error('Back Stage deve escutar somente loopback; publique acesso LAN exclusivamente via reverse proxy HTTPS.');
if(cloudUrl&&(!cloudUrl.startsWith('https://')||cloudKey.length<32))
 throw Error('A sincronização remota exige HTTPS e CONTINGENCY_SYNC_KEY de 32 caracteres.');
if(allowed.length&&gatewayKey.length<32)throw Error('Configure BACKSTAGE_GATEWAY_KEY com no mínimo 32 caracteres para LoRaWAN.');

if(!rsaPublicKey)console.warn('Backups AES legados BS01 ativos. Configure BACKSTAGE_RSA_PUBLIC_KEY_FILE para RSA-OAEP BS02.');
const store=await createLocalStore(dir,allowed);
let busy=false,lastError=null;
async function synchronize(){
 if(!cloudUrl)throw Error('Cloud sync não configurada; eventos permanecem localmente.');
 if(busy)return {busy:true,...store.status()};
 busy=true;
 try{
  const body=JSON.stringify(cloudPayload(store.pending()));
  const timestamp=Date.now();
  const response=await fetch(cloudUrl,{
   method:'POST',headers:{
    'Content-Type':'application/json',
    'x-contingency-timestamp':String(timestamp),
    'x-contingency-signature':sign(body,timestamp,cloudKey)
   },body,signal:AbortSignal.timeout(16000),cache:'no-store'
  });
  if(!response.ok)throw Error('Cloud HTTP '+response.status);
  const data=await response.json();
  if(!Array.isArray(data.ack)||!Array.isArray(data.jobs))throw Error('Confirmação remota inválida.');
  const pending=store.pending();
  const expected=new Set(pending.map(e=>e.event_id));
  if(data.ack.some(id=>!expected.has(id)))throw Error('Cloud confirmou evento não enviado.');
  const accepted=data.jobs.filter(x=>typeof x.id==='string'&&
   /^[0-9a-f-]{36}$/i.test(x.id)&&typeof x.city==='string'&&
   Number.isFinite(Number(x.quantity_m3))&&
   ['programada','em_rota'].includes(x.status));
  store.reconcile(data.ack,accepted,{snapshotComplete:data.snapshotComplete===true&&accepted.length===data.jobs.length});
  lastError=null;
  return {ok:true,...store.status()};
 }catch(err){lastError=String(err instanceof Error?err.message:'Falha de sincronização').slice(0,160);
  throw err;
 }finally{busy=false}
}
async function backupNow(){
 const saved=await encryptedBackup(store,backupDir,backupKey,{rsaPublicKey,mlKemPublicKey});
 await pruneBackups(backupDir,14);
 return saved;
}
function authorized(request){
 const header=request.headers.authorization||'';
 const val=header.startsWith('Bearer ')?header.slice(7):'';
 if(val.length!==operatorKey.length)return false;
 return timingSafeEqual(Buffer.from(val),Buffer.from(operatorKey));
}
function reply(res,status,data){
 const json=JSON.stringify(data);
 res.writeHead(status,{'Content-Type':'application/json; charset=utf-8',
  'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
 res.end(json);
}
async function readBody(req,max=12000){
 let value='';
 for await(const chunk of req){
  value+=chunk.toString('utf8');
  if(Buffer.byteLength(value)>max)throw Error('Requisição excede o limite.');
 }
 return value;
}
const server=createServer(async(req,res)=>{
 const url=new URL(req.url||'/', 'http://localhost');
 res.setHeader('X-Frame-Options','DENY');
 res.setHeader('Referrer-Policy','no-referrer');
 res.setHeader('X-Content-Type-Options','nosniff');
 res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'");
 try{
  if(req.method==='GET'&&['/','/app.js','/app.css'].includes(url.pathname)){
   const path=url.pathname==='/'?'index.html':url.pathname.slice(1);
   const type=url.pathname==='/'?'text/html':url.pathname.endsWith('.js')?'text/javascript':'text/css';
   const body=await readFile(join(here,path));
   res.writeHead(200,{'Content-Type':type+'; charset=utf-8','Cache-Control':'no-store'});
   res.end(body);return;
  }
  if(req.method==='GET'&&url.pathname==='/api/health'){
   reply(res,200,{status:'local-ready',cloudConfigured:Boolean(cloudUrl),
    lastSync:store.status().last_sync,cloudError:lastError!==null,backupFormat:mlKemPublicKey?'BS03':rsaPublicKey?'BS02':'BS01'});return;
  }
  if(req.method==='POST'&&url.pathname==='/api/gateway/events'){
   const raw=await readBody(req);
   if(!gatewayKey||!verifySigned(raw,req.headers,gatewayKey))
    return reply(res,401,{error:'Gateway sem assinatura válida.'});
   const data=JSON.parse(raw);
   const result=store.record(data,'lorawan');
   return reply(res,202,{ok:true,...result});
  }
  if(!authorized(req))return reply(res,401,{error:'Credencial local inválida.'});
  if(req.method==='GET'&&url.pathname==='/api/status')return reply(res,200,{
   ...store.status(),cloudConfigured:Boolean(cloudUrl),lastError,
   backupEncryption:mlKemPublicKey?'AES-256-GCM + HKDF-SHA384 + ML-KEM-768/RSA-OAEP-SHA256':rsaPublicKey?'AES-256-GCM + RSA-OAEP-SHA256':'AES-256-GCM legacy',
   devices:allowed.length+1
  });
  if(req.method==='GET'&&url.pathname==='/api/jobs')return reply(res,200,{items:store.jobs()});
  if(req.method==='GET'&&url.pathname==='/api/events')return reply(res,200,{items:store.events()});
  if(req.method==='POST'&&url.pathname==='/api/events'){
   const data=JSON.parse(await readBody(req));
   const result=store.record(data,'web');
   return reply(res,201,{ok:true,...result});
  }
  if(req.method==='POST'&&url.pathname==='/api/sync'){
   const result=await synchronize();
   return reply(res,200,result);
  }
  if(req.method==='POST'&&url.pathname==='/api/backup'){
   await backupNow();
   return reply(res,200,{ok:true,message:'Backup criptografado concluído no diretório seguro.'});
  }
  reply(res,404,{error:'Rota não encontrada.'});
 }catch(err){
  reply(res,400,{error:String(err instanceof Error?err.message:'Falha local').slice(0,200)});
 }
});
server.listen(port,host,()=>{console.log('Back Stage local em '+host+':'+port);
 console.log('Somente LAN autorizada por proxy TLS. Operação local independente da Hostinger.');});
const interval=setInterval(()=>{if(cloudUrl)void synchronize().catch(()=>{})},syncEvery);
const backupInterval=setInterval(()=>{void backupNow().catch(e=>console.error('BACKUP FAILED',e))},12*3600_000);
void backupNow().catch(e=>console.error('INITIAL BACKUP FAILED',e));
function shutdown(){clearInterval(interval);clearInterval(backupInterval);server.close(()=>{store.close();process.exit(0)})}
process.on('SIGTERM',shutdown);process.on('SIGINT',shutdown);
