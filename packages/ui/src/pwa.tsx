'use client';

import { useEffect, useState } from 'react';

interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

declare global {
  interface Window {
    __nxInstallPrompt?: InstallPromptEvent | null;
  }
}

const INSTALL_EVENT = 'nx-install-available';

/**
 * Registra o service worker e avisa quando há versão nova (fase 13, entrega 7). Não promete
 * funcionamento sem conexão: o app só mostra a página "sem conexão" quando a rede cai.
 */
export function PwaClient({ enabled = true }: { enabled?: boolean }) {
  const [waiting, setWaiting] = useState<ServiceWorker | null>(null);

  useEffect(() => {
    const onPrompt = (e: Event) => {
      e.preventDefault();
      window.__nxInstallPrompt = e as InstallPromptEvent;
      window.dispatchEvent(new Event(INSTALL_EVENT));
    };
    window.addEventListener('beforeinstallprompt', onPrompt);
    if (!enabled || !('serviceWorker' in navigator)) {
      return () => window.removeEventListener('beforeinstallprompt', onPrompt);
    }
    let reloading = false;
    // Na primeira instalação o worker assume a página sem recarregar; só a atualização recarrega.
    const hadController = Boolean(navigator.serviceWorker.controller);
    const onController = () => {
      if (reloading || !hadController) return;
      reloading = true;
      window.location.reload();
    };
    navigator.serviceWorker.addEventListener('controllerchange', onController);
    navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .then((reg) => {
        const track = (sw: ServiceWorker | null) => {
          if (!sw) return;
          sw.addEventListener('statechange', () => {
            if (sw.state === 'installed' && navigator.serviceWorker.controller) setWaiting(sw);
          });
        };
        if (reg.waiting && navigator.serviceWorker.controller) setWaiting(reg.waiting);
        track(reg.installing);
        reg.addEventListener('updatefound', () => track(reg.installing));
      })
      .catch(() => undefined);
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      navigator.serviceWorker.removeEventListener('controllerchange', onController);
    };
  }, [enabled]);

  if (!waiting) return null;
  return (
    <div
      role="status"
      className="fixed inset-x-3 bottom-3 z-50 mx-auto flex max-w-md items-center justify-between gap-3 rounded-lg border border-line bg-surface p-3 text-sm shadow-lg"
      data-testid="pwa-update"
    >
      <span>Há uma versão nova do sistema.</span>
      <button
        type="button"
        className="rounded-lg bg-primary px-3 py-1.5 font-medium text-primary-fg"
        onClick={() => waiting.postMessage('SKIP_WAITING')}
      >
        Atualizar
      </button>
    </div>
  );
}

/** Instalação no aparelho: botão quando o navegador oferece e instruções quando não. */
export function InstallApp({ appName, version }: { appName: string; version: string }) {
  const [canPrompt, setCanPrompt] = useState(false);
  const [installed, setInstalled] = useState(false);

  useEffect(() => {
    const sync = () => setCanPrompt(Boolean(window.__nxInstallPrompt));
    sync();
    setInstalled(window.matchMedia('(display-mode: standalone)').matches);
    window.addEventListener(INSTALL_EVENT, sync);
    const onInstalled = () => setInstalled(true);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener(INSTALL_EVENT, sync);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const install = async () => {
    const p = window.__nxInstallPrompt;
    if (!p) return;
    await p.prompt();
    const choice = await p.userChoice;
    window.__nxInstallPrompt = null;
    setCanPrompt(false);
    if (choice.outcome === 'accepted') setInstalled(true);
  };

  return (
    <div className="space-y-4 text-sm">
      {installed ? (
        <p className="font-medium text-ok-fg">O {appName} já está instalado neste aparelho.</p>
      ) : canPrompt ? (
        <button
          type="button"
          onClick={install}
          className="rounded-lg bg-primary px-4 py-2 font-medium text-primary-fg"
        >
          Instalar o {appName}
        </button>
      ) : (
        <div className="space-y-2 text-fg-muted">
          <p>Se o botão de instalar não aparecer, use o menu do navegador:</p>
          <ul className="list-disc space-y-1 pl-5">
            <li>Android (Chrome): menu ⋮ e “Instalar app” ou “Adicionar à tela inicial”.</li>
            <li>iPhone e iPad (Safari): botão Compartilhar e “Adicionar à Tela de Início”.</li>
            <li>Computador (Chrome ou Edge): ícone de instalar na barra de endereço.</li>
          </ul>
        </div>
      )}
      <p className="text-xs text-fg-subtle">
        O app instalado abre o mesmo sistema, sempre com conexão. Sem internet, aparece só a página
        “sem conexão”: nenhum dado fica guardado no aparelho. Versão {version}.
      </p>
    </div>
  );
}
