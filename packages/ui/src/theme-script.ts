/* Constantes do tema sem 'use client': podem ser importadas por componentes de servidor. */
export type ThemePreference = 'light' | 'dark' | 'system';
export const THEME_COOKIE = 'nx-theme';

/**
 * Script executado antes da pintura (colocar no <head>) para aplicar a classe `dark` sem piscar.
 * Lê a preferência do cookie; sem cookie, segue o sistema.
 */
export const themeInitScript = `(function(){try{var m=document.cookie.match(/(?:^|; )${THEME_COOKIE}=(light|dark|system)/);var p=m?m[1]:'system';var d=p==='dark'||(p==='system'&&matchMedia('(prefers-color-scheme: dark)').matches);document.documentElement.classList.toggle('dark',d);}catch(e){}})();`;
