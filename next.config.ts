import type {NextConfig} from 'next';
import withPWA, { runtimeCaching as defaultRuntimeCaching } from '@ducanh2912/next-pwa';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Número de versão gravado no bundle em tempo de build — serve pra conferir
// (rodapé do app) se o deploy no ar corresponde ao último commit enviado.
//
// Já tentamos pegar o hash do commit via `git rev-parse` no build, mas o
// Coolify não inclui a pasta .git no contexto de build (caiu sempre no
// fallback "dev", nunca mudava). Um arquivo versionado no próprio repo,
// bumpado manualmente a cada commit relevante, não depende de git estar
// disponível no ambiente de build.
let buildVersion = '?';
try {
  buildVersion = readFileSync(join(__dirname, 'BUILD_VERSION'), 'utf-8').trim();
} catch {
  // arquivo ausente — mantém '?'
}

const nextConfig: NextConfig = {
  reactStrictMode: true,
  env: {
    NEXT_PUBLIC_APP_VERSION: buildVersion,
  },
  eslint: {
    ignoreDuringBuilds: true,
  },
  typescript: {
    // Type check runs locally via `npx tsc --noEmit` before every push.
    // Skipping here avoids OOM kills on the VPS during the build step.
    ignoreBuildErrors: true,
  },
  // Allow access to remote image placeholder.
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'picsum.photos',
        port: '',
        pathname: '/**',
      },
      {
        protocol: 'https',
        hostname: 'lh3.googleusercontent.com',
        port: '',
        pathname: '/**',
      },
      {
        protocol: 'https',
        hostname: 'm.media-amazon.com',
        port: '',
        pathname: '/**',
      },
      {
        protocol: 'https',
        hostname: 'images-na.ssl-images-amazon.com',
        port: '',
        pathname: '/**',
      },
      {
        protocol: 'https',
        hostname: 'cdn.awsli.com.br',
        port: '',
        pathname: '/**',
      },
      {
        protocol: 'https',
        hostname: 'assets-pontodofogao.egondola.app',
        port: '',
        pathname: '/**',
      },
      {
        protocol: 'https',
        hostname: 'superkoch.com.br',
        port: '',
        pathname: '/**',
      },
      {
        protocol: 'https',
        hostname: 'i.pinimg.com',
        port: '',
        pathname: '/**',
      },
      {
        protocol: 'https',
        hostname: 'http2.mlstatic.com',
        port: '',
        pathname: '/**',
      },
      {
        protocol: 'https',
        hostname: 'images.unsplash.com',
        port: '',
        pathname: '/**',
      },
      {
        protocol: 'https',
        hostname: '**.gstatic.com',
        port: '',
        pathname: '/**',
      },
      {
        protocol: 'https',
        hostname: '**.googleusercontent.com',
        port: '',
        pathname: '/**',
      },
      {
        protocol: 'https',
        hostname: '**.mlstatic.com',
        port: '',
        pathname: '/**',
      },
      {
        protocol: 'https',
        hostname: '**.tcdn.com.br',
        port: '',
        pathname: '/**',
      },
      {
        protocol: 'https',
        hostname: '**.kabum.com.br',
        port: '',
        pathname: '/**',
      },
      {
        protocol: 'https',
        hostname: '**.casasbahia.com.br',
        port: '',
        pathname: '/**',
      },
      {
        protocol: 'https',
        hostname: '**.extra-imagens.com.br',
        port: '',
        pathname: '/**',
      },
      {
        protocol: 'https',
        hostname: '**.pontofrio-imagens.com.br',
        port: '',
        pathname: '/**',
      },
      {
        protocol: 'https',
        hostname: '**.mlcdn.com.br',
        port: '',
        pathname: '/**',
      },
      {
        protocol: 'https',
        hostname: '**.b2w.io',
        port: '',
        pathname: '/**',
      },
      {
        protocol: 'https',
        hostname: '**.magazineluiza.com.br',
        port: '',
        pathname: '/**',
      },
      {
        protocol: 'https',
        hostname: '**.americanas.com.br',
        port: '',
        pathname: '/**',
      },
      {
        protocol: 'https',
        hostname: '**.submarino.com.br',
        port: '',
        pathname: '/**',
      },
      {
        protocol: 'https',
        hostname: '**.shoptime.com.br',
        port: '',
        pathname: '/**',
      },
      {
        protocol: 'https',
        hostname: '**.fbitsstatic.net',
        port: '',
        pathname: '/**',
      },
      {
        protocol: 'https',
        hostname: '**.vteximg.com.br',
        port: '',
        pathname: '/**',
      },
      {
        protocol: 'https',
        hostname: '**.shoppub.com.br',
        port: '',
        pathname: '/**',
      },
      {
        protocol: 'https',
        hostname: '**.supabase.co',
        port: '',
        pathname: '/**',
      },
      {
        protocol: 'https',
        hostname: 'drive.google.com',
        port: '',
        pathname: '/**',
      },
    ],
  },
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          {key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains'},
          {key: 'X-Content-Type-Options', value: 'nosniff'},
          {key: 'X-Frame-Options', value: 'SAMEORIGIN'},
          {key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin'},
        ],
      },
    ];
  },
  output: 'standalone',
  transpilePackages: ['motion'],
  webpack: (config, {dev}) => {
    // HMR is disabled in AI Studio via DISABLE_HMR env var.
    // Do not modifyâfile watching is disabled to prevent flickering during agent edits.
    if (dev && process.env.DISABLE_HMR === 'true') {
      config.watchOptions = {
        ignored: /.*/,
      };
    }
    return config;
  },
};

