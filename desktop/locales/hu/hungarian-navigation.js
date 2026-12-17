(function () {
  if (document.documentElement.lang !== 'hu') return;
  document.addEventListener('click', function (event) {
    var target = event.target instanceof Element ? event.target.closest('#back-to-tools') : null;
    if (!target) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    window.location.assign('/hu/');
  }, true);
})();
