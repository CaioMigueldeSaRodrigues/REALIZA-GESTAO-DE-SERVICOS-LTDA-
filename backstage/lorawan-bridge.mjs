/**
 * Ponte HTTP local para ChirpStack v4 (integração HTTP de uplinks).
 * LoRaWAN continua autenticado/criptografado no network server.
 * Aqui trafegam somente os códigos operacionais compactos: [versão=1, código=1..6].
 */
import {createServer} from 'node:http';
import {timingSafeEqual} from 'node:crypto';
import {sign} from './core.mjs';
const secret=process.env.BACKSTAGE_CHIRPSTACK_TOKEN||'';
const gatewaySecret=process.env.BACKSTAGE_GATEWAY_KEY||'';
const gatewayId=process.env.BACKSTAGE_GATEWAY_ID||'gateway-local';
const localPort=Number(process.env.BACKSTAGE_PORT||4317);
const port=Number(process.env.BACKSTAGE_BRIDGE_PORT||4318);
const codes=['check_in','arrived','delay','service_issue','request_contact','signal_restored'];
if(secret.length<32||gatewaySecret.length<32)throw Error('Configure BACKSTAGE_CHIRPSTACK_TOKEN e BACKSTAGE_GATEWAY_KEY (32+ caracteres).');
if(!/^[a-z0-9_-]{3,48}$/.test(gatewayId))throw Error('BACKSTAGE_GATEWAY_ID inválido.');
function auth(header){
 const token=header?.startsWith('Bearer ')?header.slice(7):'';
 return token.length===secret.length&&timingSafeEqual(Buffer.from(token),Buffer.from(secret));
}
const server=createServer(async(req,res)=>{
 res.setHeader('Cache-Control','no-store');
 res.setHeader('Content-Type','application/json');
 try{
  if(req.method!=='POST'||!new URL(req.url||'/', 'http://127.0.0.1').pathname.startsWith('/uplink'))
   {res.writeHead(404);res.end('{}');return}
  if(!auth(req.headers.authorization)){
   res.writeHead(401);res.end(JSON.stringify({error:'Sem autorização do network server'}));return;
  }
  const pieces=[];let len=0;
  for await(const chunk of req){len+=chunk.length;if(len>4000)throw Error('Uplink muito extenso');pieces.push(chunk)}
  const payload=JSON.parse(Buffer.concat(pieces).toString('utf8'));
  const devEui=String(payload.deviceInfo?.devEui||'').toLowerCase();
  if(!/^[0-9a-f]{16}$/.test(devEui))throw Error('DevEUI inválido.');
  const data=Buffer.from(String(payload.data||''),'base64');
  if(data.length!==2||data[0]!==1||data[1]<1||data[1]>6)
   throw Error('Payload de contingência inválido (versão e código).');
  const fcnt=Number(payload.fCnt);
  if(!Number.isSafeInteger(fcnt)||fcnt<0)throw Error('Contador de frame inválido.');
  const body=JSON.stringify({
   device_id:'lora-'+devEui,sequence:fcnt,origin:'lorawan',
   event_code:codes[data[1]-1],gateway_id:gatewayId,
   captured_at:new Date().toISOString()
  });
  const stamp=Date.now();
  const delivered=await fetch('http://127.0.0.1:'+localPort+'/api/gateway/events',{
   method:'POST',
   headers:{'Content-Type':'application/json','x-contingency-timestamp':String(stamp),
    'x-contingency-signature':sign(body,stamp,gatewaySecret)},
   body,signal:AbortSignal.timeout(5000)
  });
  if(!delivered.ok)throw Error('Back Stage recusou o evento (HTTP '+delivered.status+')');
  res.writeHead(202);res.end(JSON.stringify({ok:true}));
 }catch(e){res.writeHead(400);res.end(JSON.stringify({error:String(e instanceof Error?e.message:'Uplink inválido').slice(0,120)}))}
});
server.listen(port,'127.0.0.1',()=>console.log('Ponte ChirpStack local ativa: 127.0.0.1:'+port+'/uplink'));
