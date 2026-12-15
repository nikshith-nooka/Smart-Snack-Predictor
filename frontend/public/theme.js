// Apply the saved or system theme before first paint, so dark mode never flashes light.
// A file rather than an inline script, so the Content Security Policy can stay script-src 'self'.
try {
  var t = localStorage.getItem('ss.theme');
  var dark = t === 'dark' || (t !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.classList.toggle('dark', dark);
} catch (e) {}
