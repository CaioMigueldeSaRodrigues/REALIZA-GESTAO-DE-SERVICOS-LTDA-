import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createDecipheriv} from 'node:crypto';
import {dirname,resolve} from 'node:path';

const input=process.env.BACKSTAGE_RESTORE_SOURCE;
const output=process.env.BACKSTAGE_RESTORE_TARGET;
const key=Buffer.from(process.env.BACKSTAGE_BACKUP_KEY||'','base64');
if(!input||!output||key.length!==32)throw Error('Configure BACKSTAGE_RESTORE_SOURCE, BACKSTAGE_RESTORE_TARGET e BACKSTAGE_BACKUP_KEY.');
const buffer=await readFile(resolve(input));
if(buffer.subarray(0,4).toString()!=='BS01'||buffer.length<50)throw Error('Arquivo não reconhecido.');
const iv=buffer.subarray(4,16),tag=buffer.subarray(16,32),ciphertext=buffer.subarray(32);
const cipher=createDecipheriv('aes-256-gcm',key,iv);
cipher.setAuthTag(tag);
const plain=Buffer.concat([cipher.update(ciphertext),cipher.final()]);
if(plain.subarray(0,16).toString()!=='SQLite format 3\u0000')throw Error('Backup inválido.');
await mkdir(dirname(resolve(output)),{recursive:true,mode:0o700});
await writeFile(resolve(output),plain,{flag:'wx',mode:0o600});
console.log('Cópia restaurada em '+resolve(output)+'. Pare a aplicação e valide antes de substituir o banco atual.');
