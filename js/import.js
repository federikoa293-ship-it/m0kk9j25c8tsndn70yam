// Import unificato: un solo pulsante "Importa" in Lista, Collezione e Mazzi.
//
// Capisce da solo il formato di quello che incolli (o del file che scegli):
//  - testo Moxfield      1 Sol Ring (C21) 263 *F* #Ramp
//  - testo Archidekt     1x Sol Ring (cmm) 400 [Ramp,Artifact{top}] ^Have,#37d67a^
//  - MTG Arena / MTGO    intestazioni "Commander", "Deck", "Sideboard", righe "SB: 1 ..."
//  - CSV Moxfield, Archidekt, ManaBox e simili (colonne riconosciute per nome)
//  - semplici elenchi di nomi senza quantità
// Le categorie (Archidekt [..], tag Moxfield #.., intestazioni "Ramp (10)")
// finiscono nel campo `category` della carta; "Commander" designa il comandante;
// Sideboard e Maybeboard entrano nei mazzi in due aree a parte (non contate);
// i Token non sono un "board": l'intestazione "Tokens" è una categoria qualsiasi.
//
// Le carte si risolvono su Scryfall IN BLOCCO (75 per richiesta, vedi
// scryfall.resolveMany): una collezione da 2000 carte entra in pochi secondi.
(function () {
  window.SM = window.SM || {};
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // ---------- sezioni / categorie ----------
  // board: '' = mazzo principale · 'side' · 'maybe'
  function boardOf(label) {
    const t = String(label || '').toLowerCase().trim();
    if (/^(main|mainboard|main deck|deck)$/.test(t)) return { board: '', main: true };
    if (/^commanders?$/.test(t)) return { board: '', commander: true };
    if (/^(sideboard|side|companions?)$/.test(t)) return { board: 'side' };
    if (/^(maybeboard|maybe|considering|wishlist)$/.test(t)) return { board: 'maybe' };
    return null;
  }

  // Ripulisce un'intestazione: "// Creature (30)" → "Creature", "SIDEBOARD:" → "SIDEBOARD".
  function cleanHeader(h) {
    return String(h).replace(/^\/\/\s*/, '').replace(/\s*\(\d+\)\s*$/, '').replace(/:\s*$/, '').trim();
  }

  // ---------- testo (Moxfield / Archidekt / Arena / MTGO) ----------
  function parseCardRest(rest) {
    let s = ' ' + rest + ' ';
    const cats = [], flags = {};
    let foil = false;

    s = s.replace(/\^[^^]*\^/g, ' ');                        // etichette Archidekt ^Have,#37d67a^
    s = s.replace(/\[([^\]]*)\]/g, (_, inner) => {           // categorie Archidekt [Ramp,Maybeboard{noDeck}]
      inner.split(',').forEach(x => {
        (x.match(/\{[^}]*\}/g) || []).forEach(f => { flags[f.slice(1, -1).toLowerCase()] = true; });
        const nm = x.replace(/\{[^}]*\}/g, '').trim();
        if (nm) cats.push(nm);
      });
      return ' ';
    });
    if (/\*(F|E|foil|etched)\*/i.test(s)) foil = true;       // *F* foil, *E* etched
    s = s.replace(/\*[A-Za-z]+\*/g, ' ');

    // Tag Moxfield: "#Ramp #!Global" in coda
    const tags = [];
    const hi = s.search(/\s#\S/);
    if (hi >= 0) {
      s.slice(hi).split(/\s#!?/).map(t => t.trim()).filter(Boolean).forEach(t => tags.push(t));
      s = s.slice(0, hi);
    }

    s = s.replace(/\s+/g, ' ').trim();
    let set = '', collector = '';
    // "(SET) 123" in coda. Il codice set è corto e senza spazi, quindi
    // "Erase (Not the Urza's Legacy One)" resta un nome.
    const sm = s.match(/^(.+?)\s*\(([A-Za-z0-9]{2,6})\)\s*([^\s()]*)$/);
    if (sm) { s = sm[1].trim(); set = sm[2].toUpperCase(); collector = sm[3] || ''; }
    // Arena/MTGO a volte separano le facce con " / " invece di " // "
    s = s.replace(/\s+\/\s+/g, ' // ');
    return { name: s, set, collector, foil, cats, tags, flags };
  }

  function parseText(text) {
    const lines = String(text).split(/\r?\n/).map(l => l.trim());
    const conQta = lines.some(l => /^(SB:\s*)?\d+\s*[xX]?\s+\S/.test(l));
    const out = [];
    let sec = { board: '' }, secName = '';

    for (let line of lines) {
      if (!line) continue;
      let sb = false;
      if (/^SB:\s*/i.test(line)) { sb = true; line = line.replace(/^SB:\s*/i, ''); }

      let qty = 1, rest = null;
      const m = line.match(/^(\d+)\s*[xX]?\s+(.+)$/);
      if (m) { qty = parseInt(m[1], 10) || 1; rest = m[2]; }
      else if (!conQta && !/^\/\//.test(line) && !/:\s*$/.test(line) && !boardOf(cleanHeader(line))) rest = line;  // elenco di soli nomi

      if (rest == null) {
        // Intestazione di sezione o di categoria.
        const h = cleanHeader(line);
        if (!h || /^(about|name\s)/i.test(h)) continue;      // blocco "About / Name ..." di Arena
        const b = boardOf(h);
        if (b) { sec = b; secName = ''; }
        else { sec = { board: '' }; secName = h; }           // es. "Creature (30)" o "Ramp"
        continue;
      }

      const p = parseCardRest(rest);
      if (!p.name) continue;
      let board = sb ? 'side' : sec.board;
      let commander = !!sec.commander;
      let category = '';
      for (const c of p.cats) {
        const b = boardOf(c);
        if (b && b.commander) commander = true;
        else if (b && b.board) board = board || b.board;
        else if (!b && !category) category = c;
      }
      if (p.flags.nodeck && !commander) board = board || 'maybe';
      if (!category) category = p.tags[0] || secName || '';
      out.push({ qty, name: p.name, set: p.set, collector: p.collector, sid: '', foil: p.foil, category, commander, board });
    }
    return out;
  }

  // ---------- CSV ----------
  function parseCsv(text, sep) {
    const rows = []; let row = [], field = '', inQ = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (inQ) {
        if (ch === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else inQ = false; }
        else field += ch;
      } else if (ch === '"') inQ = true;
      else if (ch === sep) { row.push(field); field = ''; }
      else if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
      else if (ch !== '\r') field += ch;
    }
    if (field.length || row.length) { row.push(field); rows.push(row); }
    return rows.filter(r => r.some(c => c.trim() !== ''));
  }

  const normH = h => String(h || '').replace(/^\uFEFF/, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

  // È un CSV? Prima riga con un separatore e una colonna "name".
  function csvSep(text) {
    const first = String(text).split(/\r?\n/).find(l => l.trim()) || '';
    let best = null, n = 0;
    for (const s of [',', ';', '\t']) {
      const k = first.split(s).length - 1;
      if (k > n) { n = k; best = s; }
    }
    if (!best) return null;
    const hs = first.split(best).map(h => normH(h.replace(/"/g, '')));
    return hs.some(h => h === 'name' || h === 'card name' || h === 'card') ? best : null;
  }

  function parseCsvEntries(text, sep) {
    const rows = parseCsv(String(text).replace(/^\uFEFF/, ''), sep);
    if (rows.length < 2) return [];
    const H = rows[0].map(normH);
    const col = (...names) => { for (const n of names) { const i = H.indexOf(n); if (i >= 0) return i; } return -1; };
    const ni = col('name', 'card name', 'card');
    const qi = col('count', 'quantity', 'qty', 'amount');
    const si = col('edition code', 'set code', 'edition', 'set');
    const ci = col('collector number', 'collector', 'card number', 'number', 'cn');
    const ii = col('scryfall id', 'scryfallid', 'scryfall uuid');
    const fi = col('foil', 'finish', 'printing');
    const ki = col('category', 'categories', 'tags', 'tag');
    const bi = col('board', 'section', 'deck section');
    const cmi = col('commander', 'is commander');
    const out = [];
    for (let r = 1; r < rows.length; r++) {
      const c = rows[r], get = i => (i >= 0 ? String(c[i] || '').trim() : '');
      const name = get(ni);
      if (!name) continue;
      let set = get(si);
      if (set.length > 6 || /\s/.test(set)) set = '';        // era il NOME dell'espansione, non il codice
      const foilV = get(fi).toLowerCase();
      const catsRaw = get(ki);
      const cats = catsRaw ? catsRaw.split(/[,;|]/).map(x => x.replace(/\{[^}]*\}/g, '').trim()).filter(Boolean) : [];
      let board = '', commander = /^(true|yes|1|x)$/i.test(get(cmi)), category = '';
      const b0 = boardOf(get(bi));
      if (b0) { if (b0.commander) commander = true; else board = b0.board; }
      for (const k of cats) {
        const b = boardOf(k);
        if (b && b.commander) commander = true;
        else if (b && b.board) board = board || b.board;
        else if (!b && !category) category = k;
      }
      if (/\{nodeck\}/i.test(catsRaw) && !commander) board = board || 'maybe';
      out.push({
        qty: Math.max(1, parseInt(get(qi) || '1', 10) || 1),
        name, set: set.toUpperCase(), collector: get(ci), sid: get(ii),
        foil: /foil|etched|true|yes/.test(foilV) && !/non/.test(foilV),
        category, commander, board
      });
    }
    return out;
  }

  function parse(text) {
    const sep = csvSep(text);
    return sep ? parseCsvEntries(text, sep) : parseText(text);
  }

  // Carta "nuda" per quando Scryfall non la trova (o si è offline): la
  // collezione la tiene comunque, l'immagine si recupera più tardi.
  function bareCard(e) {
    return { name: e.name, set: (e.set || '').toUpperCase(), setName: '', collector: e.collector || '', colors: [], colorIdentity: [], priceEur: null, image: null, type: '' };
  }

  // ---------- interfaccia ----------
  // opts: {
  //   title, hint,
  //   deck: true   → esclude sideboard/maybeboard (in un mazzo Commander non contano)
  //   apply(res)   → riceve { items:[{card, qty, entry}], unresolved:[entry], skipped }
  //                  e ritorna il messaggio di riepilogo (stringa).
  // }
  //   search: { apply(card, qty) → messaggio }  → aggiunge la sezione "Cerca carta"
  //           (una carta alla volta, con scelta di edizione, quantità e foil)
  function open(opts) {
    let ov = document.getElementById('imp-modal');
    if (!ov) { ov = document.createElement('div'); ov.id = 'imp-modal'; ov.className = 'lc-overlay'; document.body.appendChild(ov); }
    const conCerca = !!opts.search;
    ov.innerHTML = `<div class="lc-sheet imp-sheet">
      <div class="lc-sheet-h"><b>${SM.ic(conCerca ? 'plus' : 'import')} ${esc(opts.title || 'Importa')}</b><button class="lc-close" data-close>${SM.ic('close')}</button></div>
      ${conCerca ? `<div class="seg2 imp-tabs" role="tablist">
          <button data-tab="search" class="on" role="tab">${SM.ic('search')} Cerca carta</button>
          <button data-tab="import" role="tab">${SM.ic('import')} Importa lista</button>
        </div>
        <div class="imp-pane" data-pane="search">
          <input id="imp-q" class="search-in" placeholder="Nome della carta…" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="search">
          <div id="imp-pick" class="imp-pick"><p class="muted imp-hint">Scrivi un nome: tocca un suggerimento, scegli edizione e quantità, poi <b>Aggiungi</b>. Puoi aggiungerne quante vuoi una dopo l'altra.</p></div>
        </div>` : ''}
      <div class="imp-pane" data-pane="import" ${conCerca ? 'hidden' : ''}>
        <p class="muted imp-hint">${opts.hint || 'Incolla una lista o scegli un file.'}<br>
          <small>Moxfield · Archidekt (con categorie) · MTG Arena/MTGO · CSV</small></p>
        <textarea id="imp-text" class="imp-text" rows="7" placeholder="1 Sol Ring (C21) 263&#10;1x Arcane Signet [Ramp]&#10;Commander&#10;1 Atraxa, Praetors' Voice"></textarea>
        <div class="imp-row">
          <label class="ghost btn-file sm">${SM.ic('csv')} File…<input id="imp-file" type="file" accept=".csv,.txt,.dck,text/csv,text/plain" hidden></label>
          <button id="imp-go" class="primary">Importa</button>
        </div>
        <div id="imp-prog" class="progress hidden"><span class="progress-bar"></span></div>
        <div id="imp-status" class="muted imp-status"></div>
      </div></div>`;
    SM.nav.openOverlay(ov, 'importa');
    ov.onclick = (e) => { if (e.target === ov || e.target.closest('[data-close]')) SM.nav.closeOverlay('importa'); };
    if (conCerca) {
      ov.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => {
        ov.querySelectorAll('[data-tab]').forEach(x => x.classList.toggle('on', x === b));
        ov.querySelectorAll('[data-pane]').forEach(p => { p.hidden = p.dataset.pane !== b.dataset.tab; });
      });
      bindSearch(ov, opts.search);
    }

    const ta = ov.querySelector('#imp-text'), st = ov.querySelector('#imp-status'), go = ov.querySelector('#imp-go');
    ov.querySelector('#imp-file').onchange = (e) => {
      const f = e.target.files[0]; if (!f) return;
      const rd = new FileReader();
      rd.onload = () => {
        const txt = String(rd.result || '');
        // Un CSV enorme nella casella rallenterebbe il telefono: lo teniamo a parte.
        if (txt.length > 20000) { ta.value = ''; ta.placeholder = f.name + ' — pronto da importare'; ta.dataset.file = '1'; ov._fileText = txt; }
        else { ta.value = txt; ov._fileText = null; }
        st.textContent = 'File caricato: ' + f.name;
      };
      rd.readAsText(f);
    };
    ta.oninput = () => { ov._fileText = null; };
    go.onclick = () => run(opts, ov._fileText || ta.value, st, go, ov.querySelector('#imp-prog'));
  }

  // ---------- sezione "Cerca carta" ----------
  // Suggerimenti mentre scrivi → scheda con immagine, EDIZIONE (tutte le
  // stampe, col prezzo), quantità e foil → Aggiungi. Il campo si svuota e si
  // può passare subito alla carta successiva.
  function bindSearch(ov, search) {
    const q = ov.querySelector('#imp-q'), box = ov.querySelector('#imp-pick');
    let seq = 0;
    const prezzo = c => (typeof c.priceEur === 'number' ? ' · €' + c.priceEur.toFixed(2).replace('.', ',') : '');

    async function mostra(name) {
      const my = ++seq;
      box.innerHTML = `<p class="muted"><span class="spinner"></span> Carico ${esc(name)}…</p>`;
      let prints = [];
      try { prints = await SM.scryfall.printingsByName(name); } catch (e) { prints = []; }
      if (!prints.length) { const c = await SM.scryfall.cardByName(name); if (c) prints = [c]; }
      if (my !== seq) return;
      if (!prints.length) { box.innerHTML = `<p class="muted">Carta non trovata (serve internet).</p>`; return; }

      let sel = 0, qty = 1, foil = false;
      box.innerHTML = `<div class="imp-card">
          <img class="imp-card-img" alt="">
          <div class="imp-card-r">
            <b class="imp-card-n">${esc(prints[0].name)}</b>
            <select id="imp-ed" class="select" aria-label="Edizione">${prints.map((p, i) =>
              `<option value="${i}">${esc((p.set || '').toUpperCase())} #${esc(p.collector || '')} · ${esc(p.setName || '')}${prezzo(p)}</option>`).join('')}</select>
            <div class="imp-card-q">
              <span class="q"><button data-q="-1" aria-label="Meno uno">−</button><strong id="imp-qn">1</strong><button data-q="1" aria-label="Più uno">+</button></span>
              <label class="imp-foil"><input type="checkbox" id="imp-foil"> Foil</label>
            </div>
            <button id="imp-add" class="primary">${SM.ic('plus')} Aggiungi</button>
          </div>
        </div>
        <div id="imp-msg" class="muted imp-status"></div>`;
      const img = box.querySelector('.imp-card-img'), ed = box.querySelector('#imp-ed');
      const disegna = () => { const p = prints[sel]; img.src = p.image || ''; img.style.visibility = p.image ? '' : 'hidden'; };
      disegna();
      SM.dropdown.enhanceAll(box);
      ed.onchange = () => { sel = +ed.value; disegna(); };
      box.querySelectorAll('[data-q]').forEach(b => b.onclick = () => { qty = Math.max(1, qty + (+b.dataset.q)); box.querySelector('#imp-qn').textContent = qty; });
      box.querySelector('#imp-foil').onchange = (e) => { foil = e.target.checked; };
      box.querySelector('#imp-add').onclick = async () => {
        const card = { ...prints[sel] };
        if (foil) card.foil = true;
        let msg = '';
        try { msg = await search.apply(card, qty); } catch (e) { msg = 'Errore: ' + (e.message || e); }
        q.value = '';
        box.querySelector('#imp-msg').innerHTML = SM.ic('ok') + ' ' + esc(msg);
        const add = box.querySelector('#imp-add');
        add.disabled = true; add.innerHTML = SM.ic('okFill') + ' Aggiunta';
        setTimeout(() => { if (add.isConnected) { add.disabled = false; add.innerHTML = SM.ic('plus') + ' Aggiungi ancora'; } }, 900);
      };
    }

    SM.suggest.attach(q, { onPick: mostra });
    q.addEventListener('keydown', async (e) => {
      if (e.key !== 'Enter' || q.value.trim().length < 2) return;
      e.preventDefault();
      const c = await SM.scryfall.cardByName(q.value.trim());
      if (c) mostra(c.name); else box.innerHTML = `<p class="muted">Nessuna carta trovata per «${esc(q.value.trim())}».</p>`;
    });
    setTimeout(() => { if (q.isConnected) q.focus(); }, 250);
  }

  async function run(opts, text, st, btn, prog) {
    const all = parse(text || '');
    if (!all.length) { st.textContent = 'Non ho trovato carte: incolla una lista o scegli un file.'; return; }
    // Nei mazzi entra tutto (sideboard e maybeboard vanno nelle loro aree);
    // in Lista e Collezione la maybeboard resta fuori.
    const keep = all.filter(e => opts.deck || e.board !== 'maybe');
    const skipped = all.length - keep.length;
    if (!keep.length) { st.textContent = 'Ci sono solo carte di maybeboard: niente da importare.'; return; }

    btn.disabled = true;
    const bar = prog.querySelector('.progress-bar');
    prog.classList.remove('hidden'); bar.style.width = '0%';
    st.innerHTML = `<span class="spinner"></span> Cerco ${keep.length} righe su Scryfall…`;

    let cards = [];
    try {
      cards = await SM.scryfall.resolveMany(keep, (d, t) => {
        bar.style.width = Math.round(d / t * 100) + '%';
        st.innerHTML = `<span class="spinner"></span> Cerco le carte… ${d}/${t}`;
      });
    } catch (e) { cards = keep.map(() => null); }

    const items = [], unresolved = [];
    keep.forEach((e, i) => {
      const c = cards[i];
      if (!c) { unresolved.push(e); return; }
      const card = { ...c };
      if (e.foil) card.foil = true;
      if (e.category) card.category = e.category;
      items.push({ card, qty: e.qty, entry: e });
    });

    let msg = '';
    try { msg = await opts.apply({ items, unresolved, skipped, bare: bareCard }); }
    catch (e) { msg = 'Errore: ' + (e.message || e); }
    bar.style.width = '100%';
    setTimeout(() => prog.classList.add('hidden'), 400);
    btn.disabled = false;

    const nf = unresolved.length && !opts.keepsUnresolved
      ? `<div class="imp-nf">Non trovate (${unresolved.length}): ${unresolved.slice(0, 12).map(e => esc(e.name)).join(', ')}${unresolved.length > 12 ? '…' : ''}</div>` : '';
    const sk = skipped ? `<div class="muted">${skipped} righe di maybeboard lasciate fuori.</div>` : '';
    st.innerHTML = SM.ic('ok') + ' ' + esc(msg) + sk + nf;
  }

  SM.importer = { open, parse, bareCard };
})();
