/**
 * BS03 hybrid backup envelope: ML-KEM-768 + RSA-OAEP-SHA256 -> HKDF-SHA384
 * -> AES-256-GCM. NOT a certified protocol; requires independent cryptographic review.
 * Both private keys are REQUIRED to restore. Never store them on the operational host.
 *
 * Depends on native Node.js ML-KEM support introduced in 24.7.0.
 */
import * as crypto from 'node:crypto';
const MAGIC=Buffer.from('BS03','ascii');
const LABEL=Buffer.from('REALIZA-BACKSTAGE-BS03-RSA-OAEP','utf8');
const INFO=Buffer.from('REALIZA-BS03-v1-ML-KEM-768-RSA-OAEP-HKDF-SHA384-AES256GCM','utf8');
const MAX_HEADER=8192;
const MAX_FILE=1024*1024*1024; // limit parser inputs, not active database size
function requireKem(){
 if(typeof crypto.encapsulate!=='function'||typeof crypto.decapsulate!=='function')
  throw Error('ML-KEM-768 requer Node.js 24.7.0 ou posterior.');
}
function shaKey(key){
 const pub=key.type==='public'?key:crypto.createPublicKey(key);
 return crypto.createHash('sha256').update(pub.export({format:'der',type:'spki'})).digest('hex');
}
function base64Decode(value){
 if(typeof value!=='string'||!value||!/^[a-zA-Z0-9+/]+={0,2}$/.test(value))
  throw Error('Metadado base64 inválido no backup BS03.');
 const out=Buffer.from(value,'base64');
 if(out.toString('base64')!==value)throw Error('Metadado base64 não canônico no BS03.');
 return out;
}
export function validateMlKemPublicKey(pem){
 requireKem();
 if(typeof pem!=='string'||!pem.includes('BEGIN PUBLIC KEY'))
  throw Error('Informe a chave pública ML-KEM-768 em SPKI PEM.');
 const key=crypto.createPublicKey(pem);
 if(key.asymmetricKeyType!=='ml-kem-768')throw Error('A chave precisa ser ML-KEM-768.');
 return key;
}
function validateRsaPublicKey(pem){
 if(typeof pem!=='string'||!pem.includes('BEGIN PUBLIC KEY'))
  throw Error('BS03 exige chave pública RSA em SPKI PEM.');
 const key=crypto.createPublicKey(pem);
 if(key.asymmetricKeyType!=='rsa'||(key.asymmetricKeyDetails?.modulusLength||0)<3072)
  throw Error('BS03 exige RSA de pelo menos 3072 bits.');
 return key;
}
function deriveKey(rsaShared,pqShared,salt){
 if(rsaShared.length!==32||pqShared.length!==32||salt.length!==32)
  throw Error('Segredos híbridos ou salt inválidos.');
 return Buffer.from(crypto.hkdfSync('sha384',
  Buffer.concat([rsaShared,pqShared]),salt,INFO,32));
}
export function encryptHybridBackup(plaintext,{rsaPublicKey,mlKemPublicKey}={}){
 if(!Buffer.isBuffer(plaintext)||!plaintext.length)throw Error('Dados vazios não podem ser protegidos.');
 if(!rsaPublicKey||!mlKemPublicKey)throw Error('BS03 exige ambas as chaves públicas RSA e ML-KEM-768.');
 const rsa=validateRsaPublicKey(rsaPublicKey);
 const pq=validateMlKemPublicKey(mlKemPublicKey);
 const rsaShared=crypto.randomBytes(32);
 let pqShared,aes;
 try{
  const wrapped=crypto.publicEncrypt({
   key:rsa,padding:crypto.constants.RSA_PKCS1_OAEP_PADDING,
   oaepHash:'sha256',oaepLabel:LABEL
  },rsaShared);
  const kem=crypto.encapsulate(pq);
  pqShared=kem.sharedKey;
  if(!Buffer.isBuffer(pqShared)||pqShared.length!==32||kem.ciphertext.length!==1088)
   throw Error('ML-KEM-768 retornou tamanhos inesperados.');
  const salt=crypto.randomBytes(32);
  const nonce=crypto.randomBytes(12);
  aes=deriveKey(rsaShared,pqShared,salt);
  const hdr=Buffer.from(JSON.stringify({
   v:3,enc:'AES-256-GCM',kdf:'HKDF-SHA384',
   rsa:'RSA-OAEP-SHA256',kem:'ML-KEM-768',
   rsaKid:shaKey(rsa),kemKid:shaKey(pq),
   salt:salt.toString('base64'),nonce:nonce.toString('base64'),
   rsaWrapped:wrapped.toString('base64'),kemCiphertext:kem.ciphertext.toString('base64')
  }),'utf8');
  if(hdr.length>MAX_HEADER)throw Error('Cabeçalho BS03 excede limite.');
  const size=Buffer.alloc(2);size.writeUInt16BE(hdr.length);
  const prefix=Buffer.concat([MAGIC,size,hdr]);
  const cipher=crypto.createCipheriv('aes-256-gcm',aes,nonce);
  cipher.setAAD(prefix);
  const body=Buffer.concat([cipher.update(plaintext),cipher.final()]);
  return {bytes:Buffer.concat([prefix,body,cipher.getAuthTag()]),
   format:'BS03',keyId:shaKey(rsa)+':'+shaKey(pq)};
 }finally{
  rsaShared.fill(0);
  if(Buffer.isBuffer(pqShared))pqShared.fill(0);
  if(aes)aes.fill(0);
 }
}
export function decryptHybridBackup(file,{rsaPrivateKey,rsaPassphrase,
 mlKemPrivateKey,mlKemPassphrase}={}){
 requireKem();
 if(!Buffer.isBuffer(file)||file.length<150||file.length>MAX_FILE||
  !file.subarray(0,4).equals(MAGIC))throw Error('Arquivo BS03 inválido.');
 if(typeof rsaPrivateKey!=='string'||!rsaPrivateKey.includes('BEGIN ENCRYPTED PRIVATE KEY')||
  typeof mlKemPrivateKey!=='string'||!mlKemPrivateKey.includes('BEGIN ENCRYPTED PRIVATE KEY'))
  throw Error('A restauração BS03 exige as chaves privadas RSA e ML-KEM criptografadas.');
 const length=file.readUInt16BE(4);
 if(length<150||length>MAX_HEADER||file.length<=6+length+16)
  throw Error('Cabeçalho BS03 inválido.');
 const prefix=file.subarray(0,6+length);
 let hdr;
 try{hdr=JSON.parse(file.subarray(6,6+length).toString('utf8'))}
 catch{throw Error('Cabeçalho BS03 corrompido.')}
 if(hdr.v!==3||hdr.enc!=='AES-256-GCM'||hdr.kdf!=='HKDF-SHA384'||
  hdr.rsa!=='RSA-OAEP-SHA256'||hdr.kem!=='ML-KEM-768'||
  !/^[a-f0-9]{64}$/.test(hdr.rsaKid)||!/^[a-f0-9]{64}$/.test(hdr.kemKid))
  throw Error('Algoritmos ou identificadores BS03 inválidos.');
 const nonce=base64Decode(hdr.nonce),salt=base64Decode(hdr.salt);
 const rsaWrapped=base64Decode(hdr.rsaWrapped),kemCiphertext=base64Decode(hdr.kemCiphertext);
 if(nonce.length!==12||salt.length!==32||kemCiphertext.length!==1088||
  rsaWrapped.length<384||rsaWrapped.length>1024)
  throw Error('Parâmetros de encapsulamento BS03 inválidos.');
 const rsa=crypto.createPrivateKey({key:rsaPrivateKey,format:'pem',
  ...(rsaPassphrase?{passphrase:rsaPassphrase}:{})});
 const pq=crypto.createPrivateKey({key:mlKemPrivateKey,format:'pem',
  ...(mlKemPassphrase?{passphrase:mlKemPassphrase}:{})});
 if(rsa.asymmetricKeyType!=='rsa'||(rsa.asymmetricKeyDetails?.modulusLength||0)<3072||
  pq.asymmetricKeyType!=='ml-kem-768')
  throw Error('Tipos de chaves privadas BS03 inválidos.');
 if(shaKey(rsa)!==hdr.rsaKid||shaKey(pq)!==hdr.kemKid)
  throw Error('Chaves privadas não correspondem ao backup BS03.');
 const rsaShared=crypto.privateDecrypt({
  key:rsa,padding:crypto.constants.RSA_PKCS1_OAEP_PADDING,
  oaepHash:'sha256',oaepLabel:LABEL
 },rsaWrapped);
 let pqShared,aes;
 try{
  pqShared=crypto.decapsulate(pq,kemCiphertext);
  aes=deriveKey(rsaShared,pqShared,salt);
  const ciphertext=file.subarray(prefix.length,-16);
  const tag=file.subarray(file.length-16);
  const decipher=crypto.createDecipheriv('aes-256-gcm',aes,nonce);
  decipher.setAAD(prefix);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext),decipher.final()]);
 }finally{
  rsaShared.fill(0);
  if(Buffer.isBuffer(pqShared))pqShared.fill(0);
  if(aes)aes.fill(0);
 }
}
