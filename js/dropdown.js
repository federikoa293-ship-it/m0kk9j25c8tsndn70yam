// Menu a tendina fatto in casa, al posto di quello nativo di Android.
//
// Perché: il selettore nativo apre un dialogo di sistema che ignora i colori
// dell'app, cambia aspetto da un telefono all'altro e con 60 edizioni diventa
// una lista interminabile. Questo ha altezza fissa, scorre, e ha lo stesso
// aspetto del resto dell'interfaccia.
//
// Come si aggancia: NON sostituisce il <select>, lo avvolge. Il <select> resta
// nel DOM come sorgente delle voci e come stato; scegliendo una voce gli si
// imposta `value` e gli si manda un evento `change` vero. Tutto il codice che
// già ascoltava il select continua a funzionare senza modifiche.
(function () {
  window.SM = window.SM || {};

  const ic = (n, c) => (window.SM && SM.ic) ? SM.ic(n, c) : '';
  let aperto = null;    // il dropdown attualmente aperto (uno alla volta)

  function chiudiAperto() {
    if (aperto) aperto.chiudi();
  }

  // Chiude toccando fuori. Un solo ascoltatore per tutta l'app.
  document.addEventListener('click', (e) => {
    if (aperto && !e.target.closest('.dd')) chiudiAperto();
  }, true);

  function crea(sel) {
    if (!sel || sel.dataset.dd === '1') return null;
    sel.dataset.dd = '1';

    const box = document.createElement('div');
    box.className = 'dd';
    // Il <select> viene spostato dentro al contenitore e reso invisibile:
    // resta raggiungibile da tastiera e screen reader.
    sel.parentNode.insertBefore(box, sel);
    box.appendChild(sel);
    sel.classList.add('dd-native');

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'dd-btn';
    btn.setAttribute('aria-haspopup', 'listbox');
    btn.setAttribute('aria-expanded', 'false');
    if (sel.getAttribute('aria-label')) btn.setAttribute('aria-label', sel.getAttribute('aria-label'));

    const lista = document.createElement('div');
    lista.className = 'dd-list';
    lista.setAttribute('role', 'listbox');
    lista.hidden = true;

    box.appendChild(btn);
    box.appendChild(lista);

    const api = { box, sel, btn, lista, chiudi, apri, aggiorna };

    // Difensiva: un <select> ancora senza opzioni non deve far saltare la
    // schermata che lo contiene (le edizioni arrivano da Scryfall in ritardo).
    function opzioni() { return sel && sel.options ? Array.from(sel.options) : []; }
    function etichetta() {
      const o = opzioni()[sel.selectedIndex];
      return o ? o.textContent : '';
    }

    function aggiorna() {
      btn.innerHTML = `<span class="dd-val"></span>${ic('down', 'dd-c')}`;
      btn.querySelector('.dd-val').textContent = etichetta();
    }

    function disegnaVoci() {
      lista.innerHTML = '';
      opzioni().forEach((o, i) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'dd-opt' + (i === sel.selectedIndex ? ' on' : '');
        b.setAttribute('role', 'option');
        b.setAttribute('aria-selected', i === sel.selectedIndex ? 'true' : 'false');
        b.textContent = o.textContent;
        if (i === sel.selectedIndex) b.innerHTML = `<span>${o.textContent}</span>` + ic('okFill', 'dd-tick');
        b.onclick = (e) => {
          e.stopPropagation();
          scegli(i);
        };
        lista.appendChild(b);
      });
    }

    function scegli(i) {
      if (sel.selectedIndex !== i) {
        sel.selectedIndex = i;
        aggiorna();
        // Evento vero: chi ascoltava il <select> non si accorge del cambio.
        sel.dispatchEvent(new Event('change', { bubbles: true }));
      }
      chiudi();
    }

    function apri() {
      if (!lista.hidden) return;
      chiudiAperto();
      disegnaVoci();
      lista.hidden = false;
      btn.setAttribute('aria-expanded', 'true');
      box.classList.add('open');
      aperto = api;

      // Se sotto non c'è spazio, si apre verso l'alto.
      const r = btn.getBoundingClientRect();
      const sotto = window.innerHeight - r.bottom;
      box.classList.toggle('up', sotto < 220 && r.top > sotto);

      // Porta in vista la voce selezionata senza animazione (siamo già aperti).
      const on = lista.querySelector('.dd-opt.on');
      if (on) lista.scrollTop = Math.max(0, on.offsetTop - 60);

      // Il tasto indietro chiude la tendina invece di uscire dalla schermata.
      if (window.SM && SM.nav) SM.nav.push('tendina', () => chiudiOra());
    }

    function chiudiOra() {
      if (lista.hidden) return;
      const fine = () => { lista.hidden = true; box.classList.remove('open', 'up'); };
      btn.setAttribute('aria-expanded', 'false');
      if (window.SM && SM.anim) SM.anim.esci(lista, fine, 140); else fine();
      if (aperto === api) aperto = null;
    }

    // Chiusura "dall'interfaccia": passa dalla navigazione, così la voce
    // registrata dal tasto indietro non resta appesa.
    function chiudi() {
      if (lista.hidden) return;
      if (window.SM && SM.nav && SM.nav.topName() === 'tendina') SM.nav.pop('tendina');
      else chiudiOra();
    }

    btn.onclick = (e) => { e.stopPropagation(); lista.hidden ? apri() : chiudi(); };

    aggiorna();
    return api;
  }

  // Trasforma tutti i <select> dentro `root` (o nell'intera pagina).
  // Chiamabile più volte: quelli già trasformati vengono saltati.
  function enhanceAll(root) {
    const r = root || document;
    const out = [];
    r.querySelectorAll('select:not([data-dd])').forEach(s => { const a = crea(s); if (a) out.push(a); });
    return out;
  }

  // Dopo aver ripopolato le <option> da codice, serve rinfrescare l'etichetta.
  function refresh(sel) {
    if (!sel) return;
    const box = sel.closest('.dd');
    if (!box) { enhanceAll(sel.parentNode); return; }
    const val = box.querySelector('.dd-val');
    const o = (sel.options ? sel.options[sel.selectedIndex] : null);
    if (val) val.textContent = o ? o.textContent : '';
  }

  SM.dropdown = { enhanceAll, refresh, crea, chiudiAperto };
})();
