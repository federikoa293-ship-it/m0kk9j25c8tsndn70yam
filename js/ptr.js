// "Tira per aggiornare": trascinando verso il basso quando la pagina è già in
// cima, rilasciando la pagina torna allo stato iniziale (ricaricata), con tutte
// le ultime modifiche salvate. Si resta sulla stessa scheda e sotto-scheda.
//
// Non scatta: con un foglio/overlay aperto, durante una partita in corso nella
// scheda Gioco (lì il tavolo occupa lo schermo e un tiro involontario sarebbe
// fastidioso), sopra campi di testo, o se un contenitore sotto il dito non è
// in cima (si sta scorrendo una lista).
(function () {
  const SOGLIA = 70;        // px di trascinamento (dopo lo smorzamento) per aggiornare
  const KEY = 'mejik.ptr';
  const $ = s => document.querySelector(s);

  // --- ritorno alla stessa scheda dopo il ricaricamento ---
  try {
    const st = JSON.parse(sessionStorage.getItem(KEY) || 'null');
    sessionStorage.removeItem(KEY);
    if (st && st.view && st.view !== 'view-scan') {
      const t = $(`.tab[data-view="${st.view}"]`);
      if (t) t.click();
      if (st.sub) setTimeout(() => { const s = $(`.subtab[data-sub="${st.sub}"]`); if (s && !s.classList.contains('active')) s.click(); }, 50);
    }
  } catch (e) { /* niente da ripristinare */ }

  const ind = document.createElement('div');
  ind.className = 'ptr';
  ind.innerHTML = `${SM.ic('refresh')}<span class="ptr-t">Tira per aggiornare</span>`;
  document.body.appendChild(ind);
  const testo = ind.querySelector('.ptr-t');

  let startY = null, startX = 0, pull = 0, attivo = false;

  function inCima(el) {
    for (let n = el; n && n !== document.documentElement; n = n.parentElement) {
      if (n.scrollTop > 0) return false;
    }
    return true;
  }
  function bloccato(t) {
    if (document.querySelector('.lc-overlay.show, .dd.open, .sg-list:not([hidden]):not(:empty)')) return true;
    if (document.body.dataset.view === 'view-life' && document.querySelector('#view-life .lc-game')) return true;
    if (t.closest('input, textarea, select, .lc-b, [contenteditable]')) return true;
    return false;
  }
  function reset() {
    attivo = false; pull = 0;
    ind.classList.remove('on', 'ready');
    ind.style.transform = '';
  }

  document.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1 || bloccato(e.target) || !inCima(e.target)) { startY = null; return; }
    startY = e.touches[0].clientY; startX = e.touches[0].clientX; pull = 0; attivo = false;
  }, { passive: true });

  document.addEventListener('touchmove', (e) => {
    if (startY == null) return;
    const dy = e.touches[0].clientY - startY, dx = Math.abs(e.touches[0].clientX - startX);
    if (!attivo && (dy < 8 || dx > dy)) { if (dy < -4 || dx > 12) startY = null; return; }   // gesto orizzontale o verso l'alto
    attivo = true;
    pull = Math.min(Math.max(0, dy) * 0.5, 120);
    ind.classList.add('on');
    ind.classList.toggle('ready', pull >= SOGLIA);
    ind.style.transform = `translate(-50%, ${pull - 56}px)`;
    ind.querySelector('.ic').style.transform = `rotate(${pull * 3}deg)`;
    testo.textContent = pull >= SOGLIA ? 'Rilascia per aggiornare' : 'Tira per aggiornare';
  }, { passive: true });

  function fine() {
    if (startY == null) return;
    startY = null;
    if (attivo && pull >= SOGLIA) {
      ind.classList.add('go');
      testo.textContent = 'Aggiorno…';
      const sub = document.querySelector('.subtab.active');
      try { sessionStorage.setItem(KEY, JSON.stringify({ view: document.body.dataset.view, sub: sub ? sub.dataset.sub : '' })); } catch (e) { /* */ }
      setTimeout(() => location.reload(), 180);
    } else reset();
  }
  document.addEventListener('touchend', fine);
  document.addEventListener('touchcancel', () => { startY = null; reset(); });
})();
