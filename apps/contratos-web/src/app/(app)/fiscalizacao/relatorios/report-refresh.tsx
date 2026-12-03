'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

/** Enquanto o PDF é gerado, recarrega a tela a cada poucos segundos (até 2 minutos). */
export function ReportRefresh() {
  const router = useRouter();
  useEffect(() => {
    let n = 0;
    const timer = setInterval(() => {
      n += 1;
      if (n > 40) clearInterval(timer);
      else router.refresh();
    }, 3000);
    return () => clearInterval(timer);
  }, [router]);
  return null;
}
