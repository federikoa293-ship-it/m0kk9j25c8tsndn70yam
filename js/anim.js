// Animazioni dell'interfaccia.
//
// Due regole che valgono per tutto il file:
//  1. si anima solo `transform` e `opacity` (che la GPU compone da sola) —
//     mai `top`/`left`/`width`, che costringono il browser a rifare il layout
//     a ogni fotogramma. Unica eccezione: l'altezza dei pannelli a fisarmonica,
//     dove non c'e' alternativa e si tratta di un'animazione sola alla volta.
//  2. chi ha attivato "riduci animazioni" nelle impostazioni del telefono non
//     vede nulla muoversi: tutto resta istantaneo.
(function () {
  window.SM = window.SM || {};

  const ridotte = () => {
    try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; }
    catch { return false; }
  };

  // Durate: devono combaciare con le variabili CSS.
  const DUR = 220, DUR_FAST = 130;

  // Esegue `fn` DOPO che il browser ha disegnato il fotogramma corrente.
  // Serve a non far partire un lavoro pesante nello stesso frame in cui
  // inizia un'animazione: altrimenti l'animazione salta.
  function dopoIlDisegno(fn) {
    requestAnimationFrame(() => requestAnimationFrame(() => fn()));
  }

  // Spezza un lavoro lungo restituendo il controllo al browser, così la
  // schermata resta viva (barra di avanzamento compresa).
  function respira() {
    return new Promise(r => setTimeout(r, 0));
  }

  // Pannello a fisarmonica. Mantiene `hidden` come stato ufficiale (conta per
  // gli screen reader), animando l'altezza solo nel mezzo.
  function fisarmonica(panel, apri, fine) {
    if (!panel) return;
    if (ridotte()) { panel.hidden = !apri; if (fine) fine(); return; }

    const chiudi = () => {
      panel.style.transition = '';
      panel.style.height = '';
      panel.style.overflow = '';
      panel.style.opacity = '';
      if (fine) fine();
    };

    if (apri) {
      panel.hidden = false;
      const h = panel.scrollHeight;
      panel.style.overflow = 'hidden';
      panel.style.height = '0px';
      panel.style.opacity = '0';
      requestAnimationFrame(() => {
        panel.style.transition = `height ${DUR}ms cubic-bezier(.2,.7,.3,1), opacity ${DUR}ms ease`;
        panel.style.height = h + 'px';
        panel.style.opacity = '1';
        setTimeout(chiudi, DUR + 30);
      });
    } else {
      panel.style.overflow = 'hidden';
      panel.style.height = panel.scrollHeight + 'px';
      requestAnimationFrame(() => {
        panel.style.transition = `height ${DUR}ms cubic-bezier(.2,.7,.3,1), opacity ${DUR}ms ease`;
        panel.style.height = '0px';
        panel.style.opacity = '0';
        setTimeout(() => { panel.hidden = true; chiudi(); }, DUR + 30);
      });
    }
  }

  // Chiude un elemento lasciandogli finire l'animazione di uscita.
  // `via` viene chiamata quando l'animazione e' finita.
  function esci(el, via, durata) {
    if (!el) return;
    if (ridotte()) { via(); return; }
    el.classList.add('closing');
    setTimeout(() => { el.classList.remove('closing'); via(); }, durata || DUR);
  }

  // Le immagini che arrivano dalla rete compaiono con una dissolvenza invece
  // di sbattere dentro il layout.
  function dissolvi(img) {
    if (!img || ridotte()) return;
    if (img.complete && img.naturalWidth) return;
    img.classList.add('img-in');
    const fatto = () => img.classList.add('img-ok');
    img.addEventListener('load', fatto, { once: true });
    img.addEventListener('error', fatto, { once: true });
  }
  // Applica la dissolvenza a tutte le immagini dentro `root`.
  function dissolviTutte(root) {
    (root || document).querySelectorAll('img[src]').forEach(dissolvi);
  }

  SM.anim = { ridotte, dopoIlDisegno, respira, fisarmonica, esci, dissolvi, dissolviTutte, DUR, DUR_FAST };
})();
