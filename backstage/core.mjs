import {createHmac,timingSafeEqual,randomUUID} from 'node:crypto';

export const EVENT_CODES=Object.freeze({
 check_in:'Chegada ou contato de rotina',arrived:'Chegada ao ponto previsto',
 delay:'Atraso informado',service_issue:'Ocorrência operacional',
 request_contact:'Solicita contato com a central',signal_restored:'Comunicação restabelecida'
});
export const MAX_OFFLINE_DAYS=30;
const DEVICE=/^[a-z0-9][a-z0-9_-]{2,47}$/;
const GATEWAY=/^[a-z0-9_-]{3,48}$/;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function validateEvent(input,origin,{now=Date.now()}={}){
 if(!input||typeof input!=='object')throw Error('Evento ausente.');
 const event_code=String(input.event_code||'');
 if(!Object.hasOwn(EVENT_CODES,event_code))throw Error('Código operacional não autorizado.');
 const device_id=origin==='web'?'painel-web':String(input.device_id||'');
 if(!DEVICE.test(device_id))throw Error('Dispositivo não autorizado.');
 const sequence=origin==='lorawan'?Number(input.sequence):null;
 if(origin==='lorawan'&&(!Number.isSafeInteger(sequence)||sequence<0))throw Error('Sequência de rádio inválida.');
 const gateway_id=origin==='lorawan'?String(input.gateway_id||''):null;
 if(origin==='lorawan'&&!GATEWAY.test(gateway_id))throw Error('Gateway não autorizado.');
 const captured_at=origin==='web'?new Date(now).toISOString():String(input.captured_at||new Date(now).toISOString());
 const instant=Date.parse(captured_at);
 if(!Number.isFinite(instant)||instant>now+5*60_000||instant<now-MAX_OFFLINE_DAYS*86400_000)
  throw Error('Horário do evento fora da janela de contingência.');
 return {event_id:UUID.test(String(input.event_id||''))?String(input.event_id):randomUUID(),
  device_id,origin,event_code,sequence,gateway_id,captured_at:new Date(instant).toISOString()};
}
export function sign(body,timestamp,secret){
 return createHmac('sha256',secret).update(String(timestamp)+'\n'+body).digest('hex');
}
export function verifySigned(body,headers,secret,{now=Date.now()}={}){
 if(typeof secret!=='string'||secret.length<32)return false;
 const stamp=Number(headers['x-contingency-timestamp']);
 if(!Number.isSafeInteger(stamp)||Math.abs(now-stamp)>300_000)return false;
 const supplied=String(headers['x-contingency-signature']||'');
 if(!/^[a-f0-9]{64}$/.test(supplied))return false;
 const actual=sign(body,stamp,secret);
 return timingSafeEqual(Buffer.from(actual,'hex'),Buffer.from(supplied,'hex'));
}
export function cloudPayload(events){return {
 version:1,events:events.map(e=>({
  event_id:e.event_id,device_id:e.device_id,sequence:e.sequence,origin:e.origin,
  event_code:e.event_code,captured_at:e.captured_at,gateway_id:e.gateway_id
 }))};}
