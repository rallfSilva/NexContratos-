import type { Metadata, Viewport } from 'next';
import { Inter } from 'next/font/google';
import { themeInitScript } from '@nexmind/ui';
import { PwaClient } from '@nexmind/ui/next';
import './globals.css';

const inter = Inter({ subsets: ['latin'], variable: '--font-inter', display: 'swap' });

export const metadata: Metadata = {
  title: 'Portal do Contratado · NexContratos',
  description: 'Área da contratada para acompanhar os contratos com o órgão público',
  applicationName: 'Portal Contratado',
  icons: { apple: '/icons/apple-touch-icon.png' },
};

export const viewport: Viewport = { themeColor: '#0B1F2A', width: 'device-width', initialScale: 1 };

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="pt-BR" className={inter.variable} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body className="min-h-screen bg-brand-ice/40 dark:bg-canvas text-fg antialiased [--font-sans:var(--font-inter)]">
        {children}
        <PwaClient enabled={process.env.NODE_ENV === 'production'} />
      </body>
    </html>
  );
}
