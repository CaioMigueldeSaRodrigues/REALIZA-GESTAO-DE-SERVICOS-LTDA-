/**
 * Generate a private ML-KEM-768 key on a trusted OFFLINE computer.
 * Requires Node.js >= 24.7 with native ML-KEM support.
 */
import * as crypto from 'node:crypto';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve,join,sep} from 'node:path';
const output=process.env.BACKSTAGE_MLKEM_KEY_OUTPUT_DIR;
const passphrase=process.env.BACKSTAGE_MLKEM_KEY_PASSPHRASE||'';
if(!output)throw Error('Informe BACKSTAGE_MLKEM_KEY_OUTPUT_DIR fora do repositório.');
if(passphrase.length<24)throw Error('BACKSTAGE_MLKEM_KEY_PASSPHRASE precisa ter 24+ caracteres aleatórios.');
if(typeof crypto.encapsulate!=='function')throw Error('ML-KEM requer Node.js >= 24.7.0.');
const dest=resolve(output),cwd=resolve(process.cwd());
if(dest===cwd||dest.startsWith(cwd+sep))
 throw Error('As chaves ML-KEM devem ficar FORA do repositório.');
await mkdir(dest,{recursive:true,mode:0o700});
const {publicKey,privateKey}=crypto.generateKeyPairSync('ml-kem-768',{
 publicKeyEncoding:{format:'pem',type:'spki'},
 privateKeyEncoding:{format:'pem',type:'pkcs8',cipher:'aes-256-cbc',passphrase}
});
const pubPath=join(dest,'realiza-mlkem768-public.pem');
const priPath=join(dest,'realiza-mlkem768-private-encrypted.pem');
await writeFile(priPath,privateKey,{flag:'wx',mode:0o600});
await writeFile(pubPath,publicKey,{flag:'wx',mode:0o644});
const actual=crypto.createPublicKey(publicKey);
if(actual.asymmetricKeyType!=='ml-kem-768')throw Error('Chave gerada com algoritmo incorreto.');
const fingerprint=crypto.createHash('sha256')
 .update(actual.export({format:'der',type:'spki'})).digest('hex');
console.log('ML-KEM-768 gerado; fingerprint SHA-256:',fingerprint);
console.log('Pública para o Back Stage:',pubPath);
console.log('Privada para recuperação OFFLINE:',priPath);
console.log('A chave privada e sua senha nunca devem estar no servidor operacional.');
