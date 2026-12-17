// Scheda "Carte": Collezione (inventario cumulativo) e Mazzi (Commander).
// Riusa SM.store (persistenza), SM.scryfall (ricerca per nome), SM.moxfield (export)
// e SM.importer (import unificato Moxfield / Archidekt / CSV).
(function () {
  const { store, scryfall, moxfield } = SM;
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const eur = n => (typeof n === 'number') ? '€' + n.toFixed(2).replace('.', ',') : 'n/d';
  const idOf = store.idOf;
  const Plugins = (window.Capacitor && window.Capacitor.Plugins) || {};

  // ---------- sotto-navigazione (Lista / Collezione / Mazzi) ----------
  let currentSub = 'sub-lista';
  // Il tocco registra una "pagina": il tasto indietro riporta alla sotto-scheda
  // da cui arrivavi, invece di uscire dall'app.
  document.querySelectorAll('.subtab').forEach(t => t.onclick = () => {
    const sub = t.dataset.sub;
    if (sub === currentSub) return;
    const prev = currentSub;
    switchSub(sub);
    SM.nav.push('sotto-scheda', () => switchSub(prev));
  });
  function switchSub(sub) {
    currentSub = sub;
    document.querySelectorAll('.subtab').forEach(b => b.classList.toggle('active', b.dataset.sub === sub));
    document.querySelectorAll('.subview').forEach(v => v.classList.toggle('active', v.id === sub));
    // Ogni volta che apri la Collezione riparte "chiusa": solo il bottone.
    if (sub === 'sub-coll') { collShown = false; renderCollection(); }
    if (sub === 'sub-decks') renderDecks();
  }

  // ---------- overlay/utility condivisi ----------
  function overlay() {
    let ov = document.getElementById('cards-modal');
    if (!ov) { ov = document.createElement('div'); ov.id = 'cards-modal'; ov.className = 'lc-overlay'; document.body.appendChild(ov); }
    return ov;
  }
  // innerHTML e non textContent: i bottoni contengono icone SVG da preservare.
  // Sui bottoni della barra strumenti cambia solo l'etichetta corta.
  function flashBtn(btn, msg, icon) {
    const lbl = btn.querySelector('.tool-l');
    if (lbl) {
      const was = lbl.dataset.orig || (lbl.dataset.orig = lbl.textContent);
      lbl.textContent = msg;
      btn.classList.add('flash');
      setTimeout(() => { lbl.textContent = was; btn.classList.remove('flash'); }, 1500);
      return;
    }
    const old = btn.innerHTML;
    btn.innerHTML = (icon && SM.ic ? SM.ic(icon) + ' ' : '') + msg;
    setTimeout(() => { btn.innerHTML = old; }, 1500);
  }
  async function copyText(text) {
    try { if (Plugins.Clipboard) await Plugins.Clipboard.write({ string: text }); else await navigator.clipboard.writeText(text); }
    catch { prompt('Copia:', text); }
  }
  // Mostra la carta intera in un overlay centrato (scarica l'immagine se manca).
  // Se è una carta a due facce (transform / modal DFC) compare il tasto per girarla.
  async function openViewer(c) {
    let ov = document.getElementById('cards-viewer');
    if (!ov) { ov = document.createElement('div'); ov.id = 'cards-viewer'; ov.className = 'lc-overlay'; document.body.appendChild(ov); }
    const cap = c.set ? `${c.name} · ${c.set}${c.collector ? ' #' + c.collector : ''}` : c.name;
    ov.innerHTML = `<div class="cv-box">
      <img class="cv-img" alt="">
      <button class="cv-flip hidden" type="button">${SM.ic('refresh')} <span class="cv-flip-t">Gira</span></button>
      <div class="cv-cap">${SM.ic('hourglass')} ${esc(cap)}</div>
    </div>`;
    SM.nav.openOverlay(ov, 'carta');
    // Il tasto "gira" sta dentro l'overlay: un tocco lì non deve chiudere.
    ov.onclick = (e) => { if (!e.target.closest('.cv-flip')) closeViewer(); };

    let front = c.image, back = c.backImage, backName = c.backName;
    if (!front || (c.backImage === undefined && c.name.includes('//'))) {
      // Immagine mancante, oppure carta doppia salvata prima che esistesse il
      // retro: ricarichiamo la stampa esatta da Scryfall.
      let card = (c.set && c.collector) ? await scryfall.cardBySetNumber(c.set, c.collector) : null;
      if (!card) card = await scryfall.cardByName(c.name);
      if (card) { front = front || card.image; back = back || card.backImage; backName = backName || card.backName; }
    }

    const img = ov.querySelector('.cv-img'), capEl = ov.querySelector('.cv-cap'), flip = ov.querySelector('.cv-flip');
    if (!front) { capEl.textContent = cap + ' — immagine non disponibile (serve internet)'; return; }

    let fronte = true;
    const disegna = () => {
      img.src = fronte ? front : back;
      capEl.textContent = fronte ? cap : (backName || 'Retro') + ' · retro';
      const t = flip.querySelector('.cv-flip-t');
      if (t) t.textContent = fronte ? 'Gira' : 'Fronte';
    };
    disegna();
    if (back) {
      flip.classList.remove('hidden');
      flip.onclick = () => { fronte = !fronte; disegna(); };
      new Image().src = back;   // precarica il retro: il giro è istantaneo
    }
  }

  function closeViewer() { SM.nav.closeOverlay('carta'); }

  // ================= COLLEZIONE =================
  // Con collezioni grandi (migliaia di carte) aprendo la scheda NON si disegna
  // nulla: solo i conteggi e il bottone "Mostra carte". Toccato quello, griglia a
  // 2 colonne e 30 carte per pagina; le immagini (la stampa esatta: set + numero)
  // si scaricano solo per la pagina che stai guardando.
  const PAGE = 30;
  let collFilter = '';
  let collShown = false;   // griglia aperta?
  let collPage = 0;
  let collSeq = 0;         // scarta i caricamenti immagini di una pagina già lasciata
  const collNoImg = new Set();   // carte per cui Scryfall non ha trovato nulla (non si ritenta)

  // Barre orizzontali per le statistiche (colore/rarità/set).
  function bars(entries) {
    if (!entries.length) return '<p class="muted">—</p>';
    const max = Math.max(...entries.map(e => e[1]));
    return entries.map(([label, n]) => `<div class="bar-row">
      <span class="bar-lbl">${esc(label)}</span>
      <span class="bar-track"><span class="bar-fill" style="width:${Math.round(n / max * 100)}%"></span></span>
      <span class="bar-val">${n}</span></div>`).join('');
  }

  function statsHtml(coll) {
    const st = store.stats(coll);
    return `${st.unknown ? `<p class="muted st-note">${SM.ic('hourglass')} ${st.unknown} carte senza dati Scryfall: non contano in colore/rarità/set.</p>` : ''}
      <div class="stat-cards">
        <div class="stat-box"><span class="stat-num">${st.total}</span><span class="stat-lbl">carte totali</span></div>
        <div class="stat-box"><span class="stat-num">${st.distinct}</span><span class="stat-lbl">carte diverse</span></div>
        <div class="stat-box wide"><span class="stat-num">${eur(st.value)}</span><span class="stat-lbl">${st.unpriced ? 'valore stimato · ' + st.unpriced + ' senza prezzo' : 'valore stimato (Cardmarket)'}</span></div>
      </div>
      <h3 class="stat-h">Per colore</h3><div class="bars">${bars(st.byColor)}</div>
      <h3 class="stat-h">Per rarità</h3><div class="bars">${bars(st.byRarity)}</div>
      <h3 class="stat-h">Per set (top 8)</h3><div class="bars">${bars(st.bySet.slice(0, 8))}</div>`;
  }

  function collSummary(coll) {
    const total = coll.reduce((n, c) => n + (c.qty || 0), 0);
    const value = coll.reduce((s, c) => { const p = store.cardPrice(c); return s + (p != null ? p * (c.qty || 0) : 0); }, 0);
    return `${coll.length} diverse · ${total} totali · ${eur(value)}`;
  }
  function updateCollHeader() {
    const s = $('coll-sum');
    if (s) s.textContent = collSummary(store.loadCollection());
    const st = $('coll-stats');
    if (st && st.open && !statsBusy) drawStats(false);
  }

  // Completa da Scryfall (in blocco) i dati delle carte indicate e li salva:
  // immagine, prezzi, rarità, colori, nome del set. È ciò che serve sia alla
  // griglia (immagini) sia alle statistiche (valore, ripartizioni).
  // Ritorna { changes: [[vecchioId, carta|null]], merged }.
  async function enrichColl(list, onProgress) {
    let res = [];
    try { res = await scryfall.resolveMany(list.map(c => ({ name: c.name, set: c.set, collector: c.collector, sid: '' })), onProgress); }
    catch (e) { res = []; }
    const reteOk = res.some(Boolean);   // tutto null = offline: non segnare nulla come "introvabile"

    const coll = store.loadCollection();
    const index = new Map(coll.map(c => [idOf(c), c]));
    const changes = [];
    let merged = false;
    list.forEach((old, i) => {
      const oldId = idOf(old), cur = index.get(oldId), r = res[i];
      if (!cur) return;
      if (!r) { if (reteOk) cur.nf = 1; changes.push([oldId, null]); return; }
      const keep = { qty: cur.qty, foil: cur.foil, anyEdition: cur.anyEdition };
      delete cur.nf;
      Object.assign(cur, r, keep);
      const newId = idOf(cur);
      if (newId !== oldId) {
        const dup = index.get(newId);
        if (dup && dup !== cur) { dup.qty += cur.qty; coll.splice(coll.indexOf(cur), 1); merged = true; return; }
        index.delete(oldId); index.set(newId, cur);
      }
      changes.push([oldId, cur]);
    });
    store.saveCollection(coll);
    return { changes, merged };
  }

  // ---- Statistiche ----
  // Le carte importate da CSV arrivano senza prezzo/rarità/colori: aprendo le
  // statistiche si completano in sottofondo (75 carte per richiesta), poi i
  // numeri si ridisegnano. "Aggiorna prezzi" rifà la stessa cosa per TUTTE.
  let statsBusy = false;
  async function drawStats(fetchMissing, all) {
    const b = $('coll-stats-b');
    if (!b) return;
    const coll = store.loadCollection();
    const need = all ? coll : coll.filter(c => !c.rarity && !c.nf);
    const lavora = (fetchMissing || all) && need.length && !statsBusy;
    b.innerHTML = `
      ${lavora ? `<div class="st-load"><span class="muted"><span class="spinner"></span> <span id="st-msg">Scarico i dati di ${need.length} carte da Scryfall…</span></span>
        <div class="progress"><span class="progress-bar" id="st-bar"></span></div></div>` : ''}
      ${statsHtml(coll)}
      <button id="st-refresh" class="ghost sm st-refresh" ${statsBusy || lavora ? 'disabled' : ''}>${SM.ic('refresh')} Aggiorna prezzi e dati</button>`;
    const rb = $('st-refresh');
    if (rb) rb.onclick = () => drawStats(false, true);
    if (!lavora) return;

    statsBusy = true;
    try {
      await enrichColl(need, (d, t) => {
        const bar = $('st-bar'), msg = $('st-msg');
        if (bar) bar.style.width = Math.round(d / t * 100) + '%';
        if (msg) msg.textContent = `Scarico i dati da Scryfall… ${d}/${t}`;
      });
    } finally { statsBusy = false; }
    const s = $('coll-sum');
    if (s) s.textContent = collSummary(store.loadCollection());
    if ($('coll-stats') && $('coll-stats').open) drawStats(false);
  }

  function renderCollection() {
    const coll = store.loadCollection();
    $('sub-coll').innerHTML = `
      <div class="list-header">
        <span id="coll-sum" class="muted">${collSummary(coll)}</span>
        <span class="hdr-acts">
          <button id="coll-import" class="secondary sm">${SM.ic('plus')} Aggiungi</button>
          <button id="coll-export" class="ghost icon-btn" title="Esporta la collezione" aria-label="Esporta la collezione">${SM.ic('share')}</button>
          <button id="coll-clear" class="ghost danger icon-btn" title="Svuota la collezione" aria-label="Svuota la collezione">${SM.ic('trash')}</button>
        </span>
      </div>
      <details id="coll-stats" class="stats-block">
        <summary>${SM.ic('chart')} Statistiche della collezione</summary>
        <div id="coll-stats-b"></div>
      </details>
      <div id="coll-body"></div>`;

    // Le statistiche si calcolano solo quando apri il blocco (e lì si completano i dati mancanti).
    $('coll-stats').ontoggle = () => { if ($('coll-stats').open) drawStats(true); };
    $('coll-clear').onclick = () => { if (store.loadCollection().length && confirm('Svuotare tutta la collezione?')) { store.saveCollection([]); renderCollection(); } };
    $('coll-import').onclick = openCollImport;
    $('coll-export').onclick = openCollExport;
    drawCollBody();
  }

  function drawCollBody() {
    const body = $('coll-body');
    if (!body) return;
    const coll = store.loadCollection();
    if (!coll.length) {
      body.innerHTML = `<p class="empty">Collezione vuota.<br>Importa un file (Moxfield, Archidekt, CSV) o aggiungi dalla Lista.</p>`;
      return;
    }
    // Lo stesso bottone apre e richiude la griglia.
    const toggle = `<button id="coll-show" class="secondary coll-show${collShown ? ' on' : ''}" aria-expanded="${collShown}">
        ${SM.ic(collShown ? 'close' : 'grid')} ${collShown ? 'Nascondi carte' : 'Mostra carte'} (${coll.length})</button>`;
    if (!collShown) {
      body.innerHTML = toggle;
      $('coll-show').onclick = () => { collShown = true; collPage = 0; drawCollBody(); };
      return;
    }
    if (collSet && !coll.some(c => (c.set || '').toUpperCase() === collSet)) collSet = '';
    const s = SORTS[collSort] || SORTS.name, dir = collDir || s.dir;
    body.innerHTML = `${toggle}
      <input id="coll-q" class="search-in" placeholder="Filtra per nome o codice set…" value="${esc(collFilter)}" autocomplete="off">
      <div class="cg-sort">
        <select id="coll-sort" class="select" aria-label="Ordina per">${Object.entries(SORTS).map(([k, v]) =>
          `<option value="${k}"${k === collSort ? ' selected' : ''}>↕ ${v.label}</option>`).join('')}</select>
        <button id="coll-dir" class="ghost cg-dir" title="${dir > 0 ? 'Crescente: tocca per invertire' : 'Decrescente: tocca per invertire'}" aria-label="Direzione ordinamento">${dir > 0 ? '↑ Cresc.' : '↓ Decr.'}</button>
      </div>
      <button id="coll-set" class="ghost cg-setbtn${collSet ? ' on' : ''}">${SM.ic('stack')}<span>${collSet ? esc(collSet) + ' · ' + esc(setNameOf(coll, collSet)) : 'Tutti i set'}</span>${collSet ? `<i class="cg-set-x" data-clear title="Tutti i set">${SM.ic('close')}</i>` : SM.ic('down')}</button>
      <div id="coll-need"></div>
      <div id="coll-pg-top" class="cg-pager"></div>
      <div id="coll-grid" class="cg-grid"></div>
      <div id="coll-pg-bot" class="cg-pager"></div>`;
    $('coll-show').onclick = () => { collShown = false; collSeq++; drawCollBody(); };
    // la ricerca aggiorna SOLO la griglia → l'input non perde il focus mentre scrivi
    $('coll-q').oninput = (e) => { collFilter = e.target.value; collPage = 0; drawCollPage(); };
    SM.dropdown.enhanceAll(body);
    $('coll-sort').onchange = (e) => { collSort = e.target.value; collDir = null; collPage = 0; drawCollBody(); };
    $('coll-dir').onclick = () => { collDir = -dir; collPage = 0; drawCollBody(); };
    $('coll-set').onclick = (e) => {
      if (e.target.closest('[data-clear]')) { collSet = ''; collPage = 0; drawCollBody(); return; }
      openSetPicker();
    };
    drawCollPage();
  }

  const setNameOf = (coll, k) => { const c = coll.find(x => (x.set || '').toUpperCase() === k && x.setName); return c ? c.setName : ''; };

  // Scelta del set a SCHERMO INTERO: solo i set che possiedi, con quante carte
  // ne hai (totali e diverse), cercabili per codice o nome.
  function openSetPicker() {
    const coll = store.loadCollection();
    const sets = {};
    coll.forEach(c => {
      const k = (c.set || '').toUpperCase();
      if (!k) return;
      const s = sets[k] = sets[k] || { n: 0, tot: 0, name: '' };
      s.n++; s.tot += c.qty || 0;
      if (!s.name && c.setName) s.name = c.setName;
    });
    const keys = Object.keys(sets).sort((a, b) => sets[b].tot - sets[a].tot || a.localeCompare(b));
    let ov = document.getElementById('set-ov');
    if (!ov) { ov = document.createElement('div'); ov.id = 'set-ov'; ov.className = 'lc-overlay set-ov'; document.body.appendChild(ov); }
    ov.innerHTML = `<div class="setpk">
      <div class="setpk-h"><b>${SM.ic('stack')} Set della collezione · ${keys.length}</b><button class="lc-close" data-close aria-label="Chiudi">${SM.ic('close')}</button></div>
      <input id="setpk-q" class="search-in" placeholder="Cerca codice o nome del set…" autocomplete="off">
      <div class="setpk-l" id="setpk-l"></div>
    </div>`;
    SM.nav.openOverlay(ov, 'set');
    const chiudi = () => SM.nav.closeOverlay('set');
    const listEl = ov.querySelector('#setpk-l'), qEl = ov.querySelector('#setpk-q');
    const totAll = coll.reduce((s, c) => s + (c.qty || 0), 0);
    function draw() {
      const q = qEl.value.trim().toLowerCase();
      const vis = keys.filter(k => !q || k.toLowerCase().includes(q) || sets[k].name.toLowerCase().includes(q));
      listEl.innerHTML = (q ? '' : `<button class="setpk-r${!collSet ? ' on' : ''}" data-set=""><span class="setpk-code">Tutti</span><span class="setpk-n">Tutti i set</span><span class="setpk-c"><b>${totAll}</b><small>${coll.length} diverse</small></span></button>`)
        + vis.map(k => `<button class="setpk-r${k === collSet ? ' on' : ''}" data-set="${esc(k)}">
            <span class="setpk-code">${esc(k)}</span><span class="setpk-n">${esc(sets[k].name || '—')}</span>
            <span class="setpk-c"><b>${sets[k].tot}</b><small>${sets[k].n} diverse</small></span></button>`).join('')
        + (vis.length ? '' : '<p class="muted">Nessun set trovato.</p>');
    }
    qEl.oninput = draw;
    ov.onclick = (e) => {
      if (e.target === ov || e.target.closest('[data-close]')) { chiudi(); return; }
      const r = e.target.closest('[data-set]');
      if (!r) return;
      collSet = r.dataset.set; collPage = 0;
      chiudi(); drawCollBody();
    };
    draw();
  }

  // ---- Ordinamento della collezione ----
  // Ogni criterio ha un verso predefinito (prezzo e quantità dal più alto, il
  // resto crescente) che il bottone ↑/↓ inverte. Le carte senza il dato
  // (importate da CSV e mai completate) restano SEMPRE in fondo.
  let collSort = 'name', collSet = '', collDir = null;
  const COL_ORD = { W: 0, U: 1, B: 2, R: 3, G: 4 };
  const nome = (a, b) => (a.name || '').localeCompare(b.name || '');
  const numColl = c => { const n = parseInt(c.collector, 10); return isNaN(n) ? 1e9 : n; };
  function colorKey(c) {
    if (!c.rarity && !(c.colors || []).length && !c.type) return null;   // dati mancanti
    const col = c.colors || [];
    if (col.length > 1) return 5;
    if (col.length === 1) return COL_ORD[col[0]] ?? 6;
    return /land/i.test(frontType(c.type)) ? 7 : 6;                     // incolori, poi terre
  }
  const SORTS = {
    name:  { label: 'Nome', key: c => c.name || '', str: true, dir: 1 },
    set:   { label: 'Set', key: c => c.set || null, str: true, dir: 1, tie: (a, b) => numColl(a) - numColl(b) },
    price: { label: 'Prezzo €', key: c => store.cardPrice(c), dir: -1, needs: true },
    cmc:   { label: 'Mana', key: c => cmcOf(c), dir: 1, needs: true },
    color: { label: 'Colore', key: colorKey, dir: 1, needs: true },
    qty:   { label: 'Quantità', key: c => c.qty || 0, dir: -1 },
    type:  { label: 'Tipo', key: c => c.type ? TYPE_ORDER.indexOf(typeGroup(c.type)) : null, dir: 1, needs: true }
  };

  function filteredColl(coll) {
    const q = collFilter.trim().toLowerCase();
    let out = coll;
    if (collSet) out = out.filter(c => (c.set || '').toUpperCase() === collSet);
    if (q) out = out.filter(c => c.name.toLowerCase().includes(q)
      || (c.printedName || '').toLowerCase().includes(q)
      || (c.set || '').toLowerCase() === q);
    const s = SORTS[collSort] || SORTS.name, dir = collDir || s.dir;
    return out.slice().sort((a, b) => {
      const x = s.key(a), y = s.key(b);
      if (x == null && y == null) return nome(a, b);
      if (x == null) return 1;
      if (y == null) return -1;
      const r = s.str ? String(x).localeCompare(String(y)) : x - y;
      return r * dir || (s.tie ? s.tie(a, b) * dir : 0) || nome(a, b);
    });
  }

  // Ordinamenti che usano prezzo/colore/tipo: se mancano dati, bottone per scaricarli.
  function drawCollNeed() {
    const box = $('coll-need');
    if (!box) return;
    const s = SORTS[collSort];
    const manca = s && s.needs ? store.loadCollection().filter(c => !c.rarity && !c.nf) : [];
    if (!manca.length) { box.innerHTML = ''; return; }
    box.innerHTML = `<div class="cg-need"><span class="muted">${manca.length} carte senza dati: finiscono in fondo.</span>
      <button class="ghost sm" id="coll-need-go">${SM.ic('refresh')} Scarica dati</button></div>`;
    $('coll-need-go').onclick = async () => {
      const b = $('coll-need-go');
      b.disabled = true;
      await enrichColl(manca, (d, t) => { const x = $('coll-need-go'); if (x) x.textContent = `${d}/${t}…`; });
      updateCollHeader();
      drawCollPage();
    };
  }

  function pagerHtml(pages, n) {
    if (pages <= 1) return `<span class="muted">${n} carte</span>`;
    return `<button class="ghost icon-btn" data-pg="-1" ${collPage === 0 ? 'disabled' : ''} aria-label="Pagina precedente">${SM.ic('back')}</button>
      <span>Pagina <b>${collPage + 1}</b> / ${pages} <small class="muted">· ${n} carte</small></span>
      <button class="ghost icon-btn" data-pg="1" ${collPage >= pages - 1 ? 'disabled' : ''} aria-label="Pagina successiva">${SM.ic('next')}</button>`;
  }

  function drawCollPage(scrollTop) {
    const grid = $('coll-grid');
    if (!grid) return;
    const shown = filteredColl(store.loadCollection());
    const pages = Math.max(1, Math.ceil(shown.length / PAGE));
    collPage = Math.min(Math.max(0, collPage), pages - 1);
    const slice = shown.slice(collPage * PAGE, collPage * PAGE + PAGE);

    const top = $('coll-pg-top'), bot = $('coll-pg-bot');
    top.innerHTML = pagerHtml(pages, shown.length);
    bot.innerHTML = pages > 1 ? pagerHtml(pages, shown.length) : '';
    [top, bot].forEach(p => p.querySelectorAll('[data-pg]').forEach(b => b.onclick = () => {
      collPage += +b.dataset.pg;
      drawCollPage(true);
    }));

    drawCollNeed();
    grid.innerHTML = slice.map(collTile).join('') || '<p class="empty">Nessun risultato.</p>';
    grid.querySelectorAll('.cg-tile').forEach(bindCollTile);
    SM.anim.dissolviTutte(grid);
    if (scrollTop) top.scrollIntoView({ block: 'start' });
    fillCollImages(slice);
  }

  // Valore di mana: da Scryfall se c'è, altrimenti contato dal costo
  // ({2}{G}{G} = 4; X vale 0). null = nessun dato.
  function cmcOf(c) {
    if (typeof c.cmc === 'number') return c.cmc;
    if (!c.manaCost && !c.type) return null;
    const syms = String(c.manaCost || '').split('//')[0].match(/\{[^}]+\}/g) || [];
    return syms.reduce((s, x) => { const t = x.slice(1, -1); if (/^\d+$/.test(t)) return s + +t; if (/^[XYZ]$/i.test(t)) return s; return s + 1; }, 0);
  }

  function collTile(c) {
    const id = idOf(c);
    const p = collSort === 'price' ? store.cardPrice(c) : null;
    // ordinando per prezzo, al posto del numero di collezione si vede il prezzo
    const set = p != null ? (c.set || '—') + ' · ' + eur(p) : (c.set ? c.set + (c.collector ? ' #' + c.collector : '') : '—');
    const attesa = !c.image && !c.nf && !collNoImg.has(id);
    return `<div class="cg-tile" data-id="${esc(id)}">
      <div class="cg-img" data-view title="Vedi carta">
        ${c.image ? `<img src="${esc(c.image)}" alt="${esc(c.name)}" loading="lazy">`
                  : `<span class="cg-ph">${attesa ? '<span class="spinner"></span>' : ''}<span>${esc(c.name)}</span></span>`}
        ${c.foil ? '<span class="cg-foil">FOIL</span>' : ''}
      </div>
      <div class="cg-meta">
        <span class="cg-set" title="${esc(c.setName || '')}">${esc(set)}</span>
        <span class="q"><button data-dec aria-label="Meno uno">−</button><strong>${c.qty}</strong><button data-inc aria-label="Più uno">+</button></span>
      </div>
    </div>`;
  }

  function bindCollTile(tile) {
    const id = () => tile.dataset.id;   // può cambiare quando arrivano i dati Scryfall
    tile.querySelector('[data-view]').onclick = () => { const c = store.loadCollection().find(x => idOf(x) === id()); if (c) openViewer(c); };
    tile.querySelector('[data-inc]').onclick = () => collQty(id(), +1, tile);
    tile.querySelector('[data-dec]').onclick = () => collQty(id(), -1, tile);
  }

  // Quantità aggiornata SUL POSTO: niente ridisegno della pagina a ogni tocco.
  function collQty(id, delta, tile) {
    const coll = store.loadCollection();
    const c = coll.find(x => idOf(x) === id);
    if (!c) return;
    const n = (c.qty || 1) + delta;
    if (n <= 0) {
      if (!confirm(`Togliere ${c.name} dalla collezione?`)) return;
      coll.splice(coll.indexOf(c), 1);
      store.saveCollection(coll);
      SM.anim.esci(tile, () => { updateCollHeader(); drawCollPage(); }, 180);
      return;
    }
    c.qty = n;
    store.saveCollection(coll);
    const s = tile.querySelector('.q strong');
    if (s) { s.textContent = n; s.classList.remove('bump'); void s.offsetWidth; s.classList.add('bump'); }
    updateCollHeader();
  }

  // Scarica da Scryfall (in un'unica richiesta) i dati delle carte della pagina
  // che non hanno ancora l'immagine — tipicamente quelle importate da CSV.
  // Con set + numero arriva la stampa ESATTA. I dati restano salvati: la volta
  // dopo la pagina è istantanea.
  async function fillCollImages(slice) {
    const need = slice.filter(c => !c.image && !c.nf && !collNoImg.has(idOf(c)));
    if (!need.length) return;
    const my = ++collSeq;
    const { changes, merged } = await enrichColl(need);
    changes.forEach(([oldId, c]) => { if (!c) collNoImg.add(oldId); });

    if (my !== collSeq || !$('coll-grid')) return;   // hai già cambiato pagina
    if (merged) { updateCollHeader(); drawCollPage(); return; }
    for (const [oldId, c] of changes) {
      const tile = Array.from($('coll-grid').querySelectorAll('.cg-tile')).find(t => t.dataset.id === oldId);
      if (!tile) continue;
      if (!c) { const sp = tile.querySelector('.spinner'); if (sp) sp.remove(); continue; }
      const nuovo = document.createElement('div');
      nuovo.innerHTML = collTile(c);
      const el = nuovo.firstElementChild;
      tile.replaceWith(el);
      bindCollTile(el);
      SM.anim.dissolviTutte(el);
    }
    updateCollHeader();
  }

  // ---------- Esporta la collezione ----------
  // CSV per Moxfield (file da condividere/salvare), oppure la lista in testo
  // (formato Moxfield, che Archidekt e quasi tutti i siti accettano).
  async function shareFile(fileName, data, mime, title) {
    if (Plugins.Filesystem && Plugins.Share) {
      await Plugins.Filesystem.writeFile({ path: fileName, data, directory: 'CACHE', encoding: 'utf8' });
      const { uri } = await Plugins.Filesystem.getUri({ path: fileName, directory: 'CACHE' });
      await Plugins.Share.share({ title, text: title, files: [uri] });
    } else {
      const blob = new Blob([data], { type: mime + ';charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = fileName; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    }
  }
  function openCollExport() {
    const coll = store.loadCollection();
    if (!coll.length) { alert('La collezione è vuota.'); return; }
    const tot = coll.reduce((s, c) => s + (c.qty || 0), 0);
    const ov = overlay();
    ov.innerHTML = `<div class="lc-sheet">
      <div class="lc-sheet-h"><b>${SM.ic('share')} Esporta la collezione</b><button class="lc-close" data-close>${SM.ic('close')}</button></div>
      <p class="muted imp-hint">${coll.length} carte diverse · ${tot} totali</p>
      <button class="cp-opt" data-ex="csv"><b>${SM.ic('csv')} File CSV (Moxfield)</b><small>Per <i>Collection → Import</i> su Moxfield; lo legge anche Archidekt. Con set, numero e foil.</small></button>
      <button class="cp-opt" data-ex="copy"><b>${SM.ic('clipboard')} Copia come testo</b><small><code>2 Sol Ring (C21) 263</code> — una riga per carta, da incollare dove vuoi.</small></button>
      <button class="cp-opt" data-ex="share"><b>${SM.ic('share')} Condividi testo</b><small>Manda la lista con WhatsApp, mail, Drive…</small></button>
      <p id="ex-msg" class="muted imp-status"></p>
    </div>`;
    SM.nav.openOverlay(ov, 'esporta');
    ov.onclick = async (e) => {
      if (e.target === ov || e.target.closest('[data-close]')) { SM.nav.closeOverlay('esporta'); return; }
      const b = e.target.closest('[data-ex]');
      if (!b) return;
      const msg = ov.querySelector('#ex-msg'), cards = store.loadCollection();
      try {
        if (b.dataset.ex === 'csv') {
          await shareFile('mejik-collezione.csv', moxfield.toCollectionCsv(cards), 'text/csv', 'Collezione MejiK (CSV)');
          msg.innerHTML = SM.ic('ok') + ' CSV creato.';
        } else if (b.dataset.ex === 'copy') {
          await copyText(moxfield.toMoxfield(cards));
          msg.innerHTML = SM.ic('ok') + ' Lista copiata.';
        } else {
          const text = moxfield.toMoxfield(cards);
          if (Plugins.Share) await Plugins.Share.share({ title: 'Collezione MejiK', text });
          else if (navigator.share) await navigator.share({ title: 'Collezione MejiK', text });
          else { await copyText(text); msg.innerHTML = SM.ic('ok') + ' Condivisione non disponibile: lista copiata.'; }
        }
      } catch (err) { if (!/cancel|abort/i.test(String(err && err.message))) msg.textContent = 'Errore: ' + (err.message || err); }
    };
  }

  function openCollImport() {
    SM.importer.open({
      title: 'Aggiungi alla collezione',
      hint: 'Incolla una lista o scegli un file (es. l\'export CSV della collezione).',
      keepsUnresolved: true,
      // Sezione "Cerca carta": una carta alla volta, con edizione/quantità/foil.
      search: {
        apply: (card, qty) => {
          const coll = store.loadCollection();
          const c = { ...card }; delete c.category; delete c.qty;
          store.mergeCard(coll, c, qty);
          if (!store.saveCollection(coll)) throw new Error('memoria piena');
          updateCollHeader();
          if (collShown) drawCollPage(); else drawCollBody();
          const tot = coll.find(x => idOf(x) === idOf(c));
          return `${qty}× ${c.name} (${(c.set || '').toUpperCase()}${c.collector ? ' #' + c.collector : ''})${c.foil ? ' foil' : ''} aggiunta. Ora ne hai ${tot ? tot.qty : qty}.`;
        }
      },
      apply: ({ items, unresolved, bare }) => {
        const coll = store.loadCollection();
        // Le carte che Scryfall non riconosce si tengono comunque (col solo nome):
        // in collezione non si perde niente.
        const tutte = items.map(it => { const card = { ...it.card }; delete card.category; return { card, qty: it.qty }; })
          .concat(unresolved.map(e => ({ card: Object.assign(bare(e), e.foil ? { foil: true } : {}), qty: e.qty })));
        store.mergeMany(coll, tutte);
        if (!store.saveCollection(coll)) throw new Error('memoria piena: la collezione è troppo grande per essere salvata sul telefono');
        renderCollection();
        const n = tutte.reduce((s, it) => s + it.qty, 0);
        return `Aggiunte ${n} carte in collezione` +
          (unresolved.length ? ` (${unresolved.length} non riconosciute da Scryfall, tenute col solo nome)` : '') + '.';
      }
    });
  }

  // ================= MAZZI (Commander) =================
  let openDeckId = null;   // id del mazzo aperto nell'editor (null = elenco)
  let deckFilter = 'all';  // filtro per gruppo nell'editor
  let deckView = 'list';   // 'list' = elenco dettagliato · 'grid' = griglia di immagini
  let deckGroup = 'type';  // 'type' = per tipo · 'cat' = per categoria (Archidekt/Moxfield)

  const loadDeck = id => store.loadDecks().find(d => d.id === id);
  function updateDeck(d) { const all = store.loadDecks(); const i = all.findIndex(x => x.id === d.id); if (i >= 0) all[i] = d; else all.push(d); store.saveDecks(all); }

  const TYPE_ORDER = ['Creature', 'Planeswalker', 'Istantanei', 'Stregonerie', 'Artefatti', 'Incantesimi', 'Battaglie', 'Terre', 'Altro'];
  const NO_CAT = 'Senza categoria';
  // Il tipo è quello della faccia PRINCIPALE. "Aclazotz, Deepest Betrayal //
  // Temple of the Dead" è una creatura che può essere giocata come terra, non
  // una terra: senza questo taglio finiva fra le Terre.
  const frontType = t => String(t || '').split('//')[0];

  // Ha una faccia terra sul RETRO? Serve a contare le "terre aggiuntive"
  // (le MDFC che allargano la base di mana senza occupare uno slot terra).
  function hasLandBack(type) {
    const parti = String(type || '').split('//');
    return parti.length > 1 && parti.slice(1).some(p => /\bland\b/i.test(p));
  }

  function typeGroup(type) {
    const t = frontType(type).toLowerCase();
    if (t.includes('land')) return 'Terre';
    if (t.includes('creature')) return 'Creature';
    if (t.includes('planeswalker')) return 'Planeswalker';
    if (t.includes('instant')) return 'Istantanei';
    if (t.includes('sorcery')) return 'Stregonerie';
    if (t.includes('artifact')) return 'Artefatti';
    if (t.includes('enchantment')) return 'Incantesimi';
    if (t.includes('battle')) return 'Battaglie';
    return 'Altro';
  }

  // Tutti i conteggi dell'editor in un posto solo (usato dal disegno e
  // dall'aggiornamento sul posto delle quantità).
  function groupInfo(d) {
    const cmd = d.cards.find(c => idOf(c) === d.commander) || null;
    const nonCmd = d.cards.filter(c => idOf(c) !== d.commander);
    const total = d.cards.reduce((s, c) => s + (c.qty || 0), 0);
    const hasCats = nonCmd.some(c => c.category);
    const mode = deckGroup === 'cat' ? 'cat' : 'type';
    const groupOf = c => mode === 'cat' ? (c.category || NO_CAT) : typeGroup(c.type);

    const counts = {};
    let extra = 0;   // carte contate altrove ma con una faccia terra
    for (const c of nonCmd) {
      const g = groupOf(c);
      counts[g] = (counts[g] || 0) + (c.qty || 0);
      if (mode === 'type' && g !== 'Terre' && hasLandBack(c.type)) extra += (c.qty || 0);
    }
    // "37+1": 37 terre vere più una carta che ha anche una faccia terra.
    const conta = g => (g === 'Terre' && extra) ? `${counts[g] || 0}+${extra}` : String(counts[g] || 0);
    const gruppi = mode === 'type'
      ? TYPE_ORDER.filter(g => counts[g] || (g === 'Terre' && extra))   // le Terre anche se solo "aggiuntive"
      : Object.keys(counts).sort((a, b) => (a === NO_CAT) - (b === NO_CAT) || a.localeCompare(b));
    const nMain = total - (cmd ? (cmd.qty || 1) : 0);
    return { cmd, nonCmd, total, hasCats, mode, groupOf, counts, conta, gruppi, nMain };
  }

  function renderDecks() {
    if (openDeckId != null) { const d = loadDeck(openDeckId); if (d) return renderDeckEditor(d); openDeckId = null; }
    const decks = store.loadDecks();
    const rows = decks.map(d => {
      const n = d.cards.reduce((s, c) => s + (c.qty || 0), 0);
      const cmd = d.cards.find(x => idOf(x) === d.commander);
      // Davanti al nome: illustrazione del comandante (riquadro vuoto se non c'è).
      const img = cmd && cmd.image
        ? `<span class="dl-cmd" style="background-image:url('${esc(cmd.image)}')"></span>`
        : `<span class="dl-cmd dl-cmd-no">${SM.ic('crown')}</span>`;
      return `<li data-deck="${esc(d.id)}" class="dl-row">
        ${img}
        <span class="name">${esc(d.name)}<small>${cmd ? SM.ic('crown') + ' ' + esc(cmd.name) + ' · ' : 'Nessun comandante · '}${n} carte</small></span>
        <button class="del" data-del="${esc(d.id)}" title="Elimina">${SM.ic('trash')}</button></li>`;
    }).join('') || '<li class="empty">Nessun mazzo. Creane uno o importalo!</li>';

    $('sub-decks').innerHTML = `
      <div class="btn-row deck-acts">
        <button id="deck-new" class="secondary sm">${SM.ic('plus')} Nuovo mazzo</button>
        <button id="deck-imp" class="secondary sm">${SM.ic('import')} Importa</button>
      </div>
      <ul class="card-list deck-list">${rows}</ul>`;

    $('deck-new').onclick = () => newDeck(false);
    $('deck-imp').onclick = () => newDeck(true);
    $('sub-decks').querySelectorAll('li[data-deck]').forEach(li => {
      li.onclick = (e) => { if (e.target.closest('[data-del]')) return; apriMazzo(li.dataset.deck); };
    });
    $('sub-decks').querySelectorAll('[data-del]').forEach(b => b.onclick = (e) => {
      e.stopPropagation();
      if (confirm('Eliminare questo mazzo?')) { store.saveDecks(store.loadDecks().filter(d => d.id !== b.dataset.del)); renderDecks(); }
    });
  }

  // Aprire un mazzo è una "pagina": il tasto indietro torna all'elenco.
  function apriMazzo(id) {
    openDeckId = id;
    deckFilter = 'all';
    sideOpen = false;
    dsSel = null;
    renderDecks();
    SM.nav.push('mazzo', () => { openDeckId = null; renderDecks(); });
  }
  function chiudiMazzo() { SM.nav.pop('mazzo'); }

  // `importa` = crea il mazzo e apre subito l'import.
  function newDeck(importa) {
    const name = prompt('Nome del mazzo:');
    if (!name || !name.trim()) return;
    const d = { id: 'd' + Date.now(), name: name.trim().slice(0, 40), commander: null, cards: [] };
    const all = store.loadDecks(); all.push(d); store.saveDecks(all);
    apriMazzo(d.id);
    if (importa) openDeckImport(d.id);
  }

  // Muta il mazzo in modo sicuro (ricarica → modifica → salva → ridisegna l'editor).
  function deckMutate(deckId, fn) { const d = loadDeck(deckId); if (!d) return; fn(d); updateDeck(d); renderDeckEditor(loadDeck(deckId)); }

  // Tre aree per mazzo: 'main' (d.cards, le 100), 'side' (d.side) e 'maybe'
  // (d.maybe). Sideboard e maybeboard NON contano nel mazzo né negli export.
  // Sono array separati: la stessa stampa può stare sia nel mazzo sia in side.
  const BOARD_KEY = { main: 'cards', side: 'side', maybe: 'maybe' };
  const BOARD_NAME = { main: 'Mazzo', side: 'Sideboard', maybe: 'Maybeboard' };
  function listOf(d, board) { const k = BOARD_KEY[board || 'main']; if (!Array.isArray(d[k])) d[k] = []; return d[k]; }
  const sumQty = a => (a || []).reduce((s, c) => s + (c.qty || 0), 0);

  function changeQty(deckId, id, delta, board) {
    deckMutate(deckId, d => {
      const L = listOf(d, board), c = L.find(x => idOf(x) === id);
      if (!c) return;
      c.qty = (c.qty || 1) + delta;
      if (c.qty <= 0) { L.splice(L.indexOf(c), 1); if ((board || 'main') === 'main' && d.commander === id) d.commander = null; }
    });
  }
  function delCard(deckId, id, board) {
    deckMutate(deckId, d => {
      const L = listOf(d, board), i = L.findIndex(x => idOf(x) === id);
      if (i >= 0) L.splice(i, 1);
      if ((board || 'main') === 'main' && d.commander === id) d.commander = null;
    });
  }
  // Sposta TUTTE le copie di una carta da un'area all'altra.
  function moveCard(deckId, id, from, to) {
    deckMutate(deckId, d => {
      const L = listOf(d, from), i = L.findIndex(x => idOf(x) === id);
      if (i < 0) return;
      const c = L.splice(i, 1)[0];
      if (from === 'main' && d.commander === id) d.commander = null;
      store.mergeCard(listOf(d, to), c, c.qty || 1);
    });
  }
  const rowOf = (id, board) => Array.from($('sub-decks').querySelectorAll('.dk-row, .dk-tile'))
    .find(r => r.dataset.id === id && (r.dataset.board || 'main') === (board || 'main')) || null;

  // Quantità: aggiorna il numero SUL POSTO invece di ridisegnare l'intera lista.
  // Con un mazzo Commander sono ~100 righe: ricostruirle a ogni tocco di "+"
  // faceva sobbalzare lo scorrimento. Si ridisegna solo quando la carta sparisce.
  // Ritorna la nuova quantità (0 = tolta).
  function cambiaQta(deckId, id, delta, board) {
    const d = loadDeck(deckId);
    if (!d) return 0;
    const c = listOf(d, board).find(x => idOf(x) === id);
    if (!c) return 0;
    const nuova = (c.qty || 1) + delta;
    const row = rowOf(id, board);
    if (nuova <= 0) {
      if (row) SM.anim.esci(row, () => changeQty(deckId, id, delta, board), 180); else changeQty(deckId, id, delta, board);
      return 0;
    }
    c.qty = nuova;
    updateDeck(d);
    const n = row && row.querySelector('.dk-qn, .dk-qty');
    if (n) {
      n.textContent = nuova > 1 ? nuova + '×' : '';
      n.classList.remove('bump'); void n.offsetWidth; n.classList.add('bump');
    }
    if ((board || 'main') === 'main') aggiornaConteggi(d);
    else renderDeckEditor(loadDeck(deckId));   // i contatori di side/maybe stanno nel bottone
    return nuova;
  }

  // Ricalcola solo i numeri che stanno in giro per l'editor (totale e conteggi
  // di gruppo), senza toccare le righe.
  function aggiornaConteggi(d) {
    const el = $('sub-decks');
    if (!el) return;
    const gi = groupInfo(d);
    const cnt = el.querySelector('.dk-count');
    if (cnt) cnt.textContent = `${gi.total}/100`;
    if (deckStatsOpen && !deckStatsBusy && $('dk-stats-b')) $('dk-stats-b').innerHTML = deckStatsHtml(d);
    el.querySelectorAll('.dk-gh[data-g]').forEach(h => {
      const s = h.querySelector('span');
      if (s && gi.counts[h.dataset.g] !== undefined) s.textContent = gi.conta(h.dataset.g);
    });
    const sel = $('dk-type');
    if (sel) {
      sel.querySelectorAll('option').forEach(o => {
        const v = o.getAttribute('value');
        if (v === 'all') o.textContent = `Tutte le carte · ${gi.nMain}`;
        else if (gi.counts[v] !== undefined) o.textContent = `${v} · ${gi.conta(v)}`;
      });
      SM.dropdown.refresh(sel);   // l'etichetta della tendina segue i conteggi
    }
  }

  // Un comandante alla volta: se ce n'è già uno diverso, non si sostituisce di
  // nascosto — va tolto prima.
  function setCommander(deckId, id) {
    const d = loadDeck(deckId);
    if (!d) return;
    if (d.commander && d.commander !== id) {
      alert('Questo mazzo ha già un comandante. Toglilo dalla scheda in alto per sceglierne un altro.');
      return;
    }
    deckMutate(deckId, dd => { dd.commander = dd.commander === id ? null : id; });
  }

  // Aggiunge una carta al mazzo; se manca tipo/immagine (es. da CSV) prova ad arricchirla via Scryfall.
  async function addCardToDeck(deckId, card) {
    let c = card;
    if (!c.type || !c.image) {
      try {
        let full = (c.set && c.collector) ? await scryfall.cardBySetNumber(c.set, c.collector) : null;
        if (!full) full = await scryfall.cardByName(c.name);
        if (full) c = full;
      } catch { /* offline: si aggiunge com'è */ }
    }
    deckMutate(deckId, d => { store.mergeCard(d.cards, c, 1); });
  }

  function renderDeckEditor(d) {
    // In collezione: 'exact' = stessa stampa (set + numero) → pallino verde;
    // 'other' = la carta c'è ma con un'altra art/edizione → pallino giallo; false = non c'è.
    const coll = store.loadCollection();
    const collNames = new Set(coll.map(c => (c.name || '').toLowerCase()));
    const collPrints = new Set(coll.map(c => idOf(c)));
    const owned = c => {
      if (!collNames.has((c.name || '').toLowerCase())) return false;
      if (!c.set || collPrints.has(idOf(c))) return 'exact';
      return 'other';
    };
    const gi = groupInfo(d);
    if (deckFilter !== 'all' && !gi.counts[deckFilter]) deckFilter = 'all';
    // Identità di colore (prima di costruire le righe: le usa deckRow/deckTile).
    fuoriCI = offIdentity(d);

    // Filtro a tendina: una voce per gruppo presente nel mazzo, col conteggio.
    const opts = [`<option value="all"${deckFilter === 'all' ? ' selected' : ''}>Tutte le carte · ${gi.nMain}</option>`]
      .concat(gi.gruppi.map(g =>
        `<option value="${esc(g)}"${deckFilter === g ? ' selected' : ''}>${esc(g)} · ${gi.conta(g)}</option>`)).join('');

    // La vista (elenco / griglia) è indipendente dal filtro e dal raggruppamento.
    const mostra = items => deckView === 'grid'
      ? `<div class="dk-grid">${items.map(c => deckTile(c, owned(c))).join('')}</div>`
      : items.map(c => deckRow(c, owned(c), gi.mode)).join('');

    let body;
    if (!gi.nonCmd.length) {
      body = '<p class="muted">Nessuna carta. Cercane una qui sopra, importala o aggiungila dalla collezione.</p>';
    } else if (deckFilter === 'all') {
      body = gi.gruppi.map(g => {
        const items = gi.nonCmd.filter(c => gi.groupOf(c) === g);
        if (!items.length) return '';
        return `<div class="dk-group"><div class="dk-gh" data-g="${esc(g)}">${esc(g)}<span>${gi.conta(g)}</span></div>${mostra(items)}</div>`;
      }).join('');
    } else {
      const items = gi.nonCmd.filter(c => gi.groupOf(c) === deckFilter);
      body = items.length ? mostra(items) : '<p class="muted">Nessuna carta in questo gruppo.</p>';
    }

    const cmd = gi.cmd;
    const nomiFuori = d.cards.filter(c => fuoriCI.has(idOf(c))).map(c => c.name);
    const avvisoCI = nomiFuori.length ? `<div class="dk-ci-warn" role="alert">${SM.ic('warn')}
        <span><b>${nomiFuori.length} ${nomiFuori.length === 1 ? 'carta fuori' : 'carte fuori'} dall'identità di colore</b> di ${esc(cmd.name)}
        (${ciHtml(cmd.colorIdentity)}): ${esc(nomiFuori.slice(0, 4).join(', '))}${nomiFuori.length > 4 ? '…' : ''}. In Commander non sono giocabili.</span></div>` : '';
    const cmdSlot = cmd
      ? `${cmd.image ? `<img class="dk-cmd-img" src="${esc(cmd.image)}" alt="">` : ''}
         <div class="dk-cmd-info" data-cmdview><span class="muted">${SM.ic('crown')} Comandante</span><b>${esc(cmd.name)}</b></div>
         <button class="ghost icon-btn dk-cmd-x" id="dk-cmd-clear" title="Togli comandante" aria-label="Togli comandante">${SM.ic('close')}</button>`
      : `<span class="muted">${SM.ic('crown')} Nessun comandante — tocca ${SM.ic('dots')} su una carta per designarla.</span>`;

    $('sub-decks').innerHTML = `
      <div class="dk-top">
        <button id="dk-back" class="ghost icon-btn" title="Torna ai mazzi" aria-label="Torna ai mazzi">${SM.ic('back')}</button>
        <b class="dk-title" id="dk-title" title="Tocca per rinominare">${esc(d.name)}</b>
        <span class="dk-count">${gi.total}/100</span>
      </div>
      <div class="dk-cmd">${cmdSlot}</div>
      ${avvisoCI}
      <div class="dk-add">
        <input id="dk-search" class="search-in" placeholder="Aggiungi una carta…" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="done">
      </div>
      <div class="tools tools6">
        <button id="dk-from-coll" class="tool" title="Aggiungi dalla collezione">${SM.ic('collection')}<span class="tool-l">Collezione</span></button>
        <button id="dk-import" class="tool" title="Importa (Moxfield, Archidekt, CSV…)">${SM.ic('import')}<span class="tool-l">Importa</span></button>
        <button id="dk-combos" class="tool" title="Trova combo (Commander Spellbook)">${SM.ic('combo')}<span class="tool-l">Combo</span></button>
        <button id="dk-copy" class="tool" title="Copia la lista (formato Moxfield)">${SM.ic('clipboard')}<span class="tool-l">Copia</span></button>
        <button id="dk-cm" class="tool" title="Compra su Cardmarket (Wants)">${SM.ic('cart')}<span class="tool-l">Compra</span></button>
        <button id="dk-hand" class="tool" title="Mano di prova (pesca 7 carte)">${SM.ic('hand')}<span class="tool-l">Mano</span></button>
      </div>
      <div class="dk-filter">
        <div class="seg2" role="group" aria-label="Raggruppa per">
          <button data-gm="type" class="${gi.mode === 'type' ? 'on' : ''}">Tipo</button>
          <button data-gm="cat" class="${gi.mode === 'cat' ? 'on' : ''}">Categoria</button>
        </div>
        <select id="dk-type" class="select dk-select" aria-label="Filtra">${opts}</select>
        <button id="dk-view" class="ghost icon-btn" aria-label="Cambia vista"
                title="${deckView === 'grid' ? 'Vedi come elenco' : 'Vedi come griglia'}">${SM.ic(deckView === 'grid' ? 'rows' : 'grid')}</button>
      </div>
      ${gi.mode === 'cat' && gi.nonCmd.length ? `<p class="muted dk-hint">${SM.ic('info')} Tieni premuta una carta e trascinala su una categoria.</p>` : ''}
      <div id="dk-body">${body}</div>
      ${sideHtml(d, owned)}
      <details id="dk-stats" class="stats-block dk-stats"${deckStatsOpen ? ' open' : ''}>
        <summary>${SM.ic('chart')} Statistiche del mazzo</summary>
        <div id="dk-stats-b"></div>
      </details>`;

    bindDeckEditor(d);
  }

  // ---------- Statistiche del mazzo (stile Archidekt) ----------
  // Curva di mana, CMC medio e massimo, simboli colorati (pip) e fonti di mana
  // per colore. Le carte salvate prima di questa versione non hanno CMC e
  // "mana prodotto": aprendo il blocco si completano da Scryfall in blocco.
  let deckStatsOpen = false, deckStatsBusy = false;
  const COL_NAME = { W: 'Bianco', U: 'Blu', B: 'Nero', R: 'Rosso', G: 'Verde', C: 'Incolore' };

  async function drawDeckStats(deckId) {
    const b = $('dk-stats-b');
    if (!b) return;
    const d = loadDeck(deckId);
    if (!d) return;
    const need = d.cards.filter(c => c.cmc === undefined);
    if (need.length && !deckStatsBusy) {
      deckStatsBusy = true;
      b.innerHTML = `<p class="muted"><span class="spinner"></span> <span id="ds-msg">Completo i dati di ${need.length} carte da Scryfall…</span></p>`;
      let res = [];
      try {
        res = await scryfall.resolveMany(need.map(c => ({ name: c.name, set: c.set, collector: c.collector, sid: '' })),
          (x, t) => { const m = $('ds-msg'); if (m) m.textContent = `Completo i dati da Scryfall… ${x}/${t}`; });
      } catch (e) { res = []; }
      const online = res.some(Boolean);
      const dd = loadDeck(deckId);
      if (dd) {
        need.forEach((c, i) => {
          const x = dd.cards.find(y => idOf(y) === idOf(c)), r = res[i];
          if (!x) return;
          if (r) {
            x.cmc = r.cmc != null ? r.cmc : (cmcOf(x) || 0);
            if (r.producedMana) x.producedMana = r.producedMana;
            if (!x.manaCost && r.manaCost) x.manaCost = r.manaCost;
            if (!x.type && r.type) x.type = r.type;
          } else if (online) x.cmc = cmcOf(x) || 0;   // non trovata: si conta dal costo
        });
        updateDeck(dd);
      }
      deckStatsBusy = false;
      if (!online) {
        b.innerHTML = deckStatsHtml(loadDeck(deckId)) + `<p class="muted st-note">${SM.ic('hourglass')} Offline: le fonti di mana di alcune carte mancano, riapri con internet.</p>`;
        return;
      }
    }
    b.innerHTML = deckStatsHtml(loadDeck(deckId));
  }

  // Colonna della curva toccata (mostra sotto le carte di quel costo); null = nessuna.
  let dsSel = null;

  function deckStatsHtml(d) {
    const cards = d.cards;   // solo il mazzo vero (comandante compreso), niente side/maybe
    const isLand = c => /\bland\b/i.test(frontType(c.type));
    const q = c => c.qty || 1;
    const spells = cards.filter(c => !isLand(c));
    const lands = cards.filter(isLand).reduce((s, c) => s + q(c), 0);
    // MDFC con una faccia terra (contano come magie, ma allargano la base di mana)
    const landBack = spells.filter(c => hasLandBack(c.type)).reduce((s, c) => s + q(c), 0);
    const nSpells = spells.reduce((s, c) => s + q(c), 0);
    const mv = c => cmcOf(c) || 0;
    const totale = cards.reduce((s, c) => s + mv(c) * q(c), 0);            // mana totale del mazzo
    const avg = nSpells ? spells.reduce((s, c) => s + mv(c) * q(c), 0) / nSpells : 0;
    const valore = cards.reduce((s, c) => { const p = store.cardPrice(c); return s + (p != null ? p * q(c) : 0); }, 0);
    const fmtN = n => (Math.round(n * 100) / 100).toString().replace('.', ',');

    // curva: 0..6 e 7+ (solo magie, comandante compreso)
    const bucket = c => Math.min(7, Math.floor(mv(c)));
    const curva = Array(8).fill(0);
    spells.forEach(c => { curva[bucket(c)] += q(c); });
    const cMax = Math.max(1, ...curva);
    const sel = dsSel != null && curva[dsSel] ? dsSel : null;
    const carteSel = sel == null ? [] : spells.filter(c => bucket(c) === sel).sort((a, b) => mv(a) - mv(b) || a.name.localeCompare(b.name));

    // Colori ammessi = identità del comandante. Una terra che "produce" W in un
    // mazzo U/B/R non conta come fonte di W: quel mana non serve a niente.
    const cmd = cards.find(c => idOf(c) === d.commander);
    const ci = cmd && haDati(cmd) && Array.isArray(cmd.colorIdentity) ? cmd.colorIdentity : null;
    const ammessi = new Set(ci ? [...ci, 'C'] : ['W', 'U', 'B', 'R', 'G', 'C']);

    // pip: simboli colorati nei costi (ibridi per entrambi, phyrexiani compresi); {C} = incolore
    const pip = { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 }, src = { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 };
    let nSrc = 0;
    cards.forEach(c => {
      (String(c.manaCost || '').match(/\{[^}]+\}/g) || []).forEach(s => {
        const t = s.slice(1, -1).toUpperCase();
        if (t === 'C') { pip.C += q(c); return; }
        new Set(t.split('/')).forEach(p => { if (pip[p] !== undefined && p !== 'C') pip[p] += q(c); });
      });
      const prod = (c.producedMana || []).filter(m => ammessi.has(m));
      prod.forEach(m => { src[m] += q(c); });
      if (prod.length) nSrc += q(c);
    });
    const colori = ['W', 'U', 'B', 'R', 'G', 'C'].filter(k => ammessi.has(k) && (k !== 'C' || pip.C || src.C));
    const totPip = colori.reduce((s, k) => s + pip[k], 0) || 1;
    const totSrc = colori.reduce((s, k) => s + src[k], 0) || 1;

    const barra = (n, tot, k) => `<span class="ds-bar"><span style="width:${Math.round(n / tot * 100)}%;background:${MANA_COL[k]}"></span></span><b>${n}</b><small>${Math.round(n / tot * 100)}%</small>`;
    return `<div class="stat-cards ds-cards">
        <div class="stat-box"><span class="stat-num">${fmtN(totale)}</span><span class="stat-lbl">mana totale</span></div>
        <div class="stat-box"><span class="stat-num">${avg.toFixed(2).replace('.', ',')}</span><span class="stat-lbl">costo medio (senza terre)</span></div>
        <div class="stat-box"><span class="stat-num">${lands}${landBack ? '+' + landBack : ''}</span><span class="stat-lbl">terre</span></div>
        <div class="ds-pair">
          <div class="stat-box"><span class="stat-num">${nSrc}</span><span class="stat-lbl">fonti di mana</span></div>
          <div class="stat-box"><span class="stat-num">${eur(valore)}</span><span class="stat-lbl">valore (Cardmarket)</span></div>
        </div>
      </div>
      <h3 class="stat-h">Curva di mana <small class="muted">· ${nSpells} magie · tocca una colonna</small></h3>
      <div class="ds-curve">${curva.map((n, i) => `<button class="ds-cv${sel === i ? ' on' : ''}" data-cv="${i}" ${n ? '' : 'disabled'} aria-label="Costo ${i === 7 ? '7 o più' : i}: ${n} carte">
          <small>${n || ''}</small><span style="height:${Math.round(n / cMax * 100)}%"></span><b>${i === 7 ? '7+' : i}</b></button>`).join('')}</div>
      ${sel != null ? `<div class="ds-sel">
          <div class="ds-sel-h">Costo ${sel === 7 ? '7 o più' : sel} · ${curva[sel]} carte</div>
          ${carteSel.map(c => `<button class="ds-sel-r" data-ds-card="${esc(idOf(c))}"><span>${q(c) > 1 ? q(c) + '× ' : ''}${esc(c.name)}</span><span class="dk-mana-w">${manaHtml(c.manaCost)}</span></button>`).join('')}
        </div>` : ''}
      <h3 class="stat-h">Colori: simboli e fonti${ci ? ` <small class="muted">· identità ${ciHtml(ci)}</small>` : ''}</h3>
      ${colori.length ? `<div class="ds-colh"><span></span><span>Simboli nel costo</span><span>Fonti di mana</span></div>
        ${colori.map(k => `<div class="ds-col"><span class="ds-cn">${k === 'C' ? '<i class="mn mn-g">◇</i>' : `<i class="mn" style="background:${MANA_COL[k]}"></i>`}${COL_NAME[k]}</span>
          <span class="ds-cell">${barra(pip[k], totPip, k)}</span><span class="ds-cell">${barra(src[k], totSrc, k)}</span></div>`).join('')}`
        : '<p class="muted">—</p>'}`;
  }

  // In fondo al mazzo: un bottone apre/chiude Sideboard e Maybeboard (non contate).
  let sideOpen = false;
  function sideHtml(d, owned) {
    const side = d.side || [], maybe = d.maybe || [];
    const nS = sumQty(side), nM = sumQty(maybe);
    const gruppo = (board, arr) => `
      <div class="dk-gh dk-gh-side">${BOARD_NAME[board]}<span>${sumQty(arr)}</span></div>
      ${arr.length ? arr.map(c => deckRow(c, owned(c), 'type', board)).join('')
                   : `<p class="muted dk-side-empty">Vuota. Per spostare qui una carta usa ${SM.ic('dots')} → <i>Sposta in ${BOARD_NAME[board]}</i>.</p>`}`;
    return `<div class="dk-sidebox">
      <button id="dk-side-t" class="dk-side-t${sideOpen ? ' open' : ''}" aria-expanded="${sideOpen}">
        ${SM.ic('layers')}<span class="dk-side-l">Sideboard · Maybeboard</span>
        <span class="dk-side-n">${nS} · ${nM}</span>${SM.ic('down', 'fold-c')}
      </button>
      ${sideOpen ? `<div class="dk-side"><p class="muted dk-side-note">Non contano nel mazzo né nella lista copiata.</p>${gruppo('side', side)}${gruppo('maybe', maybe)}</div>` : ''}
    </div>`;
  }

  // Costo di mana: i numeri (generico, X) si scrivono e basta; ogni simbolo
  // colorato è un cerchio DEL SUO COLORE — {G}{G} = due cerchi verdi.
  // Ibridi = cerchio diviso a metà; {C} incolore = cerchio grigio.
  const MANA_COL = { W: '#f3ecc8', U: '#3f8fd8', B: '#4a4250', R: '#e0533c', G: '#33a35f', C: '#b9b3ae', S: '#d9eef7' };
  function manaHtml(cost) {
    const syms = String(cost || '').match(/\{[^}]+\}/g) || [];
    const out = [];
    syms.forEach(s => {
      const t = s.slice(1, -1).toUpperCase();
      // generico (numero) e X: cerchio grigio, stessa misura dei colori, cifra nera
      if (/^(\d+|X|Y|Z)$/.test(t)) { out.push(`<i class="mn mn-g">${esc(t)}</i>`); return; }
      if (t === 'C') { out.push('<i class="mn mn-g" title="Incolore">◇</i>'); return; }   // mana incolore {C}
      const parti = t.split('/').filter(p => p !== 'P');
      const fi = parti.map(p => MANA_COL[p] || (/^\d+$/.test(p) ? '#b9b3ae' : null)).filter(Boolean);
      const phy = t.includes('/P');
      const bg = fi.length >= 2 ? `linear-gradient(135deg, ${fi[0]} 50%, ${fi[1]} 50%)` : (fi[0] || '#b9b3ae');
      out.push(`<i class="mn${phy ? ' mn-p' : ''}" style="background:${bg}" title="${esc(t)}"></i>`);
    });
    return out.join('');
  }

  // ---------- Identità di colore ----------
  // Si controlla solo se il comandante ha i dati di Scryfall; le carte senza
  // dati (import CSV mai completati) non vengono segnalate.
  let fuoriCI = new Set();
  const haDati = c => !!(c.rarity || c.type || (c.colorIdentity && c.colorIdentity.length));
  function offIdentity(d) {
    const cmd = d.cards.find(c => idOf(c) === d.commander);
    const out = new Set();
    if (!cmd || !haDati(cmd) || !Array.isArray(cmd.colorIdentity)) return out;
    const ci = new Set(cmd.colorIdentity);
    d.cards.forEach(c => {
      if (idOf(c) === d.commander || !haDati(c)) return;
      if ((c.colorIdentity || []).some(x => !ci.has(x))) out.add(idOf(c));
    });
    return out;
  }
  const ciHtml = ci => (ci && ci.length ? ci : ['C']).map(k => `<i class="mn" style="background:${MANA_COL[k] || MANA_COL.C}"></i>`).join('');

  // Riga compatta: miniatura, nome, sottotitolo, mana e UN solo bottone "⋯"
  // (quantità, comandante, categoria e rimozione stanno nel foglio azioni).
  function deckRow(c, isOwned, mode, board) {
    const id = idOf(c);
    const edizione = c.set ? c.set.toUpperCase() + (c.collector ? ' #' + c.collector : '') : '';
    const tipo = (c.type || '').split('—')[0].trim();
    // in vista "per categoria" il sottotitolo dice il tipo; in vista "per tipo" la categoria
    const sotto = [mode === 'type' && c.category ? c.category : tipo, edizione].filter(Boolean).join(' · ');
    // La miniatura mostra l'illustrazione: l'immagine è quella della carta
    // intera, inquadrata sulla parte alta con background-position.
    const art = c.image
      ? `<span class="dk-art" style="background-image:url('${esc(c.image)}')"></span>`
      : `<span class="dk-art dk-art-no">${SM.ic('cards')}</span>`;

    const fuori = (board || 'main') === 'main' && fuoriCI.has(id);
    return `<div class="dk-row${isOwned ? ' owned' : ''}${isOwned === 'other' ? ' other' : ''}${fuori ? ' offci' : ''}" data-id="${esc(id)}" data-board="${board || 'main'}"${fuori ? ' title="Fuori dall\'identità di colore del comandante"' : ''}>
      <span class="dk-artwrap" data-view title="Vedi carta">
        ${art}
        ${ownTick(isOwned, 'dk-own')}
      </span>
      <span class="dk-info" data-view>
        <b class="dk-nm"><span class="dk-qn">${c.qty > 1 ? c.qty + '×' : ''}</span>${esc(c.name)}</b>
        <small class="dk-sub">${fuori ? `<span class="dk-ci-tag">${SM.ic('warn')} fuori identità</span> · ` : ''}${esc(sotto)}</small>
      </span>
      <span class="dk-mana-w">${manaHtml(c.manaCost || c.cost)}</span>
      <button class="dk-more" data-more title="Azioni" aria-label="Azioni su ${esc(c.name)}">${SM.ic('dots')}</button>
    </div>`;
  }

  // Pallino "in collezione": verde = stessa stampa, giallo = altra art, vuoto = non c'è.
  function ownTick(isOwned, cls) {
    const stato = isOwned === 'exact' ? 'yes' : isOwned === 'other' ? 'alt' : 'no';
    const tit = { yes: 'In collezione (questa stampa)', alt: 'In collezione con un\'altra art/edizione', no: 'Non in collezione' }[stato];
    return `<span class="${cls ? cls + ' ' : ''}tick ${stato}" title="${tit}">${isOwned ? SM.ic('okFill') : SM.ic('circle')}</span>`;
  }

  function deckTile(c, isOwned) {
    const id = idOf(c);
    return `<div class="dk-tile${fuoriCI.has(id) ? ' offci' : ''}" data-id="${esc(id)}" data-board="main" title="${esc(c.name)}">
      ${c.image ? `<img src="${esc(c.image)}" alt="${esc(c.name)}" loading="lazy">` : `<div class="dk-noimg">${esc(c.name)}</div>`}
      ${ownTick(isOwned, '')}
      <span class="dk-qty">${c.qty > 1 ? c.qty + '×' : ''}</span>
    </div>`;
  }

  // Foglio azioni di una carta del mazzo.
  function openCardActions(deckId, id, board) {
    board = board || 'main';
    const d = loadDeck(deckId);
    if (!d) return;
    const c = listOf(d, board).find(x => idOf(x) === id);
    if (!c) return;
    const main = board === 'main';
    const isCmd = main && d.commander === id, cmdPreso = !!d.commander && !isCmd;
    const altre = ['main', 'side', 'maybe'].filter(b => b !== board);
    const ov = overlay();
    ov.innerHTML = `<div class="lc-sheet">
      <div class="lc-sheet-h"><b class="ca-t">${esc(c.name)}${main ? '' : ` <small class="muted">· ${BOARD_NAME[board]}</small>`}</b><button class="lc-close" data-close>${SM.ic('close')}</button></div>
      <div class="lc-row2"><span class="lc-row-l">Quantità</span>
        <span class="q ca-q"><button data-d="-1" aria-label="Meno uno">−</button><strong id="ca-q">${c.qty}</strong><button data-d="1" aria-label="Più uno">+</button></span></div>
      <div class="ca-acts">
        <button class="secondary" data-act="view">${SM.ic('eye')} Vedi carta</button>
        ${main ? `<button class="secondary" data-act="cmd" ${cmdPreso ? 'disabled' : ''}>${SM.ic('crown')} ${isCmd ? 'Togli comandante' : 'Comandante'}</button>` : ''}
        <button class="secondary" data-act="cat">${SM.ic('tag')} ${c.category ? esc(c.category) : 'Categoria'}</button>
        <button class="ghost danger" data-act="del">${SM.ic('trash')} Rimuovi</button>
      </div>
      <div class="lc-sec-t">Sposta in</div>
      <div class="ca-move">${altre.map(b => `<button class="ghost sm" data-move="${b}">${SM.ic(b === 'main' ? 'layers' : 'next')} ${BOARD_NAME[b]}</button>`).join('')}</div>
      ${main && cmdPreso ? '<p class="muted ca-note">C’è già un comandante: toglilo dalla scheda in alto per sceglierne un altro.</p>' : ''}
    </div>`;
    SM.nav.openOverlay(ov, 'azioni-carta');
    const chiudi = () => SM.nav.closeOverlay('azioni-carta');
    ov.onclick = (e) => { if (e.target === ov || e.target.closest('[data-close]')) chiudi(); };

    ov.querySelectorAll('[data-d]').forEach(b => b.onclick = () => {
      const n = cambiaQta(deckId, id, +b.dataset.d, board);
      if (n <= 0) chiudi(); else ov.querySelector('#ca-q').textContent = n;
    });
    ov.querySelector('[data-act="view"]').onclick = () => { chiudi(); openDeckCard(deckId, id, board); };
    const cb = ov.querySelector('[data-act="cmd"]');
    if (cb) cb.onclick = () => { chiudi(); setCommander(deckId, id); };
    ov.querySelector('[data-act="cat"]').onclick = () => {
      const v = prompt('Categoria della carta (vuoto = nessuna):', c.category || '');
      if (v === null) return;
      chiudi();
      deckMutate(deckId, dd => { const x = listOf(dd, board).find(y => idOf(y) === id); if (x) { if (v.trim()) x.category = v.trim().slice(0, 30); else delete x.category; } });
    };
    ov.querySelector('[data-act="del"]').onclick = () => {
      chiudi();
      const row = rowOf(id, board);
      if (row) SM.anim.esci(row, () => delCard(deckId, id, board), 180); else delCard(deckId, id, board);
    };
    ov.querySelectorAll('[data-move]').forEach(b => b.onclick = () => {
      chiudi();
      if (b.dataset.move !== 'main') sideOpen = true;   // fai vedere dove è finita
      moveCard(deckId, id, board, b.dataset.move);
    });
  }

  // ---------- Carta del mazzo: immagine in cornice viola + scorciatoie ----------
  // Tocco su una carta del mazzo → immagine grande. Da qui: cambiare ART
  // (tutte le stampe, col prezzo), AGGIUNGERLA ALLA COLLEZIONE (quella stampa)
  // e aprire le azioni. Il pallino dice se in collezione c'è già.
  function openDeckCard(deckId, id, board) {
    board = board || 'main';
    let ov = document.getElementById('dk-card');
    if (!ov) { ov = document.createElement('div'); ov.id = 'dk-card'; ov.className = 'lc-overlay dc-ov'; document.body.appendChild(ov); }
    let cur = id, fronte = true, artsOpen = false;
    const chiudi = () => SM.nav.closeOverlay('carta-mazzo');
    const carta = () => { const d = loadDeck(deckId); return d ? listOf(d, board).find(x => idOf(x) === cur) : null; };

    function statoColl(c) {
      const coll = store.loadCollection();
      const stessa = coll.find(x => idOf(x) === idOf(c));
      if (stessa) return { cls: 'yes', txt: `In collezione: ${stessa.qty}× questa stampa` };
      const n = coll.filter(x => (x.name || '').toLowerCase() === (c.name || '').toLowerCase()).reduce((s, x) => s + (x.qty || 0), 0);
      if (n) return { cls: 'alt', txt: `In collezione: ${n}× con un'altra art` };
      return { cls: 'no', txt: 'Non è in collezione' };
    }

    function draw() {
      const c = carta();
      if (!c) { chiudi(); return; }
      const st = statoColl(c);
      const ed = c.set ? `${c.set.toUpperCase()}${c.collector ? ' #' + c.collector : ''}` : '';
      const p = store.cardPrice(c);
      ov.innerHTML = `<div class="dc-box">
        <div class="dc-frame">${c.image ? `<img class="dc-img" src="${esc(fronte || !c.backImage ? c.image : c.backImage)}" alt="${esc(c.name)}">` : `<div class="dc-noimg">${SM.ic('cards')}<span>${esc(c.name)}</span></div>`}</div>
        ${c.backImage ? `<button class="cv-flip dc-flip" data-dc="flip">${SM.ic('refresh')} ${fronte ? 'Gira' : 'Fronte'}</button>` : ''}
        <div class="dc-cap"><b>${esc(c.name)}</b><small>${esc([ed, c.setName, p != null ? eur(p) : ''].filter(Boolean).join(' · '))}${board !== 'main' ? ' · ' + BOARD_NAME[board] : ''}</small></div>
        <div class="dc-own"><span class="tick ${st.cls}">${st.cls === 'no' ? SM.ic('circle') : SM.ic('okFill')}</span> ${esc(st.txt)}</div>
        <div class="dc-acts">
          <button class="secondary sm${artsOpen ? ' on' : ''}" data-dc="art">${SM.ic('image')} Cambia art</button>
          <button class="secondary sm" data-dc="coll">${SM.ic('collection')} ${st.cls === 'yes' ? 'Collezione +1' : 'Aggiungi a collezione'}</button>
          <button class="ghost sm icon-btn" data-dc="more" title="Altre azioni" aria-label="Altre azioni">${SM.ic('dots')}</button>
        </div>
        <div class="dc-arts" ${artsOpen ? '' : 'hidden'}></div>
      </div>`;
      if (artsOpen) drawArts(c);
    }

    async function drawArts(c) {
      const box = ov.querySelector('.dc-arts');
      if (!box) return;
      box.innerHTML = `<p class="muted"><span class="spinner"></span> Carico le stampe…</p>`;
      let prints = [];
      try { prints = await scryfall.printingsByName(c.name); } catch (e) { prints = []; }
      if (!ov.querySelector('.dc-arts') || !artsOpen) return;
      if (!prints.length) { box.innerHTML = '<p class="muted">Stampe non disponibili (serve internet).</p>'; return; }
      // pallino su ogni stampa: verde = ce l'hai in collezione (col numero), vuoto = no
      const mie = {};
      store.loadCollection().forEach(x => { if ((x.name || '').toLowerCase() === (c.name || '').toLowerCase()) mie[idOf(x)] = (mie[idOf(x)] || 0) + (x.qty || 0); });
      box.innerHTML = `<div class="dc-arts-g">${prints.map((p, i) => { const n = mie[idOf(p)] || 0; return `
        <button class="dc-art${idOf(p) === idOf(c) ? ' on' : ''}${n ? ' own' : ''}" data-pi="${i}">
          <img src="${esc(p.image || '')}" alt="" loading="lazy">
          <i class="dc-art-own tick ${n ? 'yes' : 'no'}" title="${n ? 'In collezione: ' + n : 'Non in collezione'}">${n ? SM.ic('okFill') : SM.ic('circle')}${n > 1 ? `<b>${n}</b>` : ''}</i>
          <span>${esc((p.set || '').toUpperCase())} #${esc(p.collector || '')}${typeof p.priceEur === 'number' ? ' · ' + eur(p.priceEur) : ''}</span>
        </button>`; }).join('')}</div>`;
      box.querySelectorAll('[data-pi]').forEach(b => b.onclick = () => cambiaArt(prints[+b.dataset.pi]));
    }

    // Sostituisce la stampa nel mazzo tenendo quantità, categoria, foil e il ruolo di comandante.
    function cambiaArt(p) {
      const d = loadDeck(deckId);
      if (!d) return;
      const L = listOf(d, board), i = L.findIndex(x => idOf(x) === cur);
      if (i < 0) return;
      const old = L[i], nuovoId = idOf(p);
      if (nuovoId === cur) return;
      const nuova = { ...p, qty: old.qty || 1 };
      if (old.category) nuova.category = old.category;
      if (old.foil) nuova.foil = true;
      const dup = L.find(x => idOf(x) === nuovoId);
      if (dup) { dup.qty += nuova.qty; L.splice(i, 1); }
      else L.splice(i, 1, nuova);
      if (board === 'main' && d.commander === cur) d.commander = nuovoId;
      updateDeck(d);
      cur = nuovoId; fronte = true; artsOpen = false;
      renderDeckEditor(loadDeck(deckId));
      draw();
    }

    ov.onclick = (e) => {
      const b = e.target.closest('[data-dc]');
      if (!b) { if (!e.target.closest('.dc-box') || e.target.classList.contains('dc-box')) chiudi(); return; }
      const a = b.dataset.dc, c = carta();
      if (!c) return;
      if (a === 'flip') { fronte = !fronte; draw(); }
      else if (a === 'art') { artsOpen = !artsOpen; draw(); }
      else if (a === 'coll') {
        const coll = store.loadCollection();
        const card = { ...c }; delete card.category; delete card.qty;
        store.mergeCard(coll, card, 1);
        if (!store.saveCollection(coll)) { alert('Memoria piena: non riesco a salvare la collezione.'); return; }
        renderDeckEditor(loadDeck(deckId));   // il pallino della riga cambia colore
        draw();
        const nb = ov.querySelector('[data-dc="coll"]');
        if (nb) flashBtn(nb, 'Aggiunta!', 'okFill');
      }
      else if (a === 'more') { chiudi(); openCardActions(deckId, cur, board); }
    };
    draw();
    SM.nav.openOverlay(ov, 'carta-mazzo');
  }

  // ================= CATEGORIE: tieni premuto e trascina =================
  // In vista "per categoria", tenendo premuta una carta compare sopra tutto lo
  // schermo un riquadro per ogni categoria del mazzo. Trascini il dito su un
  // riquadro e lasci: la carta passa lì. Se lasci fuori, i riquadri restano e
  // puoi toccarne uno. Niente su e giù per il mazzo per spostare una carta.
  const HOLD_MS = 450;
  let blockClickUntil = 0;
  // Il "click" che il browser genera al rilascio non deve aprire la carta sotto.
  document.addEventListener('click', (e) => {
    if (Date.now() < blockClickUntil) { e.stopPropagation(); e.preventDefault(); }
  }, true);

  function setCategory(deckId, id, cat) {
    deckMutate(deckId, dd => {
      const x = dd.cards.find(y => idOf(y) === id);
      if (!x) return;
      if (cat) x.category = cat.slice(0, 30); else delete x.category;
    });
  }

  function bindCatDrag(deckId, el, id) {
    let timer = null, start = null;
    const annulla = () => { clearTimeout(timer); timer = null; };
    const arma = (x, y, mouse) => {
      start = { x, y };
      annulla();
      timer = setTimeout(() => { timer = null; startCatDrag(deckId, id, start, mouse); }, HOLD_MS);
    };
    const muovi = (x, y) => { if (timer && Math.hypot(x - start.x, y - start.y) > 10) annulla(); };  // stai scorrendo

    el.addEventListener('touchstart', e => { if (e.touches.length === 1) arma(e.touches[0].clientX, e.touches[0].clientY, false); else annulla(); }, { passive: true });
    el.addEventListener('touchmove', e => muovi(e.touches[0].clientX, e.touches[0].clientY), { passive: true });
    el.addEventListener('touchend', annulla);
    el.addEventListener('touchcancel', annulla);
    el.addEventListener('mousedown', e => { if (e.button === 0) arma(e.clientX, e.clientY, true); });
    el.addEventListener('mousemove', e => muovi(e.clientX, e.clientY));
    el.addEventListener('mouseup', annulla);
    el.addEventListener('mouseleave', annulla);
    el.addEventListener('contextmenu', e => e.preventDefault());   // niente menu del sistema col tocco lungo
  }

  function startCatDrag(deckId, id, pos, mouse) {
    const d = loadDeck(deckId);
    if (!d) return;
    const c = d.cards.find(x => idOf(x) === id);
    if (!c) return;
    if (navigator.vibrate) try { navigator.vibrate(25); } catch (e) { /* */ }
    blockClickUntil = Date.now() + 100000;   // finché il dito è giù

    // Categorie del mazzo col numero di carte (il comandante non conta).
    const counts = {};
    d.cards.filter(x => idOf(x) !== d.commander).forEach(x => { const k = x.category || ''; counts[k] = (counts[k] || 0) + (x.qty || 1); });
    const cats = Object.keys(counts).filter(Boolean).sort((a, b) => a.localeCompare(b));
    const cur = c.category || '';
    const box = (cat, label, n, cls) => `<button class="cb-box${cls ? ' ' + cls : ''}${cat === cur && cls !== 'new' ? ' cur' : ''}" data-cat="${esc(cat)}">
        <b>${label}</b><small>${n == null ? '' : n + (n === 1 ? ' carta' : ' carte')}</small></button>`;

    let ov = document.getElementById('cat-ov');
    if (!ov) { ov = document.createElement('div'); ov.id = 'cat-ov'; ov.className = 'lc-overlay'; document.body.appendChild(ov); }
    ov.innerHTML = `<div class="cat-board">
        <div class="cat-h"><span>Sposta <b>${esc(c.name)}</b> in…</span><button class="lc-close" data-close aria-label="Chiudi">${SM.ic('close')}</button></div>
        <div class="cat-grid">
          ${cats.map(k => box(k, esc(k), counts[k])).join('')}
          ${box('', NO_CAT, counts[''] || 0, 'none')}
          ${box('\u0000new', SM.ic('plus') + ' Nuova categoria', null, 'new')}
        </div>
      </div>
      <div class="cat-ghost">${esc(c.name)}</div>`;
    SM.nav.openOverlay(ov, 'categorie');
    const ghost = ov.querySelector('.cat-ghost');
    const chiudi = () => SM.nav.closeOverlay('categorie');

    const scegli = (cat) => {
      if (cat === '\u0000new') {
        const n = prompt('Nome della nuova categoria:');
        if (!n || !n.trim()) return;
        chiudi(); setCategory(deckId, id, n.trim());
        return;
      }
      chiudi();
      if (cat !== cur) setCategory(deckId, id, cat);
    };
    ov.querySelectorAll('[data-cat]').forEach(b => b.onclick = () => scegli(b.dataset.cat));
    ov.onclick = (e) => { if (e.target === ov || e.target.closest('[data-close]')) chiudi(); };

    // --- trascinamento ---
    let sopra = null, mosso = false;
    const boxAt = (x, y) => { const el = document.elementFromPoint(x, y); return el ? el.closest('.cb-box') : null; };
    const segui = (x, y) => {
      ghost.style.transform = `translate(${x}px, ${y}px)`;
      // Finché il dito non si sposta davvero, nessun riquadro è "puntato":
      // rilasciare sul posto non deve spostare la carta a caso.
      if (!mosso && Math.hypot(x - pos.x, y - pos.y) < 16) return;
      mosso = true;
      const b = boxAt(x, y);
      if (b !== sopra) { if (sopra) sopra.classList.remove('hot'); sopra = b; if (b) b.classList.add('hot'); }
    };
    const fine = (x, y) => {
      document.removeEventListener('touchmove', onTM, { passive: false });
      document.removeEventListener('touchend', onTE);
      document.removeEventListener('touchcancel', onTE);
      document.removeEventListener('mousemove', onMM);
      document.removeEventListener('mouseup', onMU);
      ghost.remove();
      blockClickUntil = Date.now() + 400;
      const b = (x == null || !mosso) ? null : boxAt(x, y);
      if (sopra) sopra.classList.remove('hot');
      // Lasciata su un riquadro → spostata. Altrimenti i riquadri restano: si tocca.
      if (b) scegli(b.dataset.cat);
    };
    const onTM = e => { e.preventDefault(); const t = e.touches[0]; segui(t.clientX, t.clientY); };   // niente scorrimento sotto
    const onTE = e => { const t = e.changedTouches && e.changedTouches[0]; fine(t ? t.clientX : null, t ? t.clientY : null); };
    const onMM = e => segui(e.clientX, e.clientY);
    const onMU = e => fine(e.clientX, e.clientY);
    if (mouse) { document.addEventListener('mousemove', onMM); document.addEventListener('mouseup', onMU); }
    else {
      document.addEventListener('touchmove', onTM, { passive: false });
      document.addEventListener('touchend', onTE);
      document.addEventListener('touchcancel', onTE);
    }
    segui(pos.x, pos.y);
  }

  function bindDeckEditor(d) {
    const root = $('sub-decks');
    $('dk-back').onclick = chiudiMazzo;
    $('dk-title').onclick = () => { const n = prompt('Nome del mazzo:', d.name); if (n && n.trim()) deckMutate(d.id, dd => dd.name = n.trim().slice(0, 40)); };
    const cc = $('dk-cmd-clear'); if (cc) cc.onclick = () => deckMutate(d.id, dd => dd.commander = null);
    const cv = root.querySelector('[data-cmdview]');
    if (cv) cv.onclick = () => { const dd = loadDeck(d.id); if (dd && dd.commander) openDeckCard(d.id, dd.commander, 'main'); };

    // Tendina fatta in casa al posto del selettore nativo.
    SM.dropdown.enhanceAll(root);
    $('dk-type').onchange = (e) => { deckFilter = e.target.value; renderDeckEditor(loadDeck(d.id)); };
    $('dk-view').onclick = () => { deckView = deckView === 'grid' ? 'list' : 'grid'; renderDeckEditor(loadDeck(d.id)); };
    root.querySelectorAll('[data-gm]').forEach(b => b.onclick = () => {
      if (deckGroup === b.dataset.gm) return;
      deckGroup = b.dataset.gm; deckFilter = 'all';
      renderDeckEditor(loadDeck(d.id));
    });

    const perCat = deckGroup === 'cat';
    root.querySelectorAll('.dk-row').forEach(row => {
      const id = row.dataset.id, board = row.dataset.board || 'main';
      row.querySelector('[data-more]').onclick = () => openCardActions(d.id, id, board);
      // miniatura e testo aprono la carta (cornice viola, cambia art, collezione)
      row.querySelectorAll('[data-view]').forEach(el => { el.onclick = () => openDeckCard(d.id, id, board); });
      if (perCat && board === 'main') bindCatDrag(d.id, row, id);
    });
    root.querySelectorAll('.dk-tile').forEach(t => {
      t.onclick = () => openDeckCard(d.id, t.dataset.id, 'main');
      if (perCat) bindCatDrag(d.id, t, t.dataset.id);
    });
    const ds = $('dk-stats');
    ds.ontoggle = () => { deckStatsOpen = ds.open; if (ds.open) drawDeckStats(d.id); };
    if (deckStatsOpen) drawDeckStats(d.id);
    // tocco su una colonna della curva → sotto le carte di quel costo (tocco su una carta → la apre)
    $('dk-stats-b').onclick = (e) => {
      const cv = e.target.closest('[data-cv]');
      if (cv) { const i = +cv.dataset.cv; dsSel = dsSel === i ? null : i; $('dk-stats-b').innerHTML = deckStatsHtml(loadDeck(d.id)); return; }
      const r = e.target.closest('[data-ds-card]');
      if (r) openDeckCard(d.id, r.dataset.dsCard, 'main');
    };
    const stb = $('dk-side-t');
    if (stb) stb.onclick = () => {
      sideOpen = !sideOpen;
      renderDeckEditor(loadDeck(d.id));
      if (sideOpen) { const b = $('dk-side-t'); if (b) b.scrollIntoView({ block: 'start', behavior: 'smooth' }); }
    };
    SM.anim.dissolviTutte(root);

    // Ricerca: suggerimenti mentre scrivi (tocco = aggiungi), Invio = miglior risultato.
    const inp = $('dk-search');
    SM.suggest.attach(inp, { onPick: name => pickName(d.id, name) });
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); doSearchAdd(d.id, inp.value.trim()); } });

    $('dk-from-coll').onclick = () => openCollPicker(d.id);
    $('dk-import').onclick = () => openDeckImport(d.id);
    $('dk-copy').onclick = () => openCopySheet(d.id);
    $('dk-hand').onclick = () => openTestHand(d.id);
    $('dk-cm').onclick = () => cardmarketDeck(loadDeck(d.id));
    // Combo finder (online, Commander Spellbook). "Aggiungi" riusa il flusso
    // normale di inserimento carta, così la carta arriva completa da Scryfall.
    $('dk-combos').onclick = () => {
      if (!SM.combos) return;
      SM.combos.open(loadDeck(d.id), idOf, async (name) => {
        // Non usiamo pickName: lì un nome non risolto viene ignorato in silenzio,
        // e il pulsante direbbe "aggiunta" senza aver aggiunto niente.
        const c = await scryfall.cardByName(name);
        if (!c) throw new Error('carta non trovata');
        addCardToDeck(d.id, c);
      });
    };
  }

  async function pickName(deckId, name) { const c = await scryfall.cardByName(name); if (c) addCardToDeck(deckId, c); }
  async function doSearchAdd(deckId, q) {
    if (q.length < 3) return;
    let c = await scryfall.fuzzyEnglish(q); if (!c) c = await scryfall.searchMultilingual(q);
    if (c) addCardToDeck(deckId, c); else alert('Nessuna carta trovata per "' + q + '".');
  }

  // Con collezioni da migliaia di carte non si disegna tutto: i primi 60 risultati.
  const PICK_MAX = 60;
  function openCollPicker(deckId) {
    const coll = store.loadCollection();
    const ov = overlay();
    ov.innerHTML = `<div class="lc-sheet">
      <div class="lc-sheet-h"><b>${SM.ic('collection')} Aggiungi dalla collezione</b><button class="lc-close" data-close>${SM.ic('close')}</button></div>
      <input id="cp-q" class="search-in" placeholder="Cerca nella collezione…" autocomplete="off">
      <div id="cp-list" class="dk-pick"></div></div>`;
    SM.nav.openOverlay(ov, 'collezione');
    ov.onclick = (e) => { if (e.target === ov || e.target.closest('[data-close]')) SM.nav.closeOverlay('collezione'); };
    const listEl = ov.querySelector('#cp-list'), qEl = ov.querySelector('#cp-q');
    // ridisegno solo la lista (non l'input) → il focus e il testo di ricerca restano
    function draw() {
      const q = qEl.value.trim().toLowerCase();
      const shown = q ? coll.filter(c => c.name.toLowerCase().includes(q) || (c.printedName || '').toLowerCase().includes(q)) : coll;
      const vis = shown.slice(0, PICK_MAX);
      listEl.innerHTML = vis.length
        ? vis.map(c => { const i = coll.indexOf(c);
            return `<div class="lc-row2">
              <span class="lc-row-l" data-view="${i}">${esc(c.name)}${c.set ? ' <small class="muted">' + esc(c.set) + '</small>' : ''}</span>
              <button class="lc-b" data-add="${i}" title="Aggiungi al mazzo">${SM.ic('plus')}</button></div>`; }).join('')
          + (shown.length > PICK_MAX ? `<p class="muted">…e altre ${shown.length - PICK_MAX}: scrivi per restringere.</p>` : '')
        : `<p class="muted">${coll.length ? 'Nessun risultato.' : 'Collezione vuota.'}</p>`;
      listEl.querySelectorAll('[data-add]').forEach(b => b.onclick = async () => { b.textContent = '…'; await addCardToDeck(deckId, coll[+b.dataset.add]); b.innerHTML = SM.ic('okFill'); });
      listEl.querySelectorAll('[data-view]').forEach(b => b.onclick = () => openViewer(coll[+b.dataset.view]));
    }
    qEl.oninput = draw;
    draw();
  }

  // Import unificato nel mazzo aperto: riconosce il comandante (sezione o
  // categoria "Commander") e tiene le categorie per il raggruppamento.
  function openDeckImport(deckId) {
    SM.importer.open({
      title: 'Importa nel mazzo',
      hint: 'Incolla la lista o scegli un file. Il comandante viene riconosciuto se sta nella sezione o categoria <b>Commander</b>.',
      deck: true,
      apply: ({ items: tutti }) => {
        const d = loadDeck(deckId);
        if (!d) throw new Error('mazzo non trovato');
        // Sideboard e maybeboard nelle loro aree (non contate nel mazzo).
        const items = tutti.filter(it => !it.entry.board);
        const side = tutti.filter(it => it.entry.board === 'side'), maybe = tutti.filter(it => it.entry.board === 'maybe');
        if (side.length) store.mergeMany(listOf(d, 'side'), side);
        if (maybe.length) store.mergeMany(listOf(d, 'maybe'), maybe);
        const nS = side.reduce((s, it) => s + it.qty, 0), nM = maybe.reduce((s, it) => s + it.qty, 0);
        const finali = store.mergeMany(d.cards, items);
        // una carta già nel mazzo senza categoria prende quella importata
        items.forEach((it, i) => { if (it.card.category && !finali[i].category) finali[i].category = it.card.category; });
        let extra = '';
        const ci = items.findIndex(it => it.entry.commander);
        if (ci >= 0) {
          const cid = idOf(finali[ci]);
          delete finali[ci].category;
          if (!d.commander) { d.commander = cid; extra = ` Comandante: ${finali[ci].name}.`; }
          else if (d.commander !== cid) extra = ' Il mazzo aveva già un comandante: lasciato com’era.';
        }
        updateDeck(d);
        if (items.some(it => it.card.category)) deckGroup = 'cat';   // hai importato categorie: mostrale
        if (openDeckId === deckId) renderDeckEditor(loadDeck(deckId));
        const n = items.reduce((s, it) => s + it.qty, 0);
        const fuori = [nS ? `${nS} in sideboard` : '', nM ? `${nM} in maybeboard` : ''].filter(Boolean).join(', ');
        return `Aggiunte ${n} carte al mazzo.` + (fuori ? ` Più ${fuori} (in fondo al mazzo, non contate).` : '') + extra;
      }
    });
  }

  // Lista Moxfield del mazzo, comandante in cima.
  // ---------- Copia: Moxfield o Archidekt ----------
  // Archidekt: categorie fra [ ], comandante [Commander{top}], sideboard e
  // maybeboard come categorie fuori mazzo {noDeck}{noPrice}. Reimportando il
  // testo in MejiK si riottiene lo stesso mazzo.
  function archidektList(d) {
    const riga = (c, cats) => `${c.qty || 1}x ${c.name}${c.set ? ` (${c.set.toLowerCase()})${c.collector ? ' ' + c.collector : ''}` : ''}${c.foil ? ' *F*' : ''}${cats.length ? ` [${cats.join(',')}]` : ''}`;
    const out = [];
    d.cards.filter(c => idOf(c) === d.commander).forEach(c => out.push(riga(c, ['Commander{top}'])));
    d.cards.filter(c => idOf(c) !== d.commander).forEach(c => out.push(riga(c, c.category ? [c.category.replace(/[,\[\]{}]/g, ' ').trim()] : [])));
    (d.side || []).forEach(c => out.push(riga(c, ['Sideboard{noDeck}{noPrice}'])));
    (d.maybe || []).forEach(c => out.push(riga(c, ['Maybeboard{noDeck}{noPrice}'])));
    return out.join('\n');
  }
  function openCopySheet(deckId) {
    const d = loadDeck(deckId);
    if (!d) return;
    const fuori = sumQty(d.side) + sumQty(d.maybe);
    const ov = overlay();
    ov.innerHTML = `<div class="lc-sheet">
      <div class="lc-sheet-h"><b>${SM.ic('clipboard')} Copia il mazzo</b><button class="lc-close" data-close>${SM.ic('close')}</button></div>
      <button class="cp-opt" data-fmt="mox"><b>Moxfield</b><small>Solo il mazzo (comandante in cima): <code>1 Sol Ring (C21) 263</code></small></button>
      <button class="cp-opt" data-fmt="arc"><b>Archidekt</b><small>Con <b>categorie</b>, comandante${fuori ? `, sideboard e maybeboard (${fuori} carte)` : ', sideboard e maybeboard'}: <code>1x Sol Ring (c21) 263 [Ramp]</code></small></button>
      <p id="cp-msg" class="muted imp-status"></p>
    </div>`;
    SM.nav.openOverlay(ov, 'copia');
    ov.onclick = async (e) => {
      if (e.target === ov || e.target.closest('[data-close]')) { SM.nav.closeOverlay('copia'); return; }
      const b = e.target.closest('[data-fmt]');
      if (!b) return;
      const dd = loadDeck(deckId);
      await copyText(b.dataset.fmt === 'arc' ? archidektList(dd) : orderedList(dd));
      ov.querySelector('#cp-msg').innerHTML = SM.ic('ok') + ` Lista ${b.dataset.fmt === 'arc' ? 'Archidekt' : 'Moxfield'} copiata: incollala nell'import del sito.`;
    };
  }

  // ---------- Mano di prova ----------
  // Mescola il mazzo (senza il comandante, che parte dalla zona di comando) e
  // pesca 7 carte. Mulligan "London" con il PRIMO GRATIS (regola Commander):
  // ripeschi 7 e metti in fondo una carta in meno dei mulligan fatti (tocca le
  // carte da mettere sotto). "Pesca" simula i turni successivi.
  function openTestHand(deckId) {
    const d = loadDeck(deckId);
    if (!d) return;
    const pool = [];
    d.cards.filter(c => idOf(c) !== d.commander).forEach(c => { for (let i = 0; i < (c.qty || 1); i++) pool.push(c); });
    if (pool.length < 7) { alert('Servono almeno 7 carte nel mazzo (comandante escluso).'); return; }
    let lib = [], hand = [], mull = 0, daSotto = 0, turno = 0;
    const mescola = () => { lib = pool.slice(); for (let i = lib.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [lib[i], lib[j]] = [lib[j], lib[i]]; } };
    const nuova = (m) => { mull = m; mescola(); hand = lib.splice(0, 7); daSotto = Math.min(Math.max(0, mull - 1), 7); turno = 0; draw(); };
    const isLand = c => /\bland\b/i.test(frontType(c.type));

    const ov = overlay();
    function draw() {
      const terre = hand.filter(isLand).length;
      ov.innerHTML = `<div class="lc-sheet th-sheet">
        <div class="lc-sheet-h"><b>${SM.ic('hand')} Mano di prova</b><button class="lc-close" data-close>${SM.ic('close')}</button></div>
        <div class="th-info"><span>${hand.length} carte · <b>${terre}</b> terre · ${hand.length - terre} magie</span>
          <span class="muted">${mull ? `Mulligan ${mull}${mull === 1 ? ' (gratis)' : ''}` : 'Prima mano'}${turno ? ` · pescate ${turno}` : ''} · ${lib.length} nel mazzo</span></div>
        ${daSotto ? `<p class="th-bottom">${SM.ic('info')} Mulligan: tocca <b>${daSotto}</b> ${daSotto === 1 ? 'carta' : 'carte'} da mettere in fondo al mazzo.</p>` : ''}
        <div class="th-grid">${hand.map((c, i) => `<button class="th-card${daSotto ? ' pick' : ''}" data-i="${i}">
            ${c.image ? `<img src="${esc(c.image)}" alt="${esc(c.name)}">` : `<span class="th-noimg">${esc(c.name)}</span>`}</button>`).join('')}</div>
        <div class="th-acts">
          <button class="secondary" data-th="new">${SM.ic('refresh')} Nuova</button>
          <button class="secondary" data-th="mull" ${mull >= 7 ? 'disabled' : ''}>${SM.ic('back')} Mulligan</button>
          <button class="primary" data-th="draw" ${!lib.length || daSotto ? 'disabled' : ''}>${SM.ic('plus')} Pesca</button>
        </div>
      </div>`;
    }
    ov.onclick = (e) => {
      if (e.target === ov || e.target.closest('[data-close]')) { SM.nav.closeOverlay('mano'); return; }
      const card = e.target.closest('[data-i]');
      if (card) {
        const i = +card.dataset.i;
        if (daSotto) { lib.push(hand.splice(i, 1)[0]); daSotto--; draw(); }
        else openViewer(hand[i]);
        return;
      }
      const b = e.target.closest('[data-th]');
      if (!b) return;
      if (b.dataset.th === 'new') nuova(0);
      else if (b.dataset.th === 'mull') nuova(mull + 1);
      else if (b.dataset.th === 'draw' && lib.length) { hand.push(lib.shift()); turno++; draw(); }
    };
    nuova(0);
    SM.nav.openOverlay(ov, 'mano');
  }

  function orderedList(d) {
    const cmd = d.cards.filter(c => idOf(c) === d.commander);
    const rest = d.cards.filter(c => idOf(c) !== d.commander);
    return moxfield.toMoxfield([...cmd, ...rest]);
  }
  async function cardmarketDeck(d) {
    await copyText(moxfield.toCardmarketWants(d.cards));
    alert('Lista copiata! \n\nSu Cardmarket:\n1) crea/apri una Wants List (Magic)\n2) imposta "Condizione minima" = Near Mint (NM)\n3) "Aggiungi una decklist" → incolla → conferma.');
    const url = 'https://www.cardmarket.com/it/Magic/Wants';
    try { if (Plugins.Browser) await Plugins.Browser.open({ url }); else window.open(url, '_blank'); }
    catch { window.open(url, '_blank'); }
  }

  // Hook per app.js: aggiorna le viste aperte quando cambia la collezione (dalla Lista).
  SM.cards = {
    onCollectionChanged: () => {
      if ($('sub-coll') && $('sub-coll').classList.contains('active')) renderCollection();
      if ($('sub-decks') && $('sub-decks').classList.contains('active')) renderDecks();
    }
  };
})();
