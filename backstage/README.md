# REALIZA — Back Stage operacional local (contingência)

## Objetivo
A **Hostinger não é ponto único de falha para a operação local**. Uma máquina
dedicada no pátio hospeda o Back Stage e o banco de dados local. Se a cloud
ou o link de internet cair, a equipe na **mesma rede interna** continua
acessando o Back Stage, consultando a programação previamente sincronizada
e registrando eventos mínimos de operação. Após recuperar conexão, os
eventos são transmitidos para o ERP na nuvem e ficam aguardando reconciliação.

**Não é failover completo do ERP**: propostas, pagamentos, notas fiscais, alterações
de ordens e dados confidenciais dos clientes NÃO são alterados offline. A
implementação exige homologação local antes de ser chamada de continuidade
operacional de produção.

## Topologia
```text
Android/Windows (LAN + HTTPS)
         |
         v
Gateway TLS / DNS local ---> Back Stage (Node, porta 4317, loopback)
                                  | SQLite WAL / outbox local
                                  | backup AES-256-GCM em volume separado
LoRaWAN dispositivo -> gateway local -> ChirpStack local
                                  |
                        ponte HTTP assinada (4318)
                                  |
                                  +--> evento mínimo / outbox
                                  |
Internet volta -------------------+--> POST assinado HTTPS
                                      API REALIZA (Vercel)
                                           |
                                      Supabase (log append-only)
```

Se Hostinger cair mas a conexão com Vercel/Supabase permanecer funcionando,
a sincronização ainda poderá ocorrer. Se **toda a internet** cair, o local
continua operacional via LAN; a nuvem não será acessível.
Para alcançar o Back Stage fora da LAN durante queda completa da internet
é preciso infraestrutura de rádio própria, enlace WAN alternativo ou
comunicação que cubra o local; LoRaWAN não transporta a interface web.

## Instalação no equipamento do pátio
1. Instale Node.js 22.16+ (recomendado LTS atual), mantenha o sistema atualizado,
   habilite **criptografia de disco**, relógio local confiável e nobreak.
2. Copie `backstage/.env.example` para `.env.backstage` na raiz.
3. Gere e configure três segredos DIFERENTES (operador, sincronização e backup).
   O backup usa chave de 32 bytes em base64. **Não enviar segredos por chat**.
4. Configure `BACKSTAGE_DATA_DIR` num disco confiável e
   `BACKSTAGE_BACKUP_DIR` em **outro meio físico**.
5. Execute:
   `node --env-file=.env.backstage backstage/server.mjs`.
6. Abra no próprio host `http://127.0.0.1:4317/` para teste de bancada.
   Para Android/Windows na LAN, use um **reverse proxy HTTPS** com certificado
   confiável e hostname resolvido pelo DNS local (ex.: backstage.realiza.interno),
   não exponha a porta Node à internet. A variável
   `BACKSTAGE_TRUSTED_TLS_PROXY` só deve ser definida se o proxy realmente
   controlar todas as conexões.
7. Crie serviço do sistema com reinício automático, monitoramento de disco,
   logs separados, verificação periódica de restauração e testes de apagão.

## Cloud (Vercel e Supabase)
- Aplique a migração
  `supabase/migrations/20261210190000_contingency_event_log.sql`
  (e a migração posterior de tolerância de janela de 30 dias).
- Configure na Vercel `CONTINGENCY_SYNC_KEY` com o MESMO valor do Back Stage.
- Mantenha `SUPABASE_SECRET_KEY` **somente na Vercel**, nunca na máquina local.
- Configure `BACKSTAGE_CLOUD_SYNC_URL` no equipamento local para
  `https://realiza-gestao-de-servicos-ltda.vercel.app/api/contingencia/sync`.
- A nuvem confirma eventos por UUID; duplicatas são ignoradas.
- A nuvem devolve apenas OS `programada`/`em_rota` resumidas, sem contato,
  nome, endereço completo, valores financeiros ou dados pessoais.
