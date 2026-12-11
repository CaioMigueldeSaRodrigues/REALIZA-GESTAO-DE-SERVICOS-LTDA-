const $=id=>document.getElementById(id);
let token='';
function text(node,value){$(node).textContent=String(value);}
function item(parent,left,right,meta=''){
 const row=document.createElement('div');row.className='record';
 const a=document.createElement('div'),b=document.createElement('div');
 const title=document.createElement('strong');title.textContent=left;a.append(title);
 if(meta){const small=document.createElement('small');small.textContent=meta;a.append(small)}
 b.textContent=right;row.append(a,b);parent.append(row);
}
async function request(path,method='GET',body){
 const response=await fetch(path,{method,headers:{
  Authorization:'Bearer '+token,...(body?{'Content-Type':'application/json'}:{})
 },...(body?{body:JSON.stringify(body)}:{}),cache:'no-store'});
 const data=await response.json();
 if(!response.ok)throw Error(data.error||'Serviço indisponível.');
 return data;
}
async function refresh(){
 const [status,jobs,events]=await Promise.all([
  request('/api/status'),request('/api/jobs'),request('/api/events')
 ]);
 text('pending',status.pending);
 text('lastSync',status.last_sync?new Date(status.last_sync).toLocaleString('pt-BR'):'Nunca');
 text('jobCount',status.snapshot);
 text('connection',status.lastError?'Cloud indisponível · local ativo':'Back Stage local ativo');
 const jobsEl=$('jobs');jobsEl.replaceChildren();
 if(!jobs.items.length)item(jobsEl,'Sem programação sincronizada','—','A central local continua disponível');
 for(const job of jobs.items)item(jobsEl,
  job.city+' · '+job.quantity_m3+' m³',
  job.status,job.scheduled_at?'Programação: '+new Date(job.scheduled_at).toLocaleString('pt-BR'):'Sem previsão');
 const eventsEl=$('events');eventsEl.replaceChildren();
 if(!events.items.length)item(eventsEl,'Sem eventos registrados','—');
 for(const event of events.items.slice(0,35))item(eventsEl,
  event.event_code.replaceAll('_',' ')+' · '+event.device_id,
  event.synced_at?'Enviado':'Pendente',new Date(event.captured_at).toLocaleString('pt-BR'));
}
async function handle(work){
 for(const button of document.querySelectorAll('button'))button.disabled=true;
 try{await work();await refresh()}catch(e){text('feedback',e.message)}
 finally{for(const button of document.querySelectorAll('button'))button.disabled=false}
}
$('authForm').addEventListener('submit',e=>{e.preventDefault();
 token=$('token').value;$('token').value='';
 void handle(async()=>{await request('/api/status');$('login').hidden=true;$('private').hidden=false;
 text('feedback','Sessão local aberta. O token fica apenas na memória desta aba.')})
});
$('eventForm').addEventListener('submit',e=>{e.preventDefault();void handle(async()=>{
 await request('/api/events','POST',{event_code:$('eventCode').value});
 text('feedback','Ocorrência registrada no disco local; será enviada quando o link voltar.');
})});
$('refresh').addEventListener('click',()=>void handle(async()=>text('feedback','Visão local atualizada.')));
$('sync').addEventListener('click',()=>void handle(async()=>{
 const result=await request('/api/sync','POST',{});text('feedback','Sincronização concluída. Pendentes: '+result.pending)
}));
$('backup').addEventListener('click',()=>void handle(async()=>{
 await request('/api/backup','POST',{});text('feedback','Backup criptografado salvo no volume reservado.')
}));
$('logout').addEventListener('click',()=>{
 token='';$('login').hidden=false;$('private').hidden=true;text('feedback','');
});
void fetch('/api/health',{cache:'no-store'}).then(x=>x.json()).then(x=>{
 text('connection',x.status==='local-ready'?'Servidor local pronto':'Back Stage indisponível')
}).catch(()=>text('connection','Servidor local indisponível'));
