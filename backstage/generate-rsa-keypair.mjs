/**
 * Execute on a trusted OFFLINE computer.
 * Private key is encrypted at rest, never copied to the Back Stage or GitHub.
 */
import {generateKeyPairSync,createPublicKey,createHash} from 'node:crypto';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';

const output=process.env.BACKSTAGE_RSA_KEY_OUTPUT_DIR;
const passphrase=process.env.BACKSTAGE_RSA_KEY_PASSPHRASE||'';
if(!output)throw Error('Informe BACKSTAGE_RSA_KEY_OUTPUT_DIR (fora do repositório).');
if(passphrase.length<24)throw Error('BACKSTAGE_RSA_KEY_PASSPHRASE deve ter ao menos 24 caracteres gerados aleatoriamente.');
const dest=resolve(output);
if(dest===process.cwd()||dest.startsWith(process.cwd()+'/')||dest.startsWith(process.cwd()+'\\'))
 throw Error('Escolha um diretório fora do repositório para evitar vazamento de chaves.');
await mkdir(dest,{recursive:true,mode:0o700});
const {privateKey,publicKey}=generateKeyPairSync('rsa',{
 modulusLength:4096,publicExponent:0x10001,
 publicKeyEncoding:{format:'pem',type:'spki'},
 privateKeyEncoding:{format:'pem',type:'pkcs8',cipher:'aes-256-cbc',passphrase}
});
const privatePath=join(dest,'realiza-rsa-backup-private-encrypted.pem');
const publicPath=join(dest,'realiza-rsa-backup-public.pem');
await writeFile(privatePath,privateKey,{flag:'wx',mode:0o600});
await writeFile(publicPath,publicKey,{flag:'wx',mode:0o644});
const fingerprint=createHash('sha256')
 .update(createPublicKey(publicKey).export({format:'der',type:'spki'})).digest('hex');
console.log('Par RSA-4096 gerado. Somente a chave PÚBLICA deve ser copiada para o Back Stage.');
console.log('Public key:',publicPath);
console.log('Private key (OFFLINE):',privatePath);
console.log('Fingerprint SHA-256:',fingerprint);
console.log('Não publique o arquivo privado nem a senha; guarde cópias de recuperação em local separado.');
