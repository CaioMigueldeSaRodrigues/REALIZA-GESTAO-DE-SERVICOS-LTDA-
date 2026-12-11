/**
 * Fail-closed multipart upload cap. Content-Length is untrusted/optional,
 * therefore account for bytes actually received before invoking formData().
 */
export class UploadTooLargeError extends Error{
 constructor(){super('Envio acima do limite permitido.');this.name='UploadTooLargeError'}
}
export async function readBoundedMultipart(request:Request,maxBytes:number):Promise<FormData>{
 if(!Number.isSafeInteger(maxBytes)||maxBytes<1)throw Error('Limite de upload inválido.');
 const contentType=request.headers.get('content-type')||'';
 if(!/^multipart\/form-data;\s*boundary=/i.test(contentType))
  throw Error('Utilize multipart/form-data para enviar o documento.');
 const stated=request.headers.get('content-length');
 if(stated!==null){
  const size=Number(stated);
  if(!Number.isSafeInteger(size)||size<0)throw Error('Content-Length inválido.');
  if(size>maxBytes)throw new UploadTooLargeError();
 }
 const stream=request.body;
 if(!stream)throw Error('Corpo da requisição ausente.');
 const reader=stream.getReader();
 let total=0;
 const chunks:Buffer[]=[];
 try{
  for(;;){
   const {value,done}=await reader.read();
   if(done)break;
   total+=value.byteLength;
   if(total>maxBytes){void reader.cancel().catch(()=>{});throw new UploadTooLargeError()}
   chunks.push(Buffer.from(value));
  }
 }finally{reader.releaseLock()}
 const bounded=new Request(request.url,{method:'POST',headers:{'content-type':contentType},body:Buffer.concat(chunks,total)});
 return bounded.formData();
}
