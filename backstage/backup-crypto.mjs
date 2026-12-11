/**
 * Back Stage encrypted backup envelopes.
 * BS01: legacy AES-256-GCM with long-lived 32-byte key.
 * BS02: AES-256-GCM with a random 32-byte key per backup, wrapped by RSA-OAEP-SHA256.
 * Private RSA key must remain OFF the operational host.
 */
import {
 constants,createCipheriv,createDecipheriv,createHash,createPrivateKey,
 createPublicKey,privateDecrypt,publicEncrypt,randomBytes
} from 'node:crypto';
import {encryptHybridBackup,decryptHybridBackup} from './backup-pq.mjs';

const MAGIC_LEGACY=Buffer.from('BS01','ascii');
const MAGIC_RSA=Buffer.from('BS02','ascii');
const OAEP_LABEL=Buffer.from('REALIZA-BACKSTAGE-BS02-v1','utf8');
const MAX_HEADER_BYTES=4096;
const TAG_BYTES=16;
const NONCE_BYTES=12;
const ALGO='AES-256-GCM';
const WRAP='RSA-OAEP-SHA256';

function readLegacyKey(base64){
 if(typeof base64!=='string'||!base64||!/^[A-Za-z0-9+/]+={0,2}$/.test(base64))
  throw Error('Chave AES anterior inválida; use base64 de 32 bytes.');
 const value=Buffer.from(base64,'base64');
 if(value.length!==32)throw Error('BACKSTAGE_BACKUP_KEY deve conter 32 bytes em base64.');
 return value;
}
export function validateRsaPublicKey(pem){
 if(typeof pem!=='string'||!pem.includes('BEGIN PUBLIC KEY'))throw Error('Informe uma chave pública RSA válida (SPKI PEM).');
 const key=createPublicKey(pem);
 if(key.asymmetricKeyType!=='rsa'||(key.asymmetricKeyDetails?.modulusLength||0)<3072)
  throw Error('RSA precisa ter no mínimo 3072 bits.');
 return key;
}
function fingerprint(key){
 const pub=key?.type==='public'?key:createPublicKey(key);
 const der=pub.export({format:'der',type:'spki'});
 return createHash('sha256').update(der).digest('hex');
}
export function encryptBackupBytes(plaintext,{rsaPublicKey,mlKemPublicKey,legacyKeyBase64}={}){
 if(!Buffer.isBuffer(plaintext)||!plaintext.length)throw Error('Dados inválidos para backup.');
 if(mlKemPublicKey)return encryptHybridBackup(plaintext,{rsaPublicKey,mlKemPublicKey});
 if(rsaPublicKey){
  const publicKey=validateRsaPublicKey(rsaPublicKey);
  const secret=randomBytes(32);
  try{
   const wrapped=publicEncrypt({
    key:publicKey,padding:constants.RSA_PKCS1_OAEP_PADDING,
    oaepHash:'sha256',oaepLabel:OAEP_LABEL
   },secret);
   const nonce=randomBytes(NONCE_BYTES);
   const header=Buffer.from(JSON.stringify({
    v:2,enc:ALGO,wrap:WRAP,kid:fingerprint(publicKey),
    nonce:nonce.toString('base64'),wrapped:wrapped.toString('base64')
   }),'utf8');
   if(header.length>MAX_HEADER_BYTES)throw Error('Cabeçalho de backup maior que o limite.');
   const size=Buffer.allocUnsafe(2);size.writeUInt16BE(header.length);
   const prefix=Buffer.concat([MAGIC_RSA,size,header]);
   const cipher=createCipheriv('aes-256-gcm',secret,nonce);
   cipher.setAAD(prefix);
   const ciphertext=Buffer.concat([cipher.update(plaintext),cipher.final()]);
   return {bytes:Buffer.concat([prefix,ciphertext,cipher.getAuthTag()]),
    format:'BS02',keyId:fingerprint(publicKey)};
  }finally{secret.fill(0)}
 }
 const secret=readLegacyKey(legacyKeyBase64);
 try{
  const nonce=randomBytes(NONCE_BYTES);
  const cipher=createCipheriv('aes-256-gcm',secret,nonce);
  const ciphertext=Buffer.concat([cipher.update(plaintext),cipher.final()]);
  return {bytes:Buffer.concat([MAGIC_LEGACY,nonce,cipher.getAuthTag(),ciphertext]),
   format:'BS01',keyId:null};
 }finally{secret.fill(0)}
}
function decodeBase64(str){
 if(typeof str!=='string'||!str||!/^[A-Za-z0-9+/]+={0,2}$/.test(str))
  throw Error('Campo base64 inválido no backup.');
 const decoded=Buffer.from(str,'base64');
 if(decoded.toString('base64')!==str)throw Error('Campo base64 não canônico no backup.');
 return decoded;
}
export function decryptBackupBytes(file,{rsaPrivateKey,rsaPassphrase,mlKemPrivateKey,mlKemPassphrase,legacyKeyBase64}={}){
 if(!Buffer.isBuffer(file)||file.length<4+NONCE_BYTES+TAG_BYTES+1)
  throw Error('Backup incompleto ou ilegível.');
 const magic=file.subarray(0,4);
 if(magic.toString('ascii')==='BS03')
  return decryptHybridBackup(file,{rsaPrivateKey,rsaPassphrase,mlKemPrivateKey,mlKemPassphrase});
 if(magic.equals(MAGIC_LEGACY)){
  const secret=readLegacyKey(legacyKeyBase64);
  try{
   const nonce=file.subarray(4,16),tag=file.subarray(16,32),ciphertext=file.subarray(32);
   const decipher=createDecipheriv('aes-256-gcm',secret,nonce);
   decipher.setAuthTag(tag);
   return Buffer.concat([decipher.update(ciphertext),decipher.final()]);
  }finally{secret.fill(0)}
 }
 if(!magic.equals(MAGIC_RSA))throw Error('Formato de backup desconhecido.');
 if(typeof rsaPrivateKey!=='string'||!rsaPrivateKey.includes('BEGIN ENCRYPTED PRIVATE KEY'))
  throw Error('Para BS02, informe a chave privada RSA PKCS#8 criptografada fora do servidor.');
 if(file.length<6+TAG_BYTES+1)throw Error('Backup BS02 incompleto.');
 const headerLength=file.readUInt16BE(4);
 if(headerLength<100||headerLength>MAX_HEADER_BYTES||
    file.length<6+headerLength+TAG_BYTES+1)throw Error('Cabeçalho BS02 inválido.');
 const headerRaw=file.subarray(6,6+headerLength);
 let h;
 try{h=JSON.parse(headerRaw.toString('utf8'))}catch{throw Error('Metadados do backup corrompidos.')}
 if(h.v!==2||h.enc!==ALGO||h.wrap!==WRAP||!/^[0-9a-f]{64}$/.test(h.kid))
  throw Error('Algoritmos não reconhecidos no backup.');
 const nonce=decodeBase64(h.nonce),wrapped=decodeBase64(h.wrapped);
 if(nonce.length!==NONCE_BYTES||wrapped.length<384||wrapped.length>1024)
  throw Error('Parâmetros de criptografia inválidos.');
 const key=createPrivateKey({key:rsaPrivateKey,format:'pem',
  ...(rsaPassphrase?{passphrase:rsaPassphrase}:{})});
 if(key.asymmetricKeyType!=='rsa'||(key.asymmetricKeyDetails?.modulusLength||0)<3072)
  throw Error('Chave privada RSA inválida ou insuficiente.');
 if(fingerprint(key)!==h.kid)throw Error('Esta chave privada não corresponde ao backup.');
 const secret=privateDecrypt({
  key,padding:constants.RSA_PKCS1_OAEP_PADDING,
  oaepHash:'sha256',oaepLabel:OAEP_LABEL
 },wrapped);
 if(secret.length!==32)throw Error('Chave AES recuperada inválida.');
 try{
  const prefix=file.subarray(0,6+headerLength);
  const tag=file.subarray(file.length-TAG_BYTES);
  const ciphertext=file.subarray(prefix.length,file.length-TAG_BYTES);
  const decipher=createDecipheriv('aes-256-gcm',secret,nonce);
  decipher.setAAD(prefix);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext),decipher.final()]);
 }finally{secret.fill(0)}
}
