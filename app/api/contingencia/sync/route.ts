import {createHmac,timingSafeEqual} from 'node:crypto';
import {adminDb} from '@/lib/supabase-server';
export const runtime='nodejs';
export const dynamic='force-dynamic';
const codes=new Set(['check_in','arrived','delay','service_issue','request_contact','signal_restored']);
const device=/^[a-z0-9][a-z0-9_-]{2,47}$/;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
type Event={
 event_id:string;device_id:string;sequence:number|null;origin:'web'|'lorawan';
 event_code:string;captured_at:string;gateway_id:string|null
};
function verify(raw:string,req:Request,secret:string){
 const timestamp=Number(req.headers.get('x-contingency-timestamp'));
 if(!Number.isSafeInteger(timestamp)||Math.abs(Date.now()-timestamp)>300000)return false;
 const supplied=req.headers.get('x-contingency-signature')||'';
 if(!/^[0-9a-f]{64}$/.test(supplied))return false;
 const actual=createHmac('sha256',secret).update(timestamp+'\n'+raw).digest('hex');
 return timingSafeEqual(Buffer.from(supplied,'hex'),Buffer.from(actual,'hex'));
}
function valid(e:Event,now:number){
 if(!e||typeof e!=='object'||!uuid.test(e.event_id)||!device.test(e.device_id)||!codes.has(e.event_code))return false;
 if(e.origin!=='lorawan'&&e.origin!=='web')return false;
 const t=Date.parse(e.captured_at);
 if(!Number.isFinite(t)||t>now+300000||t<now-30*86400000)return false;
 if(e.origin==='web')return e.device_id==='painel-web'&&e.sequence===null&&e.gateway_id===null;
 return Number.isSafeInteger(e.sequence)&&e.sequence!==null&&e.sequence>=0&&
  typeof e.gateway_id==='string'&&/^[a-z0-9_-]{3,48}$/.test(e.gateway_id);
}
export async function POST(request:Request){
 const secret=process.env.CONTINGENCY_SYNC_KEY||'';
 if(secret.length<32)return Response.json({error:'Sincronização não configurada.'},{status:503});
 const raw=await request.text();
 if(raw.length>16000)return Response.json({error:'Lote muito grande.'},{status:413});
 if(!verify(raw,request,secret))return Response.json({error:'Assinatura de gateway inválida.'},{status:401});
 let data:{version?:number;events?:Event[]};
 try{data=JSON.parse(raw)}catch{return Response.json({error:'JSON inválido.'},{status:400})}
 if(data.version!==1||!Array.isArray(data.events)||data.events.length>40||
  data.events.some(e=>!valid(e,Date.now())))
  return Response.json({error:'Eventos inválidos ou fora da janela autorizada.'},{status:400});
 try{
  const db=adminDb();
  const devices=[...new Set(data.events.map(e=>e.device_id))];
  if(devices.length){
   const allowed=await db.from('contingency_devices')
    .select('device_id,active,channel').in('device_id',devices);
   if(allowed.error)return Response.json({error:'Registro de dispositivos indisponível.'},{status:503});
   if(devices.some(id=>!allowed.data?.some(d=>d.device_id===id&&d.active&&
    d.channel===(data.events!.find(e=>e.device_id===id)!.origin))))
    return Response.json({error:'Dispositivo de origem não autorizado.'},{status:403});
   const inserted=await db.from('contingency_events').upsert(
    data.events.map(e=>({...e,received_at:new Date().toISOString()})),
    {onConflict:'event_id',ignoreDuplicates:true}
   );
   if(inserted.error)return Response.json({error:'Falha ao persistir os eventos.'},{status:503});
  }
  // Snapshots mínimos, sem nome, contato, endereço ou dados financeiros do cliente.
  const jobs=await db.from('orders').select('id,city,quantity_m3,status,scheduled_at',
   {count:'exact'}).in('status',['programada','em_rota']).order('scheduled_at')
   .limit(100);
  const truncated=(jobs.count||0)>100;
  return Response.json({
   ack:data.events.map(e=>e.event_id),
   jobs:jobs.error?[]:(jobs.data||[]).map(o=>({
    id:o.id,city:o.city||'Não informado',quantity_m3:Number(o.quantity_m3)||0,
    status:o.status,scheduled_at:o.scheduled_at
   })),
   snapshotComplete:!jobs.error&&!truncated,
   snapshotError:Boolean(jobs.error),
   serverTime:new Date().toISOString()
  },{headers:{'Cache-Control':'no-store'}});
 }catch{
  return Response.json({error:'Servidor de contingência indisponível.'},{status:503});
 }
}
