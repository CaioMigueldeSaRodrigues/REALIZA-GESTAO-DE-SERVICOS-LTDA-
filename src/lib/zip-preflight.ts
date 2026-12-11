/**
 * Preflight DOCX ZIP central directory without extracting files.
 * Rejects zip bombs, nested archives, encrypted files, path traversal,
 * non-DOCX content, Zip64 and malformed headers before mammoth parsing.
 * This does not replace malware scanning or isolated document workers.
 */
const MAX_ENTRIES=1500;
const MAX_UNCOMPRESSED=32*1024*1024;
const MAX_SINGLE=16*1024*1024;
export function assertSafeDocxZip(file:Buffer):void{
 if(!Buffer.isBuffer(file)||file.length<22||file.readUInt32LE(0)!==0x04034b50)
  throw Error('Arquivo DOCX compactado inválido.');
 let eocd=-1;
 for(let i=file.length-22;i>=Math.max(0,file.length-65557);i--){
  if(file.readUInt32LE(i)===0x06054b50){eocd=i;break}
 }
 if(eocd<0)throw Error('Índice ZIP ausente no DOCX.');
 const disk=file.readUInt16LE(eocd+4),entriesDisk=file.readUInt16LE(eocd+8);
 const totalEntries=file.readUInt16LE(eocd+10);
 const dirSize=file.readUInt32LE(eocd+12),dirOffset=file.readUInt32LE(eocd+16);
 const comment=file.readUInt16LE(eocd+20);
 if(disk!==0||file.readUInt16LE(eocd+6)!==0||entriesDisk!==totalEntries||
  !totalEntries||totalEntries>MAX_ENTRIES||
  dirOffset===0xffffffff||dirSize===0xffffffff||
  eocd+22+comment!==file.length||dirOffset+dirSize>eocd)
  throw Error('Índice ZIP inválido ou número de arquivos excedido.');
 let pointer=dirOffset,total=0;
 let hasManifest=false,hasDocument=false;
 for(let i=0;i<totalEntries;i++){
  if(pointer+46>file.length||file.readUInt32LE(pointer)!==0x02014b50)
   throw Error('Entrada ZIP inválida.');
  const flags=file.readUInt16LE(pointer+8),method=file.readUInt16LE(pointer+10);
  const compressed=file.readUInt32LE(pointer+20),uncompressed=file.readUInt32LE(pointer+24);
  const filenameLen=file.readUInt16LE(pointer+28),extraLen=file.readUInt16LE(pointer+30);
  const commentLen=file.readUInt16LE(pointer+32);
  const off=file.readUInt32LE(pointer+42);
  const end=pointer+46+filenameLen+extraLen+commentLen;
  if(end>file.length||off>=dirOffset||compressed===0xffffffff||uncompressed===0xffffffff||
   flags&1||![0,8].includes(method))
   throw Error('DOCX contém entrada compactada inválida ou criptografada.');
  const name=file.toString('utf8',pointer+46,pointer+46+filenameLen);
  if(!name||name.startsWith('/')||name.includes('\\')||
    name.split('/').some(part=>part==='..'||part==='.')||
    name.includes('\0')||/\.((zip)|(7z)|(rar)|(exe)|(dll)|(js))$/i.test(name))
   throw Error('Entrada perigosa no DOCX.');
  if(name==='[Content_Types].xml')hasManifest=true;
  if(name==='word/document.xml')hasDocument=true;
  total+=uncompressed;
  if(uncompressed>MAX_SINGLE||total>MAX_UNCOMPRESSED||
   (uncompressed>1024*1024&&(compressed===0||uncompressed/compressed>500)))
   throw Error('DOCX excede o limite de expansão segura.');
  pointer=end;
 }
 if(pointer!==dirOffset+dirSize||!hasManifest||!hasDocument)
  throw Error('Não é um documento DOCX válido.');
}
