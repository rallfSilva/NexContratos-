import { serviceWorkerResponse, serviceWorkerSource } from '@nexmind/ui';

export const dynamic = 'force-static';

/** Service worker: guarda só a casca e a página "sem conexão" (nenhum dado). */
export function GET(): Response {
  return serviceWorkerResponse(
    serviceWorkerSource({
      version: process.env.NEXT_PUBLIC_APP_VERSION ?? 'dev',
      offlinePath: '/offline',
      precache: [
        '/manifest.webmanifest',
        '/icons/icon-192.png',
        '/icons/icon-512.png',
        '/icons/apple-touch-icon.png',
      ],
    }),
  );
}
