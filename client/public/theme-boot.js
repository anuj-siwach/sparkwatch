// Applies the saved theme before first paint to avoid a flash. Kept external so the strict CSP (script-src 'self') allows it.
try {
  var m = localStorage.getItem('sw-theme') || 'system';
  var dark = m === 'dark' || (m === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
} catch (e) { /* storage blocked: keep the default theme */ }
