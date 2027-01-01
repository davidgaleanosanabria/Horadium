// HORARIUM · Salvaguarda de arranque (script clásico, compatible con CSP 'self').
(function () {
  var root = document.documentElement;
  if (root) root.classList.add('js');
  try {
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      if (root) root.classList.add('reduce-motion');
    }
  } catch (e) {}

  // Red de seguridad: si el módulo principal tardara demasiado, el códice se abre igualmente.
  window.__horariumFailsafe = window.setTimeout(function () {
    var loader = document.getElementById('loader');
    if (loader) loader.style.display = 'none';
    if (document.documentElement) document.documentElement.classList.add('is-ready');
    if (document.body) document.body.classList.add('is-ready');
  }, 6500);
})();
