// Suggerimenti MENTRE scrivi (nomi di carte da Scryfall), sotto un campo di ricerca.
// Usato dalla ricerca della pagina iniziale e da quella dei mazzi.
//
//   SM.suggest.attach(input, { onPick(name) })
//
// Si appoggia all'endpoint "autocomplete" di Scryfall (veloce, pensato per
// questo). Le risposte vecchie vengono scartate: se scrivi "lig" e poi
// "light", non compaiono i risultati di "lig" arrivati in ritardo.
(function () {
  window.SM = window.SM || {};

  function attach(input, opts) {
    if (!input || input.dataset.sugg === '1') return;
    input.dataset.sugg = '1';
    opts = opts || {};
    const minLen = opts.minLen || 2;

    // Contenitore relativo attorno all'input, per ancorare la tendina.
    const wrap = document.createElement('span');
    wrap.className = 'sg-wrap';
    input.parentNode.insertBefore(wrap, input);
    wrap.appendChild(input);
    const box = document.createElement('div');
    box.className = 'lc-sugg sg-list';
    box.hidden = true;
    box.setAttribute('role', 'listbox');
    wrap.appendChild(box);

    let tmr = null, seq = 0;

    function hide() { box.hidden = true; box.innerHTML = ''; }

    function show(names) {
      if (!names.length || document.activeElement !== input) { hide(); return; }
      box.innerHTML = '';
      names.forEach(n => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'lc-sugg-i';
        b.textContent = n;
        // pointerdown + preventDefault: l'input non perde il focus prima del tocco
        b.addEventListener('pointerdown', e => e.preventDefault());
        b.onclick = () => { hide(); input.value = ''; if (opts.onPick) opts.onPick(n); };
        box.appendChild(b);
      });
      box.hidden = false;
    }

    input.addEventListener('input', () => {
      clearTimeout(tmr);
      const q = input.value.trim();
      const my = ++seq;
      if (q.length < minLen) { hide(); return; }
      tmr = setTimeout(async () => {
        let names = [];
        try { names = await SM.scryfall.autocompleteNames(q, '', 8); } catch (e) { names = []; }
        if (my !== seq) return;          // nel frattempo hai scritto altro
        show(names || []);
      }, 180);
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === 'Escape') { seq++; clearTimeout(tmr); hide(); }
    });
    input.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== input) { seq++; hide(); } }, 120));
    input.addEventListener('focus', () => { if (input.value.trim().length >= minLen) input.dispatchEvent(new Event('input')); });

    return { hide };
  }

  SM.suggest = { attach };
})();
