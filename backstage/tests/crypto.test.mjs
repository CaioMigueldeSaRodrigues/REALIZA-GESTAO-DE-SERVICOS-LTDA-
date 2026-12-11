import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,randomBytes} from 'node:crypto';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createLocalStore,encryptedBackup,pruneBackups} from '../store.mjs';
import {decryptBackupBytes,encryptBackupBytes,validateRsaPublicKey} from '../backup-crypto.mjs';

const rsaPassphrase=randomBytes(32).toString('hex');
const keys=generateKeyPairSync('rsa',{
 modulusLength:3072,publicExponent:0x10001,
 publicKeyEncoding:{format:'pem',type:'spki'},
 privateKeyEncoding:{format:'pem',type:'pkcs8',cipher:'aes-256-cbc',passphrase:rsaPassphrase}
});
const legacyKey=randomBytes(32).toString('base64');
const content=Buffer.concat([Buffer.from('SQLite format 3\0'),randomBytes(2048)]);

test('BS02 usa RSA-OAEP-SHA256 + AES-256-GCM, sem expor plaintext',()=>{
 const encrypted=encryptBackupBytes(content,{rsaPublicKey:keys.publicKey});
 assert.equal(encrypted.format,'BS02');
 assert.equal(encrypted.bytes.subarray(0,4).toString(),'BS02');
 assert.equal(encrypted.keyId.length,64);
 assert.equal(encrypted.bytes.includes(content.subarray(0,16)),false);
 const decrypted=decryptBackupBytes(encrypted.bytes,{
  rsaPrivateKey:keys.privateKey,rsaPassphrase
 });
 assert.deepEqual(decrypted,content);
 const second=encryptBackupBytes(content,{rsaPublicKey:keys.publicKey});
 assert.notDeepEqual(second.bytes,encrypted.bytes,'Cada backup recebe chave e nonce distintos.');
});

test('BS02 falha fechado quando chave errada, privada ausente ou dados adulterados',()=>{
 const encrypted=encryptBackupBytes(content,{rsaPublicKey:keys.publicKey}).bytes;
 assert.throws(()=>decryptBackupBytes(encrypted,{}),/chave privada RSA/i);
 assert.throws(()=>decryptBackupBytes(encrypted,{
  rsaPrivateKey:keys.privateKey,rsaPassphrase:'senha incorreta'
 }));
 const modifiedTag=Buffer.from(encrypted);
 modifiedTag[modifiedTag.length-1]^=1;
 assert.throws(()=>decryptBackupBytes(modifiedTag,{
  rsaPrivateKey:keys.privateKey,rsaPassphrase
 }));
 const header=Buffer.from(encrypted);
 header[10]^=1;
 assert.throws(()=>decryptBackupBytes(header,{
  rsaPrivateKey:keys.privateKey,rsaPassphrase
 }));
 const damaged=Buffer.from(encrypted);
 damaged[damaged.length-20]^=1;
 assert.throws(()=>decryptBackupBytes(damaged,{
  rsaPrivateKey:keys.privateKey,rsaPassphrase
 }));
});

test('BS01 legado continua recuperável com a chave AES anterior',()=>{
 const original=encryptBackupBytes(content,{legacyKeyBase64:legacyKey});
 assert.equal(original.format,'BS01');
 assert.deepEqual(decryptBackupBytes(original.bytes,{legacyKeyBase64:legacyKey}),content);
 assert.throws(()=>decryptBackupBytes(original.bytes,{legacyKeyBase64:randomBytes(32).toString('base64')}));
});

test('Rejeita RSA insuficiente, PEM inválido e configuração sem chave',()=>{
 const small=generateKeyPairSync('rsa',{modulusLength:2048,
  publicKeyEncoding:{format:'pem',type:'spki'},
  privateKeyEncoding:{format:'pem',type:'pkcs8'}
 });
 assert.throws(()=>validateRsaPublicKey(small.publicKey),/3072/);
 assert.throws(()=>validateRsaPublicKey('texto'),/chave pública RSA/);
 assert.throws(()=>encryptBackupBytes(content,{}),/Chave AES anterior inválida/);
});

test('Backup BS02 do SQLite real é restaurável e migra sem apagar arquivos BS01',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'realiza-rsa-test-'));
 let store;
 try{
  store=await createLocalStore(join(dir,'data'));
  store.record({event_code:'check_in'},'web');
  const rsaFile=await encryptedBackup(store,join(dir,'backup'),'',{rsaPublicKey:keys.publicKey});
  assert.ok(rsaFile.endsWith('.sqlite.rsa-aes'));
  const bs02=await readFile(rsaFile);
  const plain=decryptBackupBytes(bs02,{rsaPrivateKey:keys.privateKey,rsaPassphrase});
  assert.equal(plain.subarray(0,16).toString(),'SQLite format 3\0');
  assert.ok(plain.length>1024);
  const oldFile=await encryptedBackup(store,join(dir,'backup'),legacyKey);
  assert.ok(oldFile.endsWith('.sqlite.aes'));
  assert.deepEqual(decryptBackupBytes(await readFile(oldFile),{legacyKeyBase64:legacyKey}).subarray(0,16),
   Buffer.from('SQLite format 3\0'));
  assert.equal(await pruneBackups(join(dir,'backup'),14),2);
 }finally{
  if(store)store.close();
  await rm(dir,{recursive:true,force:true});
 }
});
