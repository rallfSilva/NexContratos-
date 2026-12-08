import type { Metadata } from 'next';
import { Inter } from 'next/font/google';
import { themeInitScript } from '@nexmind/ui';
import './globals.css';

const inter = Inter({ subsets: ['latin'], variable: '--font-inter', display: 'swap' });

export const metadata: Metadata = {
  title: 'Portal do Contratado · NexContratos',
  description: 'Área da contratada para acompanhar os contratos com o órgão público',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="pt-BR" className={inter.variable} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body className="min-h-screen bg-brand-ice/40 dark:bg-canvas text-fg antialiased [--font-sans:var(--font-inter)]">
        {children}
      </body>
    </html>
  );
}
