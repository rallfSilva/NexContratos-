import type { MetadataRoute } from 'next';

/** Manifesto do PWA (fase 13, entrega 7). */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'NexContratos',
    short_name: 'NexContratos',
    description: 'Gestão inteligente de contratos públicos',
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
