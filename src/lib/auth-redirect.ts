/**
 * Redirecionamento de autenticação para o domínio oficial da REALIZA.
 * Não usar window.location.origin para links de e-mail enviados a terceiros:
 * domínios de preview ou configurações antigas podem apontar para localhost.
 *
 * Ao trocar o domínio oficial, configure NEXT_PUBLIC_SITE_URL no build e
 * Site URL / Redirect URLs no Supabase Auth.
 */
// NEXT_PUBLIC_SITE_URL é embutida no build Next.js; defina o domínio do aplicativo
// no Hostinger ANTES de construir. Fallback mantém a implantação existente na Vercel.
const configuredSiteUrl=process.env.NEXT_PUBLIC_SITE_URL;
export const REALIZA_SITE_URL=configuredSiteUrl?.startsWith('https://')
 ? configuredSiteUrl.replace(/\/+$/,'')
 : 'https://realiza-gestao-de-servicos-ltda.vercel.app';

export function authRedirectTo(path:'/painel'|'/recuperar'):string{
 const host=typeof window!=='undefined'?window.location.hostname:'';
 const isLocal=host==='localhost'||host==='127.0.0.1';
 const base=isLocal?window.location.origin:REALIZA_SITE_URL;
 return new URL(path,base).toString();
}
