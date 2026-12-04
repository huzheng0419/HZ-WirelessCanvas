(() => {
  const retryKey = '__hz_frontend';
  const loadError = /dynamically imported module|importing a module script failed|failed to load module script|unable to preload css/i;
  let checking = false;

  function documentEntry(page, base) {
    const script = page.querySelector('script[type="module"][src]');
    if (!script) return null;
    const url = new URL(script.getAttribute('src'), base);
    return url.origin === window.location.origin && /^\/assets\/[^/]+\.js$/.test(url.pathname) ? url.pathname : null;
  }

  async function recoverStartup() {
    if (checking || document.querySelector('.react-flow')) return;
    const current = documentEntry(document, window.location.href);
    if (!current) return;
    checking = true;
    try {
      const url = new URL(window.location.href);
      const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(3000) });
      if (!response.ok) return;
      const latest = documentEntry(new DOMParser().parseFromString(await response.text(), 'text/html'), url);
      if (!latest || latest === current || latest === url.searchParams.get(retryKey) || document.querySelector('.react-flow')) return;
      url.searchParams.set(retryKey, latest);
      window.location.replace(url.href);
    } catch {
      // Keep the current error visible if the local service is unavailable.
    } finally {
      checking = false;
    }
  }

  window.addEventListener('vite:preloadError', (event) => {
    if (loadError.test(event.payload?.message || '')) void recoverStartup();
  });

  window.addEventListener('error', (event) => {
    const asset = event.target;
    const source = asset?.tagName === 'SCRIPT' && asset.type === 'module' ? asset.src
      : asset?.tagName === 'LINK' && ['stylesheet', 'modulepreload'].includes(asset.rel) ? asset.href : '';
    if (source?.startsWith(`${window.location.origin}/assets/`)) void recoverStartup();
  }, true);
})();
