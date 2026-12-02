import type { Metadata } from 'next';
import { Inter } from 'next/font/google';
import { themeInitScript } from '@nexmind/ui';
import './globals.css';

const inter = Inter({ subsets: ['latin'], variable: '--font-inter', display: 'swap' });

export const metadata: Metadata = {
  title: 'NexContratos',
  description: 'Gestão inteligente de contratos públicos',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="pt-BR" className={inter.variable} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body className="min-h-screen bg-canvas text-fg antialiased [--font-sans:var(--font-inter)]">
        {children}
      </body>
    </html>
  );
}