- O backup e o controle do fluxo local não dependem do Supabase para continuar.

## LoRaWAN: habilitação em campo
**Sem gateway/rádio ChirpStack instalados não há LoRaWAN ativo.**
1. Instale **network server ChirpStack no computador local** ou rede interna,
   com gateway LoRaWAN compatível e antena planejada para a cobertura da operação.
2. Cadastre os dispositivos no ChirpStack com suas chaves LoRaWAN e DevEUI.
   Não coloque chaves do rádio em documentos públicos nem no repositório.
3. Configure `BACKSTAGE_ALLOWED_DEVICE_IDS=lora-<deveui>` no Back Stage.
4. Adicione cada `device_id` na allowlist remota
   `contingency_devices` como `channel='lorawan'`, `active=true` usando
   administração segura no Supabase (nunca API pública).
5. Ative `BACKSTAGE_CHIRPSTACK_TOKEN` e `BACKSTAGE_GATEWAY_KEY` distintos,
   e execute: `node --env-file=.env.backstage backstage/lorawan-bridge.mjs`.
6. No ChirpStack HTTP Integration, defina o webhook local
   `http://127.0.0.1:4318/uplink` (se ambos executam no mesmo computador)
   com `Authorization: Bearer <BACKSTAGE_CHIRPSTACK_TOKEN>`.
   Se em hosts distintos, transporte protegido/TLS pela rede interna.
7. Payload aplicativo mínimo de **dois bytes**:
   primeiro byte 1 (versão); segundo 1 a 6 (check-in, chegada, atraso,
   ocorrência, pedido de contato, sinal restaurado). A sequência usa
   o contador de quadro do LoRaWAN (`fCnt`) entregue pelo ChirpStack.
   A mensagem é armazenada localmente e enviada quando a rede retornar.

**Nunca use rádio como prova de entrega ou confirmação financeira.**
Interrupções prolongadas, cobertura, desempenho, potência e regulamentação local
precisam de levantamento técnico, teste de alcance e homologação de dispositivos.

## Recuperação e backups
- SQLite em WAL (journal local), sincronização idempotente por UUID e sequência.
- Backup SQLite consistente criptografado com AES-256-GCM na inicialização,
  a cada 12 horas e sob demanda. Retenção das últimas 14 cópias criptografadas.
- Restauração gera um **novo arquivo** sem substituir o banco existente:
  `node --env-file=.env.backstage backstage/restore.mjs`
  com `BACKSTAGE_RESTORE_SOURCE` e `BACKSTAGE_RESTORE_TARGET`.
- Pratique restauração em equipamento secundário. Armazene cópia externa
  e a chave de backup **em locais distintos**. Mesmo NAS/disco não substitui
  uma cópia fora do local para incêndio/roubo/desastre.
- Se o relógio local estiver incorreto, a assinatura de sincronização poderá
  ser rejeitada; utilize NTP local/RTC e monitore deriva.
- Eventos offline com mais de 30 dias exigem tratamento de exceção com auditoria.

## Testes de continuidade
1. Internet e Hostinger disponíveis: abrir tela local, enviar evento e sincronizar.
2. Desconectar internet: abrir Back Stage via DNS LAN e registrar evento;
   `pending` cresce sem criar OS ou cobrança.
3. Desligar a conexão com a nuvem: backlog e snapshot permanecem disponíveis.
4. Restabelecer link: sincronizar, confirmar `pending=0` sem duplicatas no cloud.
5. Reiniciar servidor local: fila continua no SQLite.
6. Repetir mensagem LoRaWAN: mesma sequência não duplica.
7. Interromper energia em teste controlado usando nobreak; reabrir banco após retomada.
8. Restaurar backup criptografado em máquina de teste isolada.

**Limite atual de implantação:** código e testes automatizados não comprovam
hardware local, HTTPS LAN, ChirpStack, rádios, backups externos nem entrega na nuvem;
cada uma dessas integrações exige teste físico e configuração real.


