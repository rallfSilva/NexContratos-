import type { Metadata } from 'next';
import { Inter } from 'next/font/google';
import './globals.css';

const inter = Inter({ subsets: ['latin'], variable: '--font-inter', display: 'swap' });

export const metadata: Metadata = {
  title: 'NexContratos',
  description: 'Gestão inteligente de contratos públicos',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="pt-BR" className={inter.variable}>
      <body className="min-h-screen bg-brand-ice/40 text-slate-900 antialiased [--font-sans:var(--font-inter)]">
        {children}
      </body>
    </html>
  );
}
