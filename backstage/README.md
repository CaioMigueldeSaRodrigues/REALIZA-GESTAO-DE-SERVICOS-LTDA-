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