## Criptografia RSA + AES (implantação recomendada)
- **BS02 — padrão novo:** cada backup tem uma chave AES-256-GCM exclusiva, aleatória;
  essa chave é encapsulada com **RSA-OAEP-SHA256** (mínimo RSA-3072; gerador RSA-4096).
  O cabeçalho, algoritmo, identificador da chave e dados são autenticados com GCM.
  Alterações no arquivo ou uma chave RSA errada impedem a restauração.
- **BS01 — legado:** o formato anterior AES-256-GCM continua restaurável
  usando a antiga `BACKSTAGE_BACKUP_KEY`. Não descarte a chave enquanto houver cópias BS01.
- **Sem fallback silencioso:** se o caminho da chave pública RSA for configurado,
  mas a chave estiver inválida, o Back Stage deve falhar ao iniciar;
  não é permitido voltar automaticamente para o formato anterior.
- **Chave privada fora da operação:** RSA não cifra o banco diretamente; a chave
  RSA privada serve somente para recuperar chaves AES dos backups BS02.
  Guarde-a cifrada com senha forte, isolada em cofre/armazenamento independente.

### Gerar as chaves no computador de recuperação (offline)
1. Fora do repositório, prepare um diretório de chaves com permissão restrita.
2. Defina `BACKSTAGE_RSA_KEY_OUTPUT_DIR` (caminho absoluto fora do repositório)
   e `BACKSTAGE_RSA_KEY_PASSPHRASE` (senha aleatória de 24+ caracteres).
3. Execute `node backstage/generate-rsa-keypair.mjs`.
4. **Copie exclusivamente `realiza-rsa-backup-public.pem`** para um diretório
   protegido do servidor local e configure `BACKSTAGE_RSA_PUBLIC_KEY_FILE`
   no `.env.backstage`.
5. Guarde `realiza-rsa-backup-private-encrypted.pem` em dois lugares seguros,
   separadamente do computador local e de sua senha; nunca use o GitHub,
   a Vercel nem e-mail como cofre de chaves.
6. Reinicie o Back Stage. O endpoint `/api/status` deve informar
   `backupEncryption: AES-256-GCM + RSA-OAEP-SHA256`.
   Execute um backup de teste e confirme extensão `.sqlite.rsa-aes`.

### Restaurar BS02 offline
1. Copie o arquivo `.sqlite.rsa-aes` para o computador de recuperação.
2. Configure na sessão isolada:
   `BACKSTAGE_RESTORE_SOURCE`, `BACKSTAGE_RESTORE_TARGET` (novo caminho),
   `BACKSTAGE_RSA_PRIVATE_KEY_FILE` e `BACKSTAGE_RSA_KEY_PASSPHRASE`.
3. Execute `node backstage/restore.mjs`; a recuperação **não substitui**
   o banco local em execução.
4. Valide o SQLite restaurado e o conteúdo esperado antes de qualquer troca;
   preserve o original e registre a operação.
5. Para um backup BS01, omita a chave RSA e informe
   `BACKSTAGE_BACKUP_KEY` antiga, de 32 bytes em base64.

**Limites importantes:** o SQLite ativo permanece sem criptografia de arquivo
no código atual. Use **criptografia integral do disco** (BitLocker/LUKS ou
equivalente), política de acesso, boot seguro, firewall e backups fora do local.
O arquivo SQLite temporário durante o backup requer disco criptografado.
AES/RSA não substituem controle de acesso, autenticação e TLS.

## Estratégia pós-quântica (PQC)
- NIST FIPS 203 padroniza **ML-KEM** (ex.: ML-KEM-768) para estabelecimento
  de chaves com resistência pós-quântica. O FIPS 204 define ML-DSA para
  assinaturas pós-quânticas.
