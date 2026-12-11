/**
 * Offline-only recovery; writes to a new destination (flag wx).
 * Supports BS01 (AES), BS02 (RSA) and BS03 (hybrid RSA+ML-KEM-768).
 */
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {dirname,resolve} from 'node:path';
import {decryptBackupBytes} from './backup-crypto.mjs';

const input=process.env.BACKSTAGE_RESTORE_SOURCE;
const output=process.env.BACKSTAGE_RESTORE_TARGET;
if(!input||!output)throw Error('Configure BACKSTAGE_RESTORE_SOURCE e BACKSTAGE_RESTORE_TARGET.');
if(resolve(input)===resolve(output))throw Error('A restauração deve usar um novo arquivo de destino.');
const encrypted=await readFile(resolve(input));
let rsaPrivateKey;
let mlKemPrivateKey;
if(process.env.BACKSTAGE_RSA_PRIVATE_KEY_FILE){
 rsaPrivateKey=await readFile(resolve(process.env.BACKSTAGE_RSA_PRIVATE_KEY_FILE),'utf8');
}
if(process.env.BACKSTAGE_MLKEM_PRIVATE_KEY_FILE){
 mlKemPrivateKey=await readFile(resolve(process.env.BACKSTAGE_MLKEM_PRIVATE_KEY_FILE),'utf8');
}
const plain=decryptBackupBytes(encrypted,{
 rsaPrivateKey,rsaPassphrase:process.env.BACKSTAGE_RSA_KEY_PASSPHRASE,
 mlKemPrivateKey,mlKemPassphrase:process.env.BACKSTAGE_MLKEM_KEY_PASSPHRASE,
 legacyKeyBase64:process.env.BACKSTAGE_BACKUP_KEY
});
if(plain.subarray(0,16).toString('ascii')!=='SQLite format 3\u0000')
 throw Error('Os dados restaurados não são um arquivo SQLite válido.');
await mkdir(dirname(resolve(output)),{recursive:true,mode:0o700});
await writeFile(resolve(output),plain,{flag:'wx',mode:0o600});
plain.fill(0);
console.log('Backup restaurado em NOVO arquivo: '+resolve(output));
console.log('Não substitua o banco em execução. Verifique integridade/versão num ambiente isolado.');
