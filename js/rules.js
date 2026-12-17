// Scheda "Regole": motore di ricerca su carte, ruling, regolamento e glossario.
// Tutto offline (www/data/); Scryfall entra in gioco solo come ripiego per le
// carte troppo nuove per stare nel pacchetto locale.
(function () {
  window.SM = window.SM || {};

  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

  let mounted = false, loadingShown = false;
  let debounce = null;

  // ------------------------------------------------------------ formattazione --

  const COLORI = { W: 'Bianco', U: 'Blu', B: 'Nero', R: 'Rosso', G: 'Verde' };
  const RARITA = { common: 'Comune', uncommon: 'Non comune', rare: 'Rara', mythic: 'Mitica', special: 'Speciale', bonus: 'Bonus' };

  // {2}{W}{U} -> pillole leggibili
  function manaPills(cost) {
    if (!cost) return '';
    const syms = cost.match(/\{[^}]+\}/g) || [];
    return syms.map(s => `<span class="rl-mana">${esc(s.slice(1, -1))}</span>`).join('');
  }

  // Il testo oracle cita spesso regole e keyword: rendiamo cliccabile cio' che sappiamo spiegare.
  function oracleHtml(text) {
    return esc(text)
      .split('\n')
      .map(l => `<p>${l.replace(/\{([^}]+)\}/g, '<span class="rl-mana">$1</span>')}</p>`)
      .join('');
  }

  function identita(ci) {
    if (!ci) return 'Incolore';
    return ci.split('').map(c => COLORI[c] || c).join(', ');
  }

  // ------------------------------------------------------------------ schede --

  function cardHtml(c, online) {
    const meta = [
      c.type,
      c.pt ? (c.pt.startsWith('L') ? `Lealtà ${c.pt.slice(1)}` : c.pt) : '',
      RARITA[c.rarity] || c.rarity,
      identita(c.colorIdentity || (c.colors || []).join(''))
    ].filter(Boolean);

    const kw = (c.keywords || []).length
      ? `<div class="rl-kw"><span class="field-label">Parole chiave — tocca per la regola</span>
         <div class="chips">${c.keywords.map(k => `<button class="chip" data-term="${esc(k)}">${esc(k)}</button>`).join('')}</div></div>`
      : '';

    return `
      <div class="rl-card">
        <div class="rl-card-h">
          <h2>${esc(c.name)}</h2>
          <div class="rl-cost">${manaPills(c.cost || '')}</div>
        </div>
        <p class="rl-type">${esc(meta.join(' · '))}</p>
        ${online ? '<p class="rl-online">' + SM.ic('cloud') + ' Carta non ancora nel pacchetto offline: presa da Scryfall</p>' : ''}
        <div class="rl-oracle">${oracleHtml(c.text || '')}</div>
        ${kw}
        <div id="rl-rulings" class="rl-rulings"><span class="muted">Cerco i ruling…</span></div>
      </div>`;
  }

  function rulingsHtml(list, online) {
    if (!list.length) {
      return `<span class="muted">Nessun ruling ufficiale per questa carta.</span>`;
    }
    return `<span class="field-label">Ruling ufficiali (${list.length})${online ? ' — da Scryfall' : ''}</span>
      <ul class="rl-rul">${list.map(r => `<li>${esc(r)}</li>`).join('')}</ul>`;
  }

  function ruleHtml(r) {
    const body = esc(r.text).split('\n').filter(Boolean).map(line => {
      const m = line.match(/^(\d{3}\.\d+[a-z]?\.?)\s*([\s\S]*)$/);
      return m
        ? `<p><b class="rl-num">${m[1]}</b> ${m[2]}</p>`
        : `<p class="rl-rtitle">${line}</p>`;
    }).join('');
    return `<div class="rl-rule"><span class="field-label">Regolamento ufficiale · ${esc(r.number)}</span>${body}</div>`;
  }

  function glossHtml(g) {
    // Molte voci rimandano a una regola: "See rule 702.19, “Trample.”"
    const m = (g.def.match(/rule (\d{3}\.\d+[a-z]?)/) || [])[1];
    return `<div class="rl-gloss">
        <span class="field-label">Glossario del regolamento</span>
        <h3>${esc(g.term)}</h3>
        <p>${esc(g.def)}</p>
        ${m ? `<button class="chip" data-rule="${esc(m)}">Apri la regola ${esc(m)}</button>` : ''}
      </div>`;
  }

  function listHtml(titolo, items, attr) {
    if (!items.length) return '';
    return `<div class="rl-group"><span class="field-label">${esc(titolo)}</span>
      <ul class="rl-hits">${items.map(i =>
      `<li><button data-${attr}="${esc(i.key)}"><b>${esc(i.title)}</b>${i.sub ? `<small>${esc(i.sub)}</small>` : ''}</button></li>`
    ).join('')}</ul></div>`;
  }

  // ------------------------------------------------------------------ ricerca --

  // Ogni nuova risposta va letta dall'inizio. Il reset va fatto anche al
  // fotogramma dopo: il browser può riposizionare lo scroll da solo quando il
  // contenuto cresce (i ruling arrivano in asincrono, dopo il primo disegno).
  function toTop() {
    const v = $('view-rules');
    if (!v) return;
    v.scrollTop = 0;
    requestAnimationFrame(() => { v.scrollTop = 0; });
  }

  // Un risultato è una "pagina": il tasto indietro riporta alla schermata di
  // partenza invece di uscire dalla scheda. Una sola voce, anche facendo più
  // ricerche di fila.
  let inResult = false;
  function enterResult() {
    if (inResult) return;
    inResult = true;
    SM.nav.push('regole', () => {
      inResult = false;
      const out = $('rl-out'), q = $('rl-q');
      if (out) out.innerHTML = welcome();
      if (q) q.value = '';
      toTop();
    });
  }
  function leaveResult() { if (inResult) SM.nav.pop('regole'); }

  async function showCard(c, online) {
    $('rl-out').innerHTML = cardHtml(c, online);
    enterResult();
    toTop();
    let list = [];
    try {
      list = online
        ? await SM.scryfall.rulingsByName(c.name)
        : await SM.rulesdb.rulings(c.name);
    } catch { list = []; }
    const box = $('rl-rulings');
    if (box) box.innerHTML = rulingsHtml(list, online);
  }

  async function run(query) {
    const db = SM.rulesdb;
    const q = String(query || '').trim();
    const out = $('rl-out');
    if (!q) { leaveResult(); out.innerHTML = welcome(); toTop(); return; }

    // 1) Numero di regola: "702.19", "509.1a", "104"
    if (/^\d{3}(\.\d+[a-z]?)?\.?$/.test(q)) {
      const r = db.rule(q.replace(/\.$/, ''));
      if (r) { out.innerHTML = ruleHtml(r); enterResult(); toTop(); return; }
    }

    // 2) Nome esatto di carta nel pacchetto offline
    const exact = db.card(q);
    if (exact) { await showCard(exact, false); return; }

    // 3) Termine di glossario esatto
    const g = db.glossary(q);
    const gExact = g && db.normName(g.term) === db.normName(q);
    if (gExact) {
      out.innerHTML = glossHtml(g);
      // Un keyword e' anche una regola: mostriamola sotto.
      const m = (g.def.match(/rule (\d{3}\.\d+[a-z]?)/) || [])[1];
      if (m) { const r = db.rule(m); if (r) out.innerHTML += ruleHtml(r); }
      enterResult();
      toTop();
      return;
    }

    // 4) Ricerca mista
    const names = db.searchNames(q, 8);
    const texts = db.searchText(q, 12).filter(c => !names.some(n => n.name === c.name));
    const rules = db.searchRules(q, 8);
    const gl = db.glossarySearch(q, 6);

    let html = '';
    html += listHtml('Carte con questo nome', names.map(c => ({ key: c.name, title: c.name, sub: c.type })), 'card');
    html += listHtml('Voci di glossario', gl.map(x => ({ key: x.term, title: x.term, sub: x.def.slice(0, 90) })), 'term');
    html += listHtml('Regolamento', rules.map(r => ({ key: r.number || r.text.slice(0, 12), title: r.number || '—', sub: r.text.slice(0, 120) })), 'rule');
    html += listHtml('Carte che citano questo testo', texts.map(c => ({ key: c.name, title: c.name, sub: c.type })), 'card');

    if (!html) {
      out.innerHTML = `<div class="empty">Nessun risultato offline per “${esc(q)}”.<br>
        <button id="rl-online" class="secondary">${SM.ic('cloud')} Cerca su Scryfall</button></div>`;
      const b = $('rl-online');
      if (b) b.onclick = async () => {
        b.disabled = true; b.textContent = 'Cerco…';
        let c = null;
        try { c = await SM.scryfall.oracleByName(q); } catch { c = null; }
        if (c) await showCard(c, true);
        else out.innerHTML = `<div class="empty">Nessuna carta trovata, nemmeno su Scryfall.<br>
          <span class="muted">Se sei senza rete, qui funziona solo il pacchetto offline.</span></div>`;
      };
      return;
    }
    out.innerHTML = html;
    enterResult();
    toTop();
  }

  function welcome() {
    const m = SM.rulesdb.meta();
    return `<div class="rl-welcome">
      <p class="muted">Cerca una <b>carta</b>, un <b>numero di regola</b> (es. 702.19), una <b>parola chiave</b> (es. travolgere → trample) o una <b>frase</b> del testo di una carta.</p>
      <div class="chips">
        ${['Lightning Bolt', 'Trample', '509.1', 'Deathtouch', 'Doubling Season']
        .map(s => `<button class="chip" data-q="${esc(s)}">${esc(s)}</button>`).join('')}
      </div>
      ${m ? `<p class="rl-meta muted">${m.carte.toLocaleString('it-IT')} carte · ${m.ruling.toLocaleString('it-IT')} ruling ·
        ${m.regole.toLocaleString('it-IT')} regole · ${m.glossario} voci di glossario<br>
        Carte aggiornate al ${esc(m.carteAggiornateAl)} · regolamento in vigore dal ${esc(m.regoleInVigoreDal)}</p>` : ''}
    </div>`;
  }

  // ------------------------------------------------------------------- mount --

  function mount() {
    const v = $('view-rules');
    v.innerHTML = `
      <div class="rl-top">
        <div class="manual-row">
          <input id="rl-q" type="search" placeholder="Carta, regola (702.19) o parola chiave…"
                 autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="search" />
          <button id="rl-go" class="secondary" aria-label="Cerca" title="Cerca">${SM.ic('search')}</button>
        </div>
      </div>
      <div id="rl-out"></div>`;

    const input = $('rl-q');
    const go = () => { clearTimeout(debounce); run(input.value); input.blur(); };

    $('rl-go').addEventListener('click', go);
    input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); go(); } });
    // Mentre digiti: anteprima dei risultati, senza aspettare Invio.
    input.addEventListener('input', () => {
      clearTimeout(debounce);
      const val = input.value;
      debounce = setTimeout(() => { if (val.trim().length >= 3 || !val.trim()) run(val); }, 220);
    });

    // Un solo gestore per tutti i bottoni dei risultati (delega di eventi).
    $('view-rules').addEventListener('click', e => {
      const b = e.target.closest('[data-q],[data-card],[data-term],[data-rule]');
      if (!b) return;
      const d = b.dataset;
      const q = d.q || d.card || d.term || d.rule;
      if (q === undefined) return;
      input.value = q;
      run(q);
      $('view-rules').scrollTop = 0;
    });

    mounted = true;
  }

  // Chiamata dalla navigazione a tab (app.js) ogni volta che si apre la scheda.
  async function onShow() {
    if (!mounted) mount();
    if (SM.rulesdb.isReady()) { if (!$('rl-out').innerHTML) $('rl-out').innerHTML = welcome(); return; }
    if (loadingShown) return;
    loadingShown = true;

    // Barra di avanzamento vera: il caricamento è a blocchi, quindi si muove.
    $('rl-out').innerHTML = `
      <div class="rl-loading">
        <div class="rl-load-ic">${SM.ic('book')}</div>
        <p class="muted">Preparo regolamento e database carte…</p>
        <div class="progress"><span id="rl-bar" class="progress-bar" style="width:2%"></span></div>
        <div class="skel-list">${'<div class="skel"></div>'.repeat(4)}</div>
      </div>`;

    try {
      await SM.rulesdb.load(p => {
        const bar = $('rl-bar');
        if (bar) bar.style.width = Math.round(Math.min(1, p) * 100) + '%';
      });
      const bar = $('rl-bar');
      if (bar) bar.style.width = '100%';
      // Un attimo per far vedere la barra piena, poi la schermata entra in dissolvenza.
      await new Promise(r => setTimeout(r, SM.anim.ridotte() ? 0 : 160));
      $('rl-out').innerHTML = welcome();
      $('rl-out').classList.add('fade-in');
      setTimeout(() => $('rl-out').classList.remove('fade-in'), 400);
    } catch (e) {
      $('rl-out').innerHTML = `<div class="status error">Non riesco a caricare i dati offline (${esc(e.message)}).<br>
        Se hai aggiornato l'app, prova a chiuderla e riaprirla.</div>`;
    } finally {
      loadingShown = false;
    }
  }

  SM.rules = { onShow };
})();
