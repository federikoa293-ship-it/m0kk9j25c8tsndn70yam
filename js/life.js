// Sezione "Gioco": contatore vite + tracker partite e winrate dei comandanti.
(function () {
  const KEY = 'scanmtg.game.v1';       // partita in corso
  const HKEY = 'scanmtg.games.v1';     // storico partite
  const NKEY = 'scanmtg.gamenames.v1'; // nomi e comandanti già scritti (suggerimenti)
  const CKEY = 'scanmtg.cmdcards.v1';  // collegamenti "nome commander" → carta (immagine)
  const COLORS = ['#e2574c', '#5b8def', '#3fae6b', '#f0a830', '#9b59b6', '#16a3a3', '#e06ea0'];
  const root = () => document.getElementById('view-life');
  const $ = id => document.getElementById(id);

  let game = load();
  let setupN = 4, setupLife = 40, setupPlayers = [];
  let histOpen = false;       // storico/winrate: chiuso a ogni avvio dell'app
  let turn = null;            // stato turni (in memoria, NON salvato): { active, dir, startTs, times:{}, count }
  const deltaState = {};      // anteprima vita: { id: variazione netta recente }
  const deltaTimers = {};
  let ticker = null;          // intervallo che aggiorna cronometri a schermo
  let holding = null;         // pressione prolungata in corso su un − / +

  const fmtTime = ms => {
    const s = Math.floor(ms / 1000), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60;
    return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s % 60).padStart(2, '0');
  };
  const turnElapsed = () => turn ? (Date.now() - turn.startTs) : 0;

  function load() { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(game)); } catch { /* spazio pieno */ } }
  function loadHistory() { try { return JSON.parse(localStorage.getItem(HKEY)) || []; } catch { return []; } }
  function saveHistory(h) { localStorage.setItem(HKEY, JSON.stringify(h)); }
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function maxCmd(p) { const v = Object.values(p.cmd || {}); return v.length ? Math.max(...v) : 0; }
  function isDead(p) { return p.life <= 0 || p.poison >= 10 || maxCmd(p) >= 21; }
  function deadReason(p) { if (p.poison >= 10) return 'veleno'; if (maxCmd(p) >= 21) return 'danni commander'; if (p.life <= 0) return 'vite'; return ''; }

  // ---------- nomi già usati (suggerimenti) ----------
  // Tutto ciò che è stato scritto almeno una volta resta disponibile. Le partite
  // salvate contano già di per sé. I nomi eliminati dal menu "Commander e carte"
  // finiscono in `hidden` e non ricompaiono nemmeno se sono nello storico.
  function rawNames() { try { return JSON.parse(localStorage.getItem(NKEY)) || {}; } catch { return {}; } }
  function saveRawNames(s) { try { localStorage.setItem(NKEY, JSON.stringify(s)); } catch { /* non essenziale */ } }

  // ---------- un nome = una voce, maiuscole/minuscole a parte ----------
  // "atraxa", "Atraxa" e "ATRAXA" sono lo stesso commander. Si tiene la forma
  // del collegamento alla carta se c'è, altrimenti quella "più curata"
  // (più parole con l'iniziale maiuscola, poi meno maiuscole in mezzo).
  const keyOf = s => String(s || '').trim().replace(/\s+/g, ' ').toLowerCase();
  function bestForm(a, b) {
    const tutteMaiusc = s => /[a-zà-ÿ]/i.test(s) && s === s.toUpperCase();
    if (tutteMaiusc(a) !== tutteMaiusc(b)) return tutteMaiusc(a) ? b : a;   // "ELFI" perde sempre
    const iniz = s => (s.match(/(^|[\s,'-])[A-ZÀ-Þ]/g) || []).length;
    const urla = s => (s.match(/[A-ZÀ-Þ]/g) || []).length;
    if (iniz(b) !== iniz(a)) return iniz(b) > iniz(a) ? b : a;
    return urla(b) < urla(a) ? b : a;   // "Atraxa" batte "ATRAXA"
  }
  function canonMap(list, prefer) {
    const m = new Map();
    for (const raw of list) {
      const s = String(raw || '').trim().replace(/\s+/g, ' '), k = s.toLowerCase();
      if (!k) continue;
      const p = prefer && prefer(k);
      m.set(k, p || (m.has(k) ? bestForm(m.get(k), s) : s));
    }
    return m;
  }

  function loadNames() {
    const s = rawNames();
    const hidden = new Set((s.hiddenCommanders || []).map(keyOf));
    const links = loadLinks();
    const names = [...(s.names || [])], commanders = [...(s.commanders || [])];
    for (const g of loadHistory()) {
      for (const p of (g.players || [])) {
        if (p.name) names.push(p.name);
        if (p.commander) commanders.push(p.commander);
      }
    }
    // anche i commander collegati a una carta sono "nomi conosciuti"
    Object.values(links).forEach(l => commanders.push(l.name));
    const ord = m => [...m.values()].sort((a, b) => a.localeCompare(b, 'it'));
    const cm = canonMap(commanders, k => links[k] && links[k].name);
    return { names: ord(canonMap(names)), commanders: ord(cm).filter(c => !hidden.has(keyOf(c))), canonCommander: k => cm.get(keyOf(k)) || k };
  }

  // Unifica i doppioni GIÀ salvati (nomi, commander, storico) una volta all'avvio.
  function unifyNames() {
    const s = rawNames(), links = loadLinks();
    const { canonCommander } = loadNames();
    const nm = canonMap([...(s.names || []), ...loadHistory().flatMap(g => (g.players || []).map(p => p.name))]);
    const canonName = n => nm.get(keyOf(n)) || n;
    const uniq = (arr, f) => [...canonMap((arr || []).map(f), k => links[k] && links[k].name).values()];
    saveRawNames({ ...s, names: uniq(s.names, canonName), commanders: uniq(s.commanders, canonCommander),
      hiddenCommanders: [...canonMap(s.hiddenCommanders || []).values()] });
    const h = loadHistory();
    let cambiato = false;
    h.forEach(g => {
      (g.players || []).forEach(p => {
        if (p.commander) { const c = canonCommander(p.commander); if (c !== p.commander) { p.commander = c; cambiato = true; } }
        if (p.name) { const n = canonName(p.name); if (n !== p.name) { p.name = n; cambiato = true; } }
      });
      if (g.winnerCommander) { const c = canonCommander(g.winnerCommander); if (c !== g.winnerCommander) { g.winnerCommander = c; cambiato = true; } }
      if (g.winner) { const n = canonName(g.winner); if (n !== g.winner) { g.winner = n; cambiato = true; } }
    });
    if (cambiato) saveHistory(h);
  }

  // Registra quello che l'utente ha scritto (chiamata all'avvio della partita).
  function rememberNames(players) {
    const s = rawNames();
    const names = [...(s.names || [])], commanders = [...(s.commanders || [])];
    let hidden = s.hiddenCommanders || [];
    for (const p of players) {
      const n = (p.name || '').trim(), c = (p.commander || '').trim();
      // "Giocatore 3" e simili sono segnaposto, non nomi scritti davvero.
      if (n && !/^Giocatore \d+$/.test(n)) names.push(n);
      if (c) { commanders.push(c); hidden = hidden.filter(h => keyOf(h) !== keyOf(c)); }
    }
    const links = loadLinks();
    saveRawNames({ ...s, names: [...canonMap(names).values()].slice(-200),
      commanders: [...canonMap(commanders, k => links[k] && links[k].name).values()].slice(-200), hiddenCommanders: hidden });
  }

  // ---------- collegamenti commander → carta ----------
  // { "atraxa": { name: "Atraxa", card: "Atraxa, Praetors' Voice", art: <url art_crop>, image: <url carta> } }
  function loadLinks() { try { return JSON.parse(localStorage.getItem(CKEY)) || {}; } catch { return {}; } }
  function saveLinks(m) { try { localStorage.setItem(CKEY, JSON.stringify(m)); } catch { alert('Memoria piena: collegamento non salvato.'); } }
  const linkOf = name => (name ? loadLinks()[String(name).trim().toLowerCase()] : null) || null;

  // ---------- winrate ----------
  function winrates() {
    const h = loadHistory(), m = {};
    const { canonCommander } = loadNames();
    for (const g of h) {
      for (const p of g.players) { const c = keyOf(p.commander); if (!c) continue; (m[c] = m[c] || { played: 0, wins: 0 }).played++; }
      const w = keyOf(g.winnerCommander); if (w) { (m[w] = m[w] || { played: 0, wins: 0 }).wins++; }
    }
    return Object.entries(m).map(([c, v]) => ({ commander: canonCommander(c), played: v.played, wins: v.wins, rate: v.played ? v.wins / v.played : 0 }))
      .sort((a, b) => b.rate - a.rate || b.played - a.played);
  }

  // ================= SETUP =================
  function ensureSetupPlayers() {
    while (setupPlayers.length < setupN) setupPlayers.push({ name: 'Giocatore ' + (setupPlayers.length + 1), commander: '' });
    if (setupPlayers.length > setupN) setupPlayers.length = setupN;
  }

  function cmdFieldHtml(p, i) {
    const l = linkOf(p.commander);
    return `<button type="button" class="lc-pin lc-cmdf${p.commander ? '' : ' empty'}" data-cmdf="${i}">
        ${l && l.art ? `<span class="lc-cmdf-img" style="background-image:url('${esc(l.art)}')"></span>` : ''}
        <span class="lc-cmdf-t">${p.commander ? esc(p.commander) : 'Comandante / mazzo'}</span>
      </button>`;
  }

  function renderSetup() {
    ensureSetupPlayers();
    const segC = [2, 3, 4, 5, 6, 7].map(v => `<button class="seg-btn ${v === setupN ? 'on' : ''}" data-p="${v}">${v}</button>`).join('');
    const segL = [20, 30, 40].map(v => `<button class="seg-btn ${v === setupLife ? 'on' : ''}" data-l="${v}">${v}</button>`).join('');
    const rows = setupPlayers.map((p, i) => `
      <div class="lc-prow">
        <span class="lc-pdot" style="background:${COLORS[i % COLORS.length]}"></span>
        <span class="lc-pwrap">
          <input class="lc-pin" data-i="${i}" data-f="name" value="${esc(p.name)}" placeholder="Giocatore ${i + 1}"
                 autocomplete="off" autocapitalize="words" />
        </span>
        <span class="lc-pwrap">${cmdFieldHtml(p, i)}</span>
      </div>`).join('');

    root().innerHTML = `
      <div class="life-setup">
        <h2>${SM.ic('controller')} Nuova partita</h2>
        <p class="muted">Quanti giocatori?</p>
        <div class="seg">${segC}</div>
        <p class="muted">Vite iniziali</p>
        <div class="seg">${segL}</div>
        <input id="lc-custom" type="number" inputmode="numeric" class="lc-custom" placeholder="…oppure personalizzate" />
        <div class="lc-lbl-row">
          <p class="muted lc-lbl">Giocatori e comandanti</p>
          <span class="hdr-acts">
            <button id="lc-seats" class="ghost sm" title="Come sono disposti i colori al tavolo">${SM.ic('table')} Tavolo</button>
            <button id="lc-cmdlib" class="ghost sm" title="Collega i nomi dei commander alle carte">${SM.ic('cards')} Commander</button>
          </span>
        </div>
        <div class="lc-prows">${rows}</div>
        <button id="lc-start" class="primary big">${SM.ic('play')} Inizia partita</button>
        ${renderHistory()}
      </div>`;

    root().querySelectorAll('[data-p]').forEach(b => b.onclick = () => { setupN = +b.dataset.p; renderSetup(); });
    root().querySelectorAll('[data-l]').forEach(b => b.onclick = () => { setupLife = +b.dataset.l; const ci = $('lc-custom'); if (ci) ci.value = ''; renderSetup(); });
    root().querySelectorAll('[data-cmdf]').forEach(b => b.onclick = () => openCmdPicker(+b.dataset.cmdf));
    $('lc-seats').onclick = openSeats;
    $('lc-cmdlib').onclick = openCmdLib;
    bindSuggestions();
    $('lc-start').onclick = () => { const c = parseInt($('lc-custom').value, 10); startGame(setupN, (c && c > 0) ? c : setupLife); };
    const ch = $('lc-clearhist');
    if (ch) ch.onclick = () => { if (confirm('Cancellare tutto lo storico delle partite?')) { saveHistory([]); renderSetup(); } };
    const ht = $('lc-hist-toggle');
    if (ht) ht.onclick = () => {
      histOpen = !histOpen;
      ht.setAttribute('aria-expanded', String(histOpen));
      SM.anim.fisarmonica($('lc-hist-panel'), histOpen);
    };
    SM.anim.dissolviTutte(root());
  }

  // Suggerimenti sotto i campi NOME: compaiono appena tocchi il campo (elenco
  // completo) e si restringono man mano che scrivi. (Il comandante ha il suo menu.)
  function bindSuggestions() {
    const voci = loadNames().names;
    root().querySelectorAll('.lc-pin[data-f="name"]').forEach(inp => {
      const i = +inp.dataset.i;
      let box = null, chiudi = null;
      const via = () => { if (box) { box.remove(); box = null; } clearTimeout(chiudi); };
      const mostra = () => {
        const q = inp.value.trim().toLowerCase();
        const lista = voci.filter(v => !q || v.toLowerCase().includes(q)).slice(0, 8);
        if (!lista.length) { via(); return; }
        if (!box) { box = document.createElement('div'); box.className = 'lc-sugg'; inp.parentNode.appendChild(box); }
        box.innerHTML = lista.map(v => `<button type="button" class="lc-sugg-i">${esc(v)}</button>`).join('');
        box.querySelectorAll('.lc-sugg-i').forEach((b, k) => {
          // mousedown/touchstart: scattano PRIMA del blur, altrimenti il
          // pannello sparirebbe prima di registrare il tocco.
          b.onmousedown = b.ontouchstart = (e) => {
            e.preventDefault();
            inp.value = lista[k];
            setupPlayers[i].name = lista[k];
            via();
            inp.blur();
          };
        });
      };
      inp.oninput = () => { setupPlayers[i].name = inp.value; mostra(); };
      inp.onfocus = mostra;
      inp.onclick = mostra;
      inp.onblur = () => { chiudi = setTimeout(via, 150); };
    });
  }

  function renderHistory() {
    const h = loadHistory();
    if (!h.length) return '';
    const wr = winrates().map(w => `
      <div class="lc-wr">
        <span class="lc-wr-c"><b>${esc(w.commander)}</b><small>${w.played} partite</small></span>
        <span class="lc-wr-bar"><span style="width:${Math.round(w.rate * 100)}%"></span></span>
        <span class="lc-wr-v"><b>${Math.round(w.rate * 100)}%</b><small>${w.wins} vinte</small></span>
      </div>`).join('');
    // "Ultime partite" = solo oggi e ieri, come i recenti: cambiando giorno le
    // più vecchie spariscono dalla lista (il winrate le conta comunque).
    const oggi = new Date(); oggi.setHours(0, 0, 0, 0);
    const ieri = oggi.getTime() - 864e5;
    const recenti = h.filter(g => gameTs(g) >= ieri);
    const recent = recenti.map(g => `<div class="lc-gline"><span class="lc-gday">${gameTs(g) >= oggi.getTime() ? 'Oggi' : 'Ieri'}</span> ${SM.ic('trophy')} ${esc(g.winnerCommander || g.winner || 'nessun vincitore')}${g.winnerCommander && g.winner ? ` <small class="muted">· ${esc(g.winner)}</small>` : ''}</div>`).join('')
      || '<p class="muted">Nessuna partita oggi o ieri.</p>';
    // Richiudibile e CHIUSO a ogni avvio. Aperto ha ALTEZZA FISSA: scorre il
    // contenuto, non tutta la schermata.
    return `
      <div class="fold lc-hist-fold">
        <button id="lc-hist-toggle" class="fold-h" aria-expanded="${histOpen}" aria-controls="lc-hist-panel">
          ${SM.ic('graph')}
          <span class="fold-t">Winrate mazzi e storico</span>
          <span class="fold-n">${h.length} partite</span>
          ${SM.ic('down', 'fold-c')}
        </button>
        <div id="lc-hist-panel" class="fold-p" ${histOpen ? '' : 'hidden'}>
          <div class="lc-hist lc-hist-scroll">
            ${wr || '<p class="muted">—</p>'}
            <h3 class="stat-h">Ultime partite · oggi e ieri</h3>
            ${recent}
          </div>
          <button id="lc-clearhist" class="ghost danger sm lc-clear">Cancella storico</button>
        </div>
      </div>`;
  }

  // ---------- anteprima della disposizione al tavolo ----------
  // Stessa logica del tavolo vero: 2 → sopra/sotto · pari → colonne sinistra/destra
  // · dispari → colonne + uno sotto. Le scritte sono girate come in partita.
  function seatsHtml(players) {
    const n = players.length;
    const cell = (p, rot) => `<div class="st-cell" style="--c:${p.color}">
        <span class="st-t ${rot}"><b>${esc(p.name)}</b>${p.commander ? `<small>${esc(p.commander)}</small>` : ''}</span></div>`;
    if (n === 2) return `<div class="st-table st-two">${cell(players[0], 'r180')}${cell(players[1], '')}</div>`;
    const odd = n % 2 === 1, side = odd ? (n - 1) / 2 : n / 2;
    const left = players.slice(0, side), right = players.slice(side, side * 2);
    return `<div class="st-table">
        <div class="st-mid">
          <div class="st-col">${left.map(p => cell(p, 'rl')).join('')}</div>
          <div class="st-col">${right.map(p => cell(p, 'rr')).join('')}</div>
        </div>
        ${odd ? `<div class="st-bot">${cell(players[n - 1], '')}</div>` : ''}
      </div>`;
  }
  function openSeats() {
    ensureSetupPlayers();
    const players = setupPlayers.slice(0, setupN).map((p, i) => ({ name: p.name || ('Giocatore ' + (i + 1)), commander: p.commander, color: COLORS[i % COLORS.length] }));
    const ov = ensureOverlay();
    ov.innerHTML = `<div class="lc-sheet">
      <div class="lc-sheet-h"><b>${SM.ic('table')} Disposizione al tavolo</b><button class="lc-close" data-close>${SM.ic('close')}</button></div>
      <p class="muted st-hint">Telefono in verticale al centro del tavolo: ognuno si siede dal lato del proprio colore.</p>
      ${seatsHtml(players)}
    </div>`;
    ov.onclick = (e) => { if (e.target === ov || e.target.closest('[data-close]')) closeModal(); };
    SM.nav.openOverlay(ov, 'giocatore');
  }

  // ---------- scelta del comandante (menu a scorrimento) ----------
  // Prima tutte le IMMAGINI (commander collegati a una carta), poi i NOMI che
  // una carta non ce l'hanno. Si può filtrare scrivendo o usare un nome nuovo.
  function openCmdPicker(i) {
    ensureSetupPlayers();
    const p = setupPlayers[i];
    const ov = ensureOverlay();
    ov.innerHTML = `<div class="lc-sheet cpk-sheet" style="--c:${COLORS[i % COLORS.length]}">
      <div class="lc-sheet-h"><b>Comandante di ${esc(p.name || 'Giocatore ' + (i + 1))}</b><button class="lc-close" data-close>${SM.ic('close')}</button></div>
      <input id="cpk-q" class="search-in" placeholder="Cerca o scrivi un nome…" autocomplete="off" autocapitalize="words">
      <div id="cpk-list"></div>
    </div>`;
    SM.nav.openOverlay(ov, 'giocatore');
    ov.onclick = (e) => { if (e.target === ov || e.target.closest('[data-close]')) closeModal(); };

    // un nome già noto scritto con altre maiuscole diventa quello già salvato
    const scegli = (name) => { setupPlayers[i].commander = name ? loadNames().canonCommander(name) : ''; closeModal(); renderSetup(); };
    const q = ov.querySelector('#cpk-q'), list = ov.querySelector('#cpk-list');
    function draw() {
      const t = q.value.trim(), tl = t.toLowerCase();
      const links = loadLinks();
      const conCarta = Object.values(links).filter(l => !tl || l.name.toLowerCase().includes(tl) || (l.card || '').toLowerCase().includes(tl))
        .sort((a, b) => a.name.localeCompare(b.name, 'it'));
      const soloNomi = loadNames().commanders.filter(c => !links[c.toLowerCase()] && (!tl || c.toLowerCase().includes(tl)));
      const esiste = t && (links[tl] || soloNomi.some(c => c.toLowerCase() === tl));
      list.innerHTML = `
        ${t && !esiste ? `<button class="secondary cpk-use" data-use="${esc(t)}">${SM.ic('plus')} Usa «${esc(t)}»</button>` : ''}
        ${conCarta.length ? `<div class="cpk-grid">${conCarta.map(l => `
          <button class="cpk-tile${l.name === p.commander ? ' on' : ''}" data-use="${esc(l.name)}">
            <span class="cpk-img" style="background-image:url('${esc(l.art || l.image || '')}')"></span>
            <span class="cpk-n">${esc(l.name)}</span></button>`).join('')}</div>` : ''}
        ${soloNomi.length ? `<div class="lc-sec-t">Solo nome</div><div class="cpk-names">${soloNomi.map(c =>
          `<button class="cpk-name${c === p.commander ? ' on' : ''}" data-use="${esc(c)}">${esc(c)}</button>`).join('')}</div>` : ''}
        ${!conCarta.length && !soloNomi.length && !t ? `<p class="muted">Nessun commander salvato. Scrivi un nome qui sopra, oppure collega i nomi alle carte con il bottone <b>Commander</b>.</p>` : ''}
        ${p.commander ? `<button class="ghost danger sm cpk-clear" data-use="">${SM.ic('close')} Nessun comandante</button>` : ''}`;
      list.querySelectorAll('[data-use]').forEach(b => b.onclick = () => scegli(b.dataset.use));
    }
    q.oninput = draw;
    q.onkeydown = (e) => { if (e.key === 'Enter' && q.value.trim()) scegli(q.value.trim().slice(0, 40)); };
    draw();
  }

  // ---------- menu "Commander e carte": scorciatoie nome → carta ----------
  function openCmdLib() {
    const ov = ensureOverlay();
    ov.innerHTML = `<div class="lc-sheet cl-sheet">
      <div class="lc-sheet-h"><b>${SM.ic('cards')} Commander e carte</b><button class="lc-close" data-close>${SM.ic('close')}</button></div>
      <div class="cl-add">
        <div class="lc-sec-t cl-new-t">${SM.ic('plus')} Nuovo commander</div>
        <p class="muted cl-hint">Crealo quando vuoi, anche senza aver mai giocato: un nome (es. <i>Atraxa</i> o <i>mazzo elfi</i>) e, se vuoi, la carta del comandante, così quando lo scegli vedi l'immagine.</p>
        <input id="cl-name" class="search-in" placeholder="Nome (se vuoto, quello della carta)" autocomplete="off" autocapitalize="words">
        <input id="cl-card" class="search-in" placeholder="Carta del comandante (facoltativa)…" autocomplete="off" autocapitalize="off" spellcheck="false">
        <button id="cl-save" class="primary sm cl-save">${SM.ic('save')} Salva</button>
        <div id="cl-st" class="muted cl-st"></div>
      </div>
      <div id="cl-list"></div>
    </div>`;
    SM.nav.openOverlay(ov, 'giocatore');
    ov.onclick = (e) => { if (e.target === ov || e.target.closest('[data-close]')) closeModal(); };

    const nameIn = ov.querySelector('#cl-name'), cardIn = ov.querySelector('#cl-card'), st = ov.querySelector('#cl-st'), list = ov.querySelector('#cl-list');

    async function collega(cardName) {
      st.innerHTML = `<span class="spinner"></span> Carico ${esc(cardName)}…`;
      const c = await SM.scryfall.cardByName(cardName);
      if (!c || !c.image) { st.textContent = 'Carta non trovata (serve internet).'; return; }
      // se il nome esiste già (anche con altre maiuscole) si usa quello: niente doppioni
      const name = loadNames().canonCommander((nameIn.value.trim() || c.name).slice(0, 40));
      const m = loadLinks();
      // l'"art crop" di Scryfall è l'illustrazione senza cornice: perfetta per le miniature
      m[keyOf(name)] = { name, card: c.name, image: c.image, art: c.image.replace('/normal/', '/art_crop/') };
      saveLinks(m);
      // un nome collegato torna visibile anche se era stato eliminato
      const s = rawNames();
      s.hiddenCommanders = (s.hiddenCommanders || []).filter(h => h.toLowerCase() !== name.toLowerCase());
      saveRawNames(s);
      nameIn.value = ''; cardIn.value = '';
      st.innerHTML = SM.ic('ok') + ' ' + esc(name) + ' → ' + esc(c.name);
      draw();
    }
    // Solo il nome, senza carta: finisce fra i commander salvati (lo colleghi dopo).
    function soloNome(raw) {
      const name = loadNames().canonCommander(raw.slice(0, 40));
      const s = rawNames();
      s.commanders = [...canonMap([...(s.commanders || []), name]).values()];
      s.hiddenCommanders = (s.hiddenCommanders || []).filter(h => keyOf(h) !== keyOf(name));
      saveRawNames(s);
      nameIn.value = '';
      st.innerHTML = SM.ic('ok') + ' Salvato «' + esc(name) + '» (senza carta: puoi collegarla dopo).';
      draw();
    }
    function salva() {
      const card = cardIn.value.trim(), name = nameIn.value.trim();
      if (card.length >= 3) collega(card);
      else if (name) soloNome(name);
      else { st.textContent = 'Scrivi almeno il nome o la carta.'; nameIn.focus(); }
    }
    SM.suggest.attach(cardIn, { onPick: collega });
    cardIn.addEventListener('keydown', (e) => { if (e.key === 'Enter' && cardIn.value.trim().length >= 3) collega(cardIn.value.trim()); });
    nameIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') { if (cardIn.value.trim()) salva(); else cardIn.focus(); } });
    ov.querySelector('#cl-save').onclick = salva;

    function draw() {
      const links = loadLinks();
      const conCarta = Object.values(links).sort((a, b) => a.name.localeCompare(b.name, 'it'));
      const soloNomi = loadNames().commanders.filter(c => !links[c.toLowerCase()]);
      list.innerHTML = `
        <div class="lc-sec-t">Con carta · ${conCarta.length}</div>
        ${conCarta.length ? `<div class="cpk-grid">${conCarta.map(l => `
          <div class="cpk-tile cl-tile">
            <span class="cpk-img" style="background-image:url('${esc(l.art || l.image)}')"></span>
            <span class="cpk-n">${esc(l.name)}${l.card && l.card !== l.name ? `<small>${esc(l.card)}</small>` : ''}</span>
            <button class="cl-x" data-unlink="${esc(l.name)}" title="Togli la carta" aria-label="Togli la carta a ${esc(l.name)}">${SM.ic('close')}</button>
          </div>`).join('')}</div>` : '<p class="muted">Nessuno ancora.</p>'}
        <div class="lc-sec-t">Solo nome · ${soloNomi.length}</div>
        ${soloNomi.length ? soloNomi.map(c => `<div class="lc-row2">
            <span class="lc-row-l">${esc(c)}</span>
            <button class="ghost sm" data-link="${esc(c)}">${SM.ic('cards')} Collega carta</button>
            <button class="ghost danger icon-btn" data-delname="${esc(c)}" title="Elimina nome" aria-label="Elimina ${esc(c)}">${SM.ic('trash')}</button>
          </div>`).join('') : '<p class="muted">Nessuno.</p>'}`;
      list.querySelectorAll('[data-unlink]').forEach(b => b.onclick = () => {
        const m = loadLinks(); delete m[b.dataset.unlink.toLowerCase()]; saveLinks(m); draw();
      });
      list.querySelectorAll('[data-link]').forEach(b => b.onclick = () => {
        nameIn.value = b.dataset.link; cardIn.value = ''; cardIn.focus();
        st.textContent = 'Scrivi la carta da collegare a «' + b.dataset.link + '».';
      });
      list.querySelectorAll('[data-delname]').forEach(b => b.onclick = () => {
        const n = b.dataset.delname;
        if (!confirm(`Eliminare «${n}» dai commander salvati? (Lo storico delle partite non cambia.)`)) return;
        const s = rawNames();
        s.commanders = (s.commanders || []).filter(c => c.toLowerCase() !== n.toLowerCase());
        s.hiddenCommanders = [...new Set([...(s.hiddenCommanders || []), n])];
        saveRawNames(s);
        draw();
      });
      SM.anim.dissolviTutte(list);
    }
    draw();
  }

  function startGame(n, life, players0) {
    ensureSetupPlayers();
    const src = players0 || setupPlayers;
    const players = [];
    for (let i = 0; i < n; i++) {
      const sp = src[i] || {};
      players.push({
        id: i, name: (sp.name || ('Giocatore ' + (i + 1))).slice(0, 24), commander: (sp.commander || '').slice(0, 40),
        color: COLORS[i % COLORS.length], life, poison: 0, energy: 0, experience: 0, cmd: {}, monarch: false
      });
    }
    rememberNames(players);   // da qui in poi questi nomi saranno suggeriti
    game = { n, startLife: life, players, t0: Date.now() };
    turn = null;
    Object.keys(deltaState).forEach(k => delete deltaState[k]);
    save();
    renderGame();
  }

  // ================= GIOCO =================
  function renderGame() {
    const alive = game.players.filter(p => !isDead(p));
    const won = game.players.length > 1 && alive.length === 1;
    let banner = '';
    if (won) {
      const w = alive[0];
      banner = `<div class="lc-winner">${SM.ic('trophy')} <b>${esc(w.name)}</b>${w.commander ? ' · ' + esc(w.commander) : ''}
        <button id="lc-save" class="primary lc-savebtn">${SM.ic('save')} Salva</button></div>`;
      if (turn) {
        const tm = { ...turn.times }; tm[turn.active] = (tm[turn.active] || 0) + turnElapsed();
        banner += `<div class="lc-times">${SM.ic('timer')} ${game.players.map(p => `${esc(p.name)} ${fmtTime(tm[p.id] || 0)}`).join(' · ')}</div>`;
      }
    }
    // Layout "a tavolo" col telefono in verticale:
    // 2 → sopra/sotto · pari>2 → sinistra/destra · dispari>2 → sinistra/destra + uno sotto.
    const ps = game.players;
    let table;
    if (game.n === 2) {
      table = `<div class="lc-area">${panelHtml(ps[0], 'r180')}</div>
               <div class="lc-area">${panelHtml(ps[1], '')}</div>`;
    } else {
      const odd = game.n % 2 === 1;
      const bottom = odd ? ps[ps.length - 1] : null;
      const side = odd ? (game.n - 1) / 2 : game.n / 2;
      const left = ps.slice(0, side), right = ps.slice(side, side * 2);
      table = `
        <div class="lc-mid">
          <div class="lc-col">${left.map(p => cellHtml(p, 's-left')).join('')}</div>
          <div class="lc-col">${right.map(p => cellHtml(p, 's-right')).join('')}</div>
        </div>
        ${bottom ? `<div class="lc-area lc-botarea">${panelHtml(bottom, '')}</div>` : ''}`;
    }

    // Barra sottile solo quando i turni sono attivi: turno + "Passa turno".
    // Dadi, Primo, Nuova, Salva e il tempo di partita stanno nel menu ☰.
    const turnActive = turn && !won;
    const turnInfo = turnActive ? `<span class="lc-turninfo">Turno ${turn.count} · <b style="color:${game.players[turn.active].color}">${esc(game.players[turn.active].name)}</b> · <span id="lc-turntime">${fmtTime(turnElapsed())}</span></span>` : '';
    const bar = turnActive ? `<div class="lc-turnbar">${turnInfo}
        <button id="lc-pass" class="primary sm lc-pass">${SM.ic('skip')} Passa</button></div>` : '';

    root().innerHTML = `
      <div class="lc-game">
        ${bar}
        ${banner}
        <div class="lc-table">${table}</div>
      </div>`;

    game.players.forEach(p => bindPanel(p.id));
    fitCmdChips();
    const pb = $('lc-pass'); if (pb) pb.onclick = passTurn;
    const sb = $('lc-save'); if (sb) sb.onclick = () => saveGame();

    // cronometri live (turno e partita)
    if (ticker) { clearInterval(ticker); ticker = null; }
    if (turnActive) {
      ticker = setInterval(() => {
        const t = $('lc-turntime');
        if (!t) { clearInterval(ticker); ticker = null; return; }
        t.textContent = fmtTime(turnElapsed());
      }, 1000);
    }
  }

  function cellHtml(p, side) { return `<div class="lc-cell ${side}">${panelHtml(p, '')}</div>`; }

  // Danni da commander ricevuti: uno per avversario, dal più alto. Mostrano il
  // NOME DEL COMMANDER (o del giocatore se non l'ha scritto) e il suo colore.
  function cmdChipsHtml(p) {
    return game.players
      .filter(q => q.id !== p.id && (p.cmd[q.id] || 0) > 0)
      .map(q => ({ q, v: p.cmd[q.id] }))
      .sort((a, b) => b.v - a.v)
      .map(({ q, v }, k) => `<button class="lc-chip lc-cd${v >= 21 ? ' dead' : v >= 15 ? ' hot' : ''}${k === 0 ? ' top' : ''}" data-act="more" style="--q:${q.color}"
          title="Danni da ${esc(q.commander || q.name)}">${SM.ic('swords')}<span class="lc-cd-n">${esc(q.commander || q.name)}</span><b>${v}</b></button>`)
      .join('');
  }

  function panelHtml(p, mode) {
    const dead = isDead(p), big5 = game.n <= 4;
    const r = mode === 'r180' ? ' r180' : '';
    const active = turn && turn.active === p.id ? ' lc-active' : '';
    const dv = deltaState[p.id];
    const deltaHtml = `<span class="lc-delta ${dv ? (dv < 0 ? 'neg' : 'pos') : 'hidden'}">${dv ? (dv > 0 ? '+' : '') + dv : ''}</span>`;
    return `
      <div class="lc-pl${dead ? ' dead' : ''}${active}${r}" style="--c:${p.color}" data-id="${p.id}">
        <span class="lc-name" data-act="name">${p.monarch ? SM.ic('crown') + ' ' : ''}${esc(p.name)}</span>
        ${p.commander ? `<span class="lc-cmd">${esc(p.commander)}</span>` : ''}
        <div class="lc-lifewrap">
          ${big5 ? '<button class="lc-b big5" data-life="-5">−5</button>' : ''}
          <button class="lc-b" data-life="-1" aria-label="Meno uno (tieni premuto per continuare)">−</button>
          <span class="lc-life">${p.life}</span>
          <button class="lc-b" data-life="1" aria-label="Più uno (tieni premuto per continuare)">+</button>
          ${big5 ? '<button class="lc-b big5" data-life="5">+5</button>' : ''}
        </div>
        ${deltaHtml}
        <div class="lc-chips">
          ${p.poison ? `<button class="lc-chip hot" data-act="more">${SM.ic('poison')} ${p.poison}</button>` : ''}
          ${cmdChipsHtml(p)}
          <button class="lc-chip more" data-act="more">⋯</button>
        </div>
        ${dead ? `<div class="lc-deadtag" title="${deadReason(p)}">${SM.ic('close')}</div>` : ''}
      </div>`;
  }

  // Se i danni da commander non ci stanno tutti nel pannello, resta visibile
  // solo il più alto: quello da cui sei più a rischio.
  function fitCmdChips() {
    root().querySelectorAll('.lc-chips').forEach(box => {
      box.classList.remove('only-top');
      if (box.querySelectorAll('.lc-cd').length > 1 && box.scrollWidth > box.clientWidth + 1) box.classList.add('only-top');
    });
  }

  function bindPanel(id) {
    const el = root().querySelector(`.lc-pl[data-id="${id}"]`);
    if (!el) return;
    const p = game.players[id];
    el.querySelectorAll('[data-act]').forEach(b => {
      b.onclick = (e) => {
        e.stopPropagation();
        const a = b.dataset.act;
        if (a === 'name') { const n = prompt('Nome giocatore:', p.name); if (n) { p.name = n.slice(0, 24); save(); renderGame(); } }
        else if (a === 'more') openModal(id);
      };
    });
    el.querySelectorAll('[data-life]').forEach(b => bindHold(b, id, +b.dataset.life));
  }

  // ---------- − / + con pressione prolungata ----------
  // Tocco = un passo. Tenendo premuto, dopo mezzo secondo la vita continua a
  // scendere/salire finché non lasci, sempre più veloce. Vale per qualsiasi
  // numero di giocatori (con 5+ non ci sono i tasti ±5).
  const HOLD_DELAY = 500;
  function bindHold(btn, id, step) {
    btn.addEventListener('contextmenu', e => e.preventDefault());
    btn.addEventListener('pointerdown', (e) => {
      if (e.button) return;
      e.preventDefault(); e.stopPropagation();
      try { btn.setPointerCapture(e.pointerId); } catch (err) { /* */ }
      stopHold(false);
      const h = { id, step, btn, fired: false, n: 0 };
      holding = h;
      btn.classList.add('pressed');
      h.timer = setTimeout(() => {
        h.fired = true;
        const tick = () => {
          if (holding !== h) return;
          chgLifeLive(id, step);
          h.n++;
          h.iv = setTimeout(tick, h.n > 25 ? 45 : h.n > 10 ? 90 : 160);   // accelera
        };
        tick();
      }, HOLD_DELAY);
    });
    const fine = (applica) => () => { if (holding && holding.btn === btn) stopHold(applica); };
    btn.addEventListener('pointerup', fine(true));
    btn.addEventListener('pointercancel', fine(false));
    btn.addEventListener('lostpointercapture', fine(false));
  }
  function stopHold(applica) {
    const h = holding;
    if (!h) return;
    holding = null;
    clearTimeout(h.timer); clearTimeout(h.iv);
    h.btn.classList.remove('pressed');
    if (!h.fired && applica) chgLife(h.id, h.step);   // tocco breve: un passo
    else if (h.fired) renderGame();                    // fine dello scorrimento: ridisegno completo
  }

  function bumpDelta(id, d) {
    deltaState[id] = (deltaState[id] || 0) + d;
    clearTimeout(deltaTimers[id]);
    // l'anteprima sparisce dopo ~3s di inattività (non mentre stai tenendo premuto)
    deltaTimers[id] = setTimeout(() => { delete deltaState[id]; if (!holding && game) renderGame(); }, 3000);
  }

  function chgLife(id, d) {
    game.players[id].life += d; save();
    bumpDelta(id, d);
    renderGame();
  }

  // Durante la pressione prolungata: aggiorna SOLO i numeri, senza ridisegnare
  // (ridisegnando sparirebbe il bottone che stai tenendo premuto).
  function chgLifeLive(id, d) {
    const p = game.players[id];
    p.life += d; save();
    bumpDelta(id, d);
    const el = root().querySelector(`.lc-pl[data-id="${id}"]`);
    if (!el) return;
    el.querySelector('.lc-life').textContent = p.life;
    const dl = el.querySelector('.lc-delta'), dv = deltaState[id];
    if (dl) { dl.textContent = (dv > 0 ? '+' : '') + dv; dl.className = 'lc-delta ' + (dv < 0 ? 'neg' : 'pos'); }
    el.classList.toggle('dead', isDead(p));
  }

  // Data della partita in ms. Le partite salvate prima avevano solo "17/12/2026".
  function gameTs(g) {
    if (g.ts) return g.ts;
    const m = String(g.date || '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    return m ? new Date(+m[3], +m[2] - 1, +m[1]).getTime() : 0;
  }

  // Salva dal menu ☰: si sceglie chi ha vinto (anche a partita non finita).
  function saveDialog() {
    const alive = game.players.filter(p => !isDead(p));
    const ov = ensureOverlay();
    ov.innerHTML = `<div class="lc-sheet"><div class="lc-sheet-h"><b>${SM.ic('save')} Salva partita</b><button class="lc-close" data-close>${SM.ic('close')}</button></div>
      <div class="lc-sec-t">Chi ha vinto?</div>
      <div class="sv-list">${game.players.map(p => `<button class="sv-p${alive.length === 1 && alive[0].id === p.id ? ' on' : ''}${isDead(p) ? ' dead' : ''}" data-w="${p.id}" style="--c:${p.color}">
          <i class="dot" style="background:${p.color}"></i><span><b>${esc(p.name)}</b>${p.commander ? `<small>${esc(p.commander)}</small>` : ''}</span>${isDead(p) ? '<small class="muted">eliminato</small>' : ''}</button>`).join('')}
        <button class="ghost sm" data-w="-1">Nessun vincitore</button>
      </div></div>`;
    ov.onclick = (e) => {
      if (e.target === ov || e.target.closest('[data-close]')) { closeModal(); return; }
      const b = e.target.closest('[data-w]');
      if (!b) return;
      closeModal();
      saveGame(+b.dataset.w);
    };
    SM.nav.openOverlay(ov, 'giocatore');
  }

  // winnerId: id del vincitore, -1 = nessuno, undefined = l'unico rimasto vivo.
  function saveGame(winnerId) {
    const alive = game.players.filter(p => !isDead(p));
    const w = winnerId === undefined ? (alive.length === 1 ? alive[0] : null) : (game.players[winnerId] || null);
    const rec = {
      date: new Date().toLocaleDateString('it-IT'), ts: Date.now(), life: game.startLife,
      players: game.players.map(p => ({ name: p.name, commander: p.commander })),
      winner: w ? w.name : '', winnerCommander: w ? w.commander : ''
    };
    const h = loadHistory(); h.unshift(rec); saveHistory(h);
    const prev = game;
    game = null; localStorage.removeItem(KEY);
    // la schermata di setup riparte con gli stessi giocatori: comodo per la prossima
    setupN = prev.n; setupPlayers = prev.players.map(p => ({ name: p.name, commander: p.commander }));
    renderSetup();
    alert('Partita salvata! ' + (rec.winnerCommander || rec.winner || ''));
  }

  // ---------- MODALE CONTATORI ----------
  function openModal(id) {
    const ov = ensureOverlay();
    renderModal(id, ov); SM.nav.openOverlay(ov, 'giocatore');
  }
  function closeModal() { SM.nav.closeOverlay('giocatore'); }

  function stepRow(label, val, key, id, max) {
    return `<div class="lc-row2${max && val >= max ? ' lc-warn' : ''}">
      <span class="lc-row-l">${label}</span>
      <span class="q lc-q"><button data-k="${key}" data-id="${id}" data-d="-1" aria-label="Meno uno">−</button>
      <strong class="lc-row-v">${val}${max ? '/' + max : ''}</strong>
      <button data-k="${key}" data-id="${id}" data-d="1" aria-label="Più uno">+</button></span>
    </div>`;
  }

  function renderModal(id, ov) {
    const p = game.players[id];
    const cmdRows = game.players.filter(q => q.id !== id).map(q => {
      const v = p.cmd[q.id] || 0;
      return `<div class="lc-row2${v >= 21 ? ' lc-warn' : ''}">
        <span class="lc-row-l"><i class="dot" style="background:${q.color}"></i><span class="lc-cdl">${esc(q.commander || q.name)}${q.commander ? `<small>${esc(q.name)}</small>` : ''}</span></span>
        <span class="q lc-q"><button data-cmd="${q.id}" data-id="${id}" data-d="-1" aria-label="Meno uno">−</button>
        <strong class="lc-row-v">${v}/21</strong>
        <button data-cmd="${q.id}" data-id="${id}" data-d="1" aria-label="Più uno">+</button></span>
      </div>`;
    }).join('');

    ov.innerHTML = `
      <div class="lc-sheet" style="--c:${p.color}">
        <div class="lc-sheet-h"><b>${esc(p.name)}${p.commander ? ' · ' + esc(p.commander) : ''}</b><button class="lc-close" data-close>${SM.ic('close')}</button></div>
        <div class="lc-sec-t">Veleno · Energia · Esperienza</div>
        ${stepRow(SM.ic('poison') + ' Veleno', p.poison, 'poison', id, 10)}
        ${stepRow(SM.ic('energy') + ' Energia', p.energy, 'energy', id, 0)}
        ${stepRow(SM.ic('star') + ' Esperienza', p.experience, 'experience', id, 0)}
        <div class="lc-sec-t">${SM.ic('swords')} Danni da Commander (elim. a 21)</div>
        ${cmdRows || '<p class="muted">Nessun avversario.</p>'}
        <button class="lc-monarch ${p.monarch ? 'on' : ''}" data-monarch="${id}">${SM.ic('crown')} ${p.monarch ? 'È il monarca' : 'Rendi monarca'}</button>
        <button class="lc-concede" data-concede="${id}">${SM.ic('flag')} Concedi / elimina</button>
      </div>`;

    ov.onclick = (e) => { if (e.target === ov || e.target.closest('[data-close]')) closeModal(); };
    // Aggiornamento IN LOCO del valore (niente ridisegno della finestra → lo scroll non salta).
    const MAXK = { poison: 10, energy: 0, experience: 0 };
    ov.querySelectorAll('[data-k]').forEach(b => b.onclick = () => {
      const k = b.dataset.k;
      p[k] = Math.max(0, (p[k] || 0) + (+b.dataset.d));
      save();
      const row = b.closest('.lc-row2'), max = MAXK[k] || 0;
      if (row) {
        row.querySelector('.lc-row-v').textContent = p[k] + (max ? '/' + max : '');
        row.classList.toggle('lc-warn', max ? p[k] >= max : false);
      }
      renderGame();
    });
    ov.querySelectorAll('[data-cmd]').forEach(b => b.onclick = () => {
      const o = b.dataset.cmd, before = p.cmd[o] || 0, after = Math.max(0, before + (+b.dataset.d));
      p.cmd[o] = after; p.life -= (after - before);
      save();
      const row = b.closest('.lc-row2');
      if (row) {
        row.querySelector('.lc-row-v').textContent = after + '/21';
        row.classList.toggle('lc-warn', after >= 21);
      }
      renderGame();
    });
    const mb = ov.querySelector('[data-monarch]');
    if (mb) mb.onclick = () => {
      const was = p.monarch;
      game.players.forEach(q => q.monarch = false);
      p.monarch = !was;
      save();
      mb.classList.toggle('on', p.monarch);
      mb.innerHTML = SM.ic('crown') + ' ' + (p.monarch ? 'È il monarca' : 'Rendi monarca');
      renderGame();
    };
    const cb = ov.querySelector('[data-concede]');
    if (cb) cb.onclick = () => { p.life = 0; save(); closeModal(); renderGame(); };
  }

  // ---------- STRUMENTI ----------
  function ensureOverlay() {
    let ov = $('lc-modal');
    if (!ov) { ov = document.createElement('div'); ov.id = 'lc-modal'; ov.className = 'lc-overlay'; document.body.appendChild(ov); }
    return ov;
  }
  function rollDialog() {
    const ov = ensureOverlay();
    const draw = (txt) => {
      ov.innerHTML = `<div class="lc-sheet"><div class="lc-sheet-h"><b>${SM.ic('dice')} Dadi & moneta</b><button class="lc-close" data-close>${SM.ic('close')}</button></div>
        <div class="lc-roll">${txt}</div>
        <div class="lc-roll-btns"><button class="secondary" data-roll="20">D20</button><button class="secondary" data-roll="6">D6</button><button class="secondary" data-roll="2">Moneta</button></div></div>`;
      ov.onclick = (e) => { if (e.target === ov || e.target.closest('[data-close]')) closeModal(); };
      ov.querySelectorAll('[data-roll]').forEach(b => b.onclick = () => { const s = +b.dataset.roll; draw(s === 2 ? (Math.random() < 0.5 ? SM.ic('coin') + ' Testa' : SM.ic('coin') + ' Croce') : SM.ic('dice') + ' ' + (1 + Math.floor(Math.random() * s))); });
    };
    draw('Tocca un pulsante'); SM.nav.openOverlay(ov, 'giocatore');
  }
  // "Primo": estrae il primo giocatore, poi scegli tu la direzione → parte il conteggio turni.
  function turnDialog() {
    const p = game.players[Math.floor(Math.random() * game.players.length)];
    const ov = ensureOverlay();
    ov.innerHTML = `<div class="lc-sheet"><div class="lc-sheet-h"><b>${SM.ic('target')} Primo di mano</b><button class="lc-close" data-close>${SM.ic('close')}</button></div>
      <div class="lc-roll" style="color:${p.color}">${esc(p.name)}</div>
      <div class="lc-sec-t">Direzione dei turni</div>
      <div class="lc-roll-btns"><button class="secondary" data-dir="1">${SM.ic('cw')} Orario</button><button class="secondary" data-dir="-1">${SM.ic('ccw')} Antiorario</button></div></div>`;
    ov.onclick = (e) => { if (e.target === ov || e.target.closest('[data-close]')) closeModal(); };
    ov.querySelectorAll('[data-dir]').forEach(b => b.onclick = () => {
      turn = { active: p.id, dir: +b.dataset.dir, startTs: Date.now(), times: {}, count: 1 };
      closeModal(); renderGame();
    });
    SM.nav.openOverlay(ov, 'giocatore');
  }

  // Ordine dei posti in senso ORARIO attorno al tavolo (segue la disposizione a schermo).
  function seatOrder() {
    const n = game.n;
    if (n === 2) return [0, 1];
    const even = n % 2 === 0;
    const side = even ? n / 2 : (n - 1) / 2;
    const left = Array.from({ length: side }, (_, i) => i);        // colonna sinistra (dall'alto)
    const right = Array.from({ length: side }, (_, i) => side + i); // colonna destra (dall'alto)
    const tailLeft = left.slice(1).reverse();                       // sinistra dal basso verso l'alto (escl. il primo)
    // orario: alto-sx → alto-dx → giù a destra → (eventuale sotto) → su a sinistra
    return even ? [left[0], ...right, ...tailLeft]
                : [left[0], ...right, n - 1, ...tailLeft];
  }

  // Passa al prossimo giocatore vivo nella direzione scelta, accumulando il tempo del turno.
  function passTurn() {
    if (!turn) return;
    turn.times[turn.active] = (turn.times[turn.active] || 0) + turnElapsed();
    const order = seatOrder(), m = order.length, pos = order.indexOf(turn.active);
    for (let k = 1; k <= m; k++) {
      const cand = order[((pos + turn.dir * k) % m + m) % m];
      if (!isDead(game.players[cand])) { turn.active = cand; break; }
    }
    turn.startTs = Date.now(); turn.count++;
    renderGame();
  }

  function newGame() {
    if (!confirm('Iniziare una nuova partita senza salvare? La partita attuale sarà persa.')) return;
    turn = null; game = null; localStorage.removeItem(KEY); renderSetup();
  }

  // ---------- menu ☰ nella testata (solo scheda Gioco) ----------
  // In partita la prima voce è il CRONOMETRO: solo da guardare (da quanto dura
  // la partita), si aggiorna da solo finché il menu è aperto.
  let tmTicker = null;
  function openTopMenu() {
    let ov = $('tm-ov');
    if (!ov) { ov = document.createElement('div'); ov.id = 'tm-ov'; ov.className = 'lc-overlay tm-ov'; document.body.appendChild(ov); }
    const inGame = !!(game && game.players);
    if (inGame && !game.t0) { game.t0 = Date.now(); save(); }   // partite iniziate prima di questa versione
    const durata = () => fmtTime(Date.now() - game.t0);
    const item = (act, icon, label, extra) => `<button class="tm-i" data-tm="${act}" role="menuitem">${SM.ic(icon)}<span>${label}</span>${extra || ''}</button>`;
    ov.innerHTML = `<div class="tm-menu" role="menu">
      ${inGame ? `<div class="tm-clock" aria-live="off">${SM.ic('timer')}<span>Partita in corso</span><b id="tm-time">${durata()}</b></div><div class="tm-sep"></div>` : ''}
      ${item('dice', 'dice', 'Dadi e moneta')}
      ${inGame ? `
        ${turn ? '' : item('first', 'target', 'Primo di mano')}
        ${item('cmdlib', 'cards', 'Commander e carte')}
        <div class="tm-sep"></div>
        ${item('new', 'play', 'Nuova partita')}
        ${item('save', 'save', 'Salva partita')}` : `
        ${item('seats', 'table', 'Disposizione al tavolo')}
        ${item('cmdlib', 'cards', 'Commander e carte')}`}
    </div>`;
    SM.nav.openOverlay(ov, 'menu-gioco');
    clearInterval(tmTicker);
    if (inGame) tmTicker = setInterval(() => {
      const t = $('tm-time');
      if (!t || !ov.classList.contains('show') || !game || !game.t0) { clearInterval(tmTicker); return; }
      t.textContent = durata();
    }, 1000);
    const chiudi = () => SM.nav.closeOverlay('menu-gioco');
    ov.onclick = (e) => {
      const b = e.target.closest('[data-tm]');
      if (!b) { if (e.target === ov) chiudi(); return; }
      const a = b.dataset.tm;
      chiudi();
      // le finestre si aprono dopo la chiusura del menu (stessa pila del tasto indietro)
      setTimeout(() => {
        if (a === 'dice') rollDialog();
        else if (a === 'first') turnDialog();
        else if (a === 'save') saveDialog();
        else if (a === 'new') newGame();
        else if (a === 'seats') openSeats();
        else if (a === 'cmdlib') openCmdLib();
      }, 60);
    };
  }
  const tmb = $('top-menu');
  if (tmb) tmb.addEventListener('click', openTopMenu);

  try { unifyNames(); } catch (e) { /* dati vecchi illeggibili: si va avanti lo stesso */ }

  function render() { if (game && game.players) renderGame(); else renderSetup(); }
  const tab = document.querySelector('[data-view="view-life"]');
  if (tab) tab.addEventListener('click', render);
  render();
})();
