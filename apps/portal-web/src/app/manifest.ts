import type { MetadataRoute } from 'next';

/** Manifesto do PWA (fase 13, entrega 7). */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Portal do Contratado · NexContratos',
    short_name: 'Portal Contratado',
    description: 'Área da contratada para acompanhar os contratos com o órgão público',
    lang: 'pt-BR',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#ffffff',
    theme_color: '#0B1F2A',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
      {
        src: '/icons/icon-maskable-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ],
  };
}
