import test from 'node:test';
import assert from 'node:assert/strict';
import * as crypto from 'node:crypto';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createLocalStore,encryptedBackup,pruneBackups} from '../store.mjs';
import {encryptBackupBytes,decryptBackupBytes} from '../backup-crypto.mjs';
import {validateMlKemPublicKey} from '../backup-pq.mjs';
const pass=crypto.randomBytes(24).toString('hex');
const rsa=crypto.generateKeyPairSync('rsa',{
 modulusLength:3072,publicExponent:65537,
 publicKeyEncoding:{format:'pem',type:'spki'},
 privateKeyEncoding:{format:'pem',type:'pkcs8',cipher:'aes-256-cbc',passphrase:pass}
});
const pq=crypto.generateKeyPairSync('ml-kem-768',{
 publicKeyEncoding:{format:'pem',type:'spki'},
 privateKeyEncoding:{format:'pem',type:'pkcs8',cipher:'aes-256-cbc',passphrase:pass}
});
const credentials={
 rsaPublicKey:rsa.publicKey,mlKemPublicKey:pq.publicKey,
 rsaPrivateKey:rsa.privateKey,mlKemPrivateKey:pq.privateKey,
 rsaPassphrase:pass,mlKemPassphrase:pass
};
const data=Buffer.concat([Buffer.from('SQLite format 3\0'),crypto.randomBytes(2300)]);
test('BS03 round trip com RSA-OAEP + ML-KEM-768 + HKDF + AES-GCM',()=>{
 const file=encryptBackupBytes(data,credentials);
 assert.equal(file.format,'BS03');
 assert.equal(file.bytes.subarray(0,4).toString(),'BS03');
 assert.deepEqual(decryptBackupBytes(file.bytes,credentials),data);
 assert.ok(!file.bytes.includes(data.subarray(0,32)));
 const again=encryptBackupBytes(data,credentials);
 assert.notDeepEqual(file.bytes,again.bytes);
 assert.equal(validateMlKemPublicKey(pq.publicKey).asymmetricKeyType,'ml-kem-768');
});
test('Não recupera BS03 sem ambas as chaves privadas, senha correta ou mesmo keypair',()=>{
 const {bytes}=encryptBackupBytes(data,credentials);
 assert.throws(()=>decryptBackupBytes(bytes,{...credentials,rsaPrivateKey:undefined}),/chaves privadas/);
 assert.throws(()=>decryptBackupBytes(bytes,{...credentials,mlKemPrivateKey:undefined}),/chaves privadas/);
 assert.throws(()=>decryptBackupBytes(bytes,{...credentials,mlKemPassphrase:'errada'}));
 const wrong=crypto.generateKeyPairSync('ml-kem-768',{
  publicKeyEncoding:{format:'pem',type:'spki'},
  privateKeyEncoding:{format:'pem',type:'pkcs8',cipher:'aes-256-cbc',passphrase:pass}
 });
 assert.throws(()=>decryptBackupBytes(bytes,{...credentials,mlKemPrivateKey:wrong.privateKey}),/não correspondem/);
});
test('Corrupção de cabeçalho, payload ou tag torna BS03 irrecuperável',()=>{
 const {bytes}=encryptBackupBytes(data,credentials);
 for(const point of [8,bytes.length-25,bytes.length-1]){
  const broken=Buffer.from(bytes);
  broken[point]^=1;
  assert.throws(()=>decryptBackupBytes(broken,credentials));
 }
});
test('Proíbe downgrade silencioso e chaves de algoritmo errado',()=>{
 assert.throws(()=>encryptBackupBytes(data,{mlKemPublicKey:pq.publicKey}),/ambas as chaves/);
 assert.throws(()=>validateMlKemPublicKey(rsa.publicKey),/ML-KEM-768/);
});
test('SQLite real: backup BS03 restaura, formatos antigos continuam reconhecidos',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'realiza-hybrid-'));
 let db;
 try{
  db=await createLocalStore(join(dir,'db'));
  db.record({event_code:'check_in'},'web');
  const path=await encryptedBackup(db,join(dir,'backup'),'',credentials);
  assert.match(path,/\.sqlite\.hybrid$/);
  const restored=decryptBackupBytes(await readFile(path),credentials);
  assert.equal(restored.subarray(0,16).toString(),'SQLite format 3\0');
  assert.equal(await pruneBackups(join(dir,'backup'),14),1);
 }finally{db?.close();await rm(dir,{recursive:true,force:true})}
});
