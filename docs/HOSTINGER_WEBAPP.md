# REALIZA — publicação como Aplicativo Web na Hostinger

## Projeto
- Repositório: `CaioMigueldeSaRodrigues/REALIZA-GESTAO-DE-SERVICOS-LTDA-`, branch `main`.
- Aplicação: **Next.js 16**, React 19 e TypeScript; backend por rotas Next.js,
  autenticação e PostgreSQL no Supabase.
- **Não é um site estático**. É necessário um plano Hostinger **Business ou Cloud**
  com suporte a Node.js para hospedagem web; confirmar elegibilidade da assinatura.
- Recomenda-se **Node.js 24** para manter compatibilidade com os recursos
  criptográficos ML-KEM do Back Stage local, embora o servidor de aplicação web
  não execute o Back Stage. O app Next.js requer a versão suportada pelo framework.

## Antes de criar ou sobrescrever o site
1. No Hostinger Connector, listar as hospedagens/sites e confirmar a conta e o destino
   exato. **Não sobrescrever outro site**, não trocar DNS nem contratar plano sem autorização.
2. Preferir domínio/subdomínio de homologação, sem substituir a aplicação atual na Vercel.
3. Verificar que o plano suporta **aplicativos Node.js**.
4. Ligar uma instalação GitHub no hPanel (Website → Gerenciar → Advanced → Git)
   caso não exista; autorizar acesso ao repositório.
5. Selecionar `main`, diretório `./`, framework **Next.js**. Habilitar
   publicação automática após o primeiro build validado.

## Deploy do aplicativo
- Usar **Node.js application** (`hosting_nodejs_start-build` com source_type
  `git`) no Hostinger Connector, não o método de arquivos estáticos.
- `package.json` já contém `build: next build` e `start: next start`.
- `next.config.ts` usa `output: 'standalone'`; conferir detecção e comando
  de execução do Next.js na Hostinger. Se o painel exigir executável
  standalone, o servidor é `.next/standalone/server.js` e o deploy deve
  disponibilizar também `.next/static` e `public`.
- `backstage/` contém o serviço de **contingência local**, que **não deve
  ser iniciado no servidor Hostinger**. Ele continua independente no computador
  operacional da REALIZA.
- Publicar inicialmente em HTTPS e conferir log de build, processo Node e rede.

## Variáveis de ambiente (hPanel → Node.js → Environment Variables)
Configuração **obrigatória**, com os valores reais preenchidos dentro da Hostinger:
```text
NEXT_PUBLIC_SUPABASE_URL=https://xogsqotomyvxgtippuzc.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=(chave pública do projeto Supabase)
NEXT_PUBLIC_SITE_URL=https://SEU-DOMINIO-REAL-NA-HOSTINGER
SUPABASE_SECRET_KEY=(chave secreta, SOMENTE no servidor)
```
Variáveis opcionais conforme integração habilitada:
`AI_BASE_URL`, `AI_API_KEY`, `AI_MODEL`, `AI_EMBED_MODEL`,
`CONTINGENCY_SYNC_KEY`, `MP_ACCESS_TOKEN`, `MP_WEBHOOK_SECRET`,
`GOOGLE_BIGQUERY_* `, `TURNSTILE_SECRET_KEY`, `NEXT_PUBLIC_TURNSTILE_SITE_KEY`.

**Segurança:** não enviar nem salvar segredos no chat, GitHub, código do
cliente ou em variáveis prefixadas `NEXT_PUBLIC_` (exceto URL/chave pública).
O comando Hostinger para substituir as variáveis remove as antigas que não
forem incluídas; primeiro consultar todas as chaves existentes e preservar
os valores pelo painel.

## Supabase Auth e URLs
Após conhecer o domínio efetivo, configurar **Authentication → URL Configuration**:
- **Site URL:** URL HTTPS definitiva da Hostinger, quando o domínio virar principal.
- **Redirect URLs:** incluir `https://DOMINIO/painel`,
  `https://DOMINIO/recuperar` e `https://DOMINIO/login`.
- Durante migração/homologação, preservar também as Redirect URLs atuais
  da Vercel, até concluir a transição.
- As funções de confirmação/reenvio e recuperação de senha usam a variável
  `NEXT_PUBLIC_SITE_URL` **fixada no build**; reconstruir o app se a URL mudar.
- Confirmar o template de e-mail do Supabase e sua configuração SMTP.
- Criar contas de teste, confirmar e-mail e verificar que apenas o proprietário
  vê o ERP completo; visitantes continuam limitados à demonstração.

## Validação após deploy
1. `https://DOMINIO/api/health` responde JSON com `status: "ok"` e
   `supabase.urlConfigured=true`, `publishableKeyConfigured=true`.
2. A página inicial e `/login` carregam sem erros no desktop e no celular.
3. Confirmar e-mail e recuperar senha: URLs sempre no domínio configurado.
4. Conta demo: apenas operacional, financeiro e DRE com dados fictícios.
5. Conta titular: painel completo, RAG e operação; verificar RLS no Supabase.
6. Não executar cobrança real, alteração de OS ou upload de contratos reais
   durante validação visual sem controles verificados.
7. Testar queda simulada do Hostinger e funcionamento do Back Stage na rede local.

## Estado da conexão
Este documento **não comprova uma publicação na Hostinger**. O site real
e as credenciais da conta devem ser consultados pelo Hostinger Connector
antes do deploy e verificados novamente após a publicação.

### Como habilitar o Connector
No ChatGPT (ou no agente de desenvolvimento), conecte o servidor MCP
Hostinger `https://mcp.hostinger.com` e autorize o acesso à conta via login
no navegador. Não envie tokens de API em mensagens.
