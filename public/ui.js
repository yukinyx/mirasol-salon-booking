// Shared page effects: button ripples and the animated Book / Staff switch.
(() => {
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Ripple from the point where a button is pressed.
  document.addEventListener('pointerdown', (e) => {
    const btn = e.target.closest('button');
    if (!btn || btn.disabled || reduceMotion) return;
    const rect = btn.getBoundingClientRect();
    const size = Math.max(rect.width, rect.height);
    const dot = document.createElement('span');
    dot.className = 'ripple';
    dot.style.width = dot.style.height = size + 'px';
    dot.style.left = e.clientX - rect.left - size / 2 + 'px';
    dot.style.top = e.clientY - rect.top - size / 2 + 'px';
    btn.appendChild(dot);
    dot.addEventListener('animationend', () => dot.remove());
  });

  // Slide the pill to the other side, fade the page out, then go.
  const sw = document.querySelector('.switch');
  if (sw) {
    sw.addEventListener('click', (e) => {
      const link = e.target.closest('a');
      if (!link || link.classList.contains('active') || e.ctrlKey || e.metaKey || e.shiftKey) return;
      e.preventDefault();
      sw.dataset.on = link.dataset.page;
      sw.querySelectorAll('a').forEach((a) => a.classList.toggle('active', a === link));
      if (reduceMotion) return void (location.href = link.href);
      setTimeout(() => document.body.classList.add('leaving'), 250);
      setTimeout(() => { location.href = link.href; }, 560);
    });
  }

  // Coming back with the browser's back button can restore a faded-out page.
  window.addEventListener('pageshow', (e) => {
    if (!e.persisted) return;
    document.body.classList.remove('leaving');
    if (sw) {
      const current = sw.dataset.home;
      sw.dataset.on = current;
      sw.querySelectorAll('a').forEach((a) => a.classList.toggle('active', a.dataset.page === current));
    }
  });
})();
