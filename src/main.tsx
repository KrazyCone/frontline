import { createRoot } from 'react-dom/client';
import App from './App';
import 'maplibre-gl/dist/maplibre-gl.css';
import './styles.css';

createRoot(document.getElementById('root')!).render(<App />);

// Service worker: shows phone notifications when the app is closed and opens the app when one is tapped.
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch((e) => console.warn('service worker:', e));
}

// A phone home-screen app can keep an old build open for days. Check for a newer build when the app
// becomes visible and every few minutes, then reload once so new labels and fixes appear.
const entry = document.querySelector<HTMLScriptElement>('script[type="module"][src]')?.getAttribute('src');
if (import.meta.env.PROD && entry) {
  let checking = false;
  const checkBuild = async () => {
    if (checking) return;
    checking = true;
    try {
      const html = await (await fetch(`/?build=${Date.now()}`, { cache: 'no-store' })).text();
      const next = /src="(\/assets\/index-[^"]+\.js)"/.exec(html)?.[1];
      if (next && next !== entry) location.reload();
    } catch { /* offline: try again on the next check */ } finally { checking = false; }
  };
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void checkBuild(); });
  setInterval(() => { if (document.visibilityState === 'visible') void checkBuild(); }, 5 * 60e3);
}