- **RSA não é pós-quântico.** Não trate BS02 como protegido contra futuros
  computadores quânticos. AES-256 permanece uma escolha adequada para o
  ciframento simétrico.
- Planeje uma versão de envelope futura (ex.: BS03), com ML-KEM e um mecanismo
  de combinação híbrida formalmente especificado e auditado; não invente um
  algoritmo próprio de combinação de chaves.
- Node.js 24.7+ oferece primitivas nativas ML-KEM em `node:crypto`,
  mas a aplicação local ainda usa Node 22 para compatibilidade; exige testes,
  revisão de chaves, migração do arquivo e atualização do runtime.
- A prioridade para arquivos de retenção longa deve ser migrar a proteção
  assimétrica a um KEM pós-quântico sem perder suporte de restauração BS01/BS02.
- LoRaWAN já tem seu próprio mecanismo de autenticação e ciframento simétrico;
  payloads e recursos de rádio são pequenos, portanto a troca de chaves
  pós-quântica não deve ser introduzida diretamente em uplinks curtos sem
  uma arquitetura de dispositivo/gateway validada.

Referências: https://csrc.nist.gov/pubs/fips/203/final
e https://csrc.nist.gov/pubs/fips/204/final

## ML-KEM-768 implementado: formato híbrido BS03
- **Runtime local:** Node.js **24.7.0+** com `crypto.encapsulate()` e
  `crypto.decapsulate()`. O CI executa testes criptográficos na versão Node 24.
- **BS03:** encapsulamento NIST ML-KEM-768 (FIPS 203) e segredo RSA-OAEP-SHA256
  independente; ambos alimentam HKDF-SHA384 com salt e domínio BS03
  para derivar a chave AES-256-GCM exclusiva do backup.
- **Recuperação:** requer **as duas chaves privadas** protegidas offline.
  Não há recuperação usando apenas RSA ou apenas ML-KEM.
- **BS01/BS02:** permanecem legíveis; nenhum arquivo histórico é convertido
  silenciosamente. BS03 não retorna a BS02 se o ML-KEM falhar.

### Gerar ML-KEM e ativar BS03 (fora do repositório)
1. Instale Node 24.7+ em equipamento de geração de chaves **offline**.
2. Configure `BACKSTAGE_MLKEM_KEY_OUTPUT_DIR` com diretório fora do repositório
   e `BACKSTAGE_MLKEM_KEY_PASSPHRASE` com senha aleatória forte.
3. Execute `node backstage/generate-mlkem-keypair.mjs`.
4. Copie só `realiza-mlkem768-public.pem` para o computador do Back Stage,
   configure `BACKSTAGE_MLKEM_PUBLIC_KEY_FILE` e mantenha
   `BACKSTAGE_RSA_PUBLIC_KEY_FILE` configurado.
5. Reinicie o Back Stage e confira `backupFormat: "BS03"` em
   `/api/health` e o arquivo `.sqlite.hybrid` no armazenamento de backups.
6. Para restaurar, use computador offline com:
   `BACKSTAGE_RESTORE_SOURCE`, `BACKSTAGE_RESTORE_TARGET`,
   `BACKSTAGE_RSA_PRIVATE_KEY_FILE`, `BACKSTAGE_RSA_KEY_PASSPHRASE`,
   `BACKSTAGE_MLKEM_PRIVATE_KEY_FILE` e `BACKSTAGE_MLKEM_KEY_PASSPHRASE`.
   Execute `node backstage/restore.mjs` e valide a integridade do SQLite.

**Atenção:** o formato híbrido BS03 é uma composição de primitivas
criptográficas padronizadas, mas o *envelope inteiro* não é um protocolo
certificado ou auditado. Submeter a revisão de segurança independente antes
de usá-lo para proteger informações empresariais reais de alta sensibilidade.
A proteção pós-quântica aqui cobre os **backups locais**, não substitui
TLS no transporte, nem atualiza a criptografia de dispositivos LoRaWAN.