export default withPWA({
  dest: 'public',
  disable: process.env.NODE_ENV === 'development',
  cacheOnFrontEndNav: true,
  aggressiveFrontEndNavCaching: true,
  reloadOnOnline: false,
  // A regra "dynamicStartUrl" (workaround de opaqueredirect pro cache da start-url) sai
  // do build referenciando um helper de transpilação (_async_to_generator) que nunca é
  // injetado no bundle do service worker — todo fetch de "/" lança "ReferenceError" no
  // SW. Desliga essa regra específica; não afeta o restante do PWA (offline, install...).
  dynamicStartUrl: false,
  // Não guarda "/" no cache do SW. Com dynamicStartUrl desligado, o next-pwa
  // precacheava "/" de forma estática na instalação do SW — que acontece sem
  // sessão, então o que ficava salvo era o HTML da tela de login (o middleware
  // redireciona "/" pro /login). Precache é cache-first, então todo acesso a "/"
  // depois do login recebia a tela de login do cache: "login voltando vazio"
  // em todos os dispositivos. "/" depende da sessão e precisa vir do servidor.
  cacheStartUrl: false,
  // Arquivos de public/ que não fazem parte do app (mockups de design, modelos,
  // testes) ficam fora do precache — eram ~280 downloads a cada instalação do SW.
  publicExcludes: ['!noprecache/**/*', '!mockup-*.html', '!label-templates/**/*', '!uploads/**/*', '!ref-*.png'],
  workboxOptions: {
    // Remove a regra padrão "apis" (NetworkFirst com cache) — respostas de /api
    // dependem de quem está logado e não podem ser servidas do cache (ex.:
    // aparelho compartilhado na loja mostrando dado de outro usuário). Sem regra,
    // as chamadas de /api vão sempre direto pra rede.
    //
    // A regra padrão "cross-origin" (NetworkFirst, cai pro cache se a rede passar de 10 s)
    // também pegava as leituras do Supabase (/rest, /auth, /realtime, /functions): numa rede
    // lenta o app recebia produtos/preços antigos do cache e "desfazia" alterações recentes.
    // Continua valendo para outros domínios (ex.: imagens do Storage); o Supabase vai sempre
    // direto pra rede. scripts/check-pwa.mjs confere isso no build.
    runtimeCaching: defaultRuntimeCaching
      .filter(entry => entry.options?.cacheName !== 'apis')
      .map(entry => entry.options?.cacheName === 'cross-origin'
        ? {
            ...entry,
            urlPattern: ({ sameOrigin, url }: { sameOrigin: boolean; url: URL }) =>
              !sameOrigin && !/^\/(rest|auth|realtime|functions|graphql)\//.test(url.pathname),
          }
        : entry),
  },
})(nextConfig);
