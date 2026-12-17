// Combo finder — incrocia un mazzo con il database di Commander Spellbook.
// ONLINE: il database completo delle combo pesa ~620 MB, non si impacchetta.
//
// L'API di Commander Spellbook accetta CORS solo dal proprio sito, quindi dalla
// WebView passiamo dal plugin HTTP nativo di Capacitor (che non e' soggetto a
// CORS). Nella versione web (PWA) la chiamata viene bloccata dal browser: la
// scheda lo dice chiaramente invece di fallire in silenzio.
(function () {
  window.SM = window.SM || {};

  const API = 'https://backend.commanderspellbook.com/find-my-combos';
  const COMBO_URL = 'https://commanderspellbook.com/combo/';

  const esc = s => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

  const isNative = () => !!(window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function'
    && window.Capacitor.isNativePlatform());
  const nativeHttp = () => (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.CapacitorHttp) || null;

  // true se qui possiamo davvero raggiungere l'API (app nativa col plugin HTTP).
  function available() { return !!(isNative() && nativeHttp()); }

  async function post(body) {
    const http = available() ? nativeHttp() : null;
    if (http) {
      const res = await http.request({
        url: API, method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
        data: body
      });
      if (res.status < 200 || res.status >= 300) throw new Error('HTTP ' + res.status);
      return typeof res.data === 'string' ? JSON.parse(res.data) : res.data;
    }
    // Ripiego: nel browser funziona solo se un giorno apriranno il CORS.
    const res = await fetch(API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
      body: JSON.stringify(body)
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return res.json();
  }

  // ------------------------------------------------------------- elaborazione --

  const cardsOf = v => (v.uses || []).map(u => u.card && u.card.name).filter(Boolean);

  function normalize(v, have) {
    const cards = cardsOf(v);
    return {
      id: v.id,
      url: COMBO_URL + v.id,
      cards,
      missing: cards.filter(n => !have.has(n.toLowerCase())),
      produces: (v.produces || []).map(p => p.feature && p.feature.name).filter(Boolean),
      description: v.description || '',
      prereq: [v.easyPrerequisites, v.notablePrerequisites].filter(Boolean).join(' '),
      mana: v.manaNeeded || '',
      identity: v.identity || '',
      popularity: v.popularity || 0,
      legalCommander: !!(v.legalities && v.legalities.commander)
    };
  }

  // Ordina: prima quelle a cui manca meno, poi le piu' giocate.
  const byUsefulness = (a, b) => (a.missing.length - b.missing.length) || (b.popularity - a.popularity);

  // deck = oggetto mazzo dell'app ({ cards: [...], commander: id }).
  async function find(deck, idOf) {
    const cards = deck.cards || [];
    const cmdId = deck.commander;
    const commanders = [], main = [];
    const have = new Set();

    for (const c of cards) {
      if (!c.name) continue;
      have.add(c.name.toLowerCase());
      const entry = { card: c.name, quantity: c.qty || 1 };
      if (idOf && cmdId && idOf(c) === cmdId) commanders.push(entry); else main.push(entry);
    }
    if (!main.length && !commanders.length) return { empty: true };

    const body = { main };
    if (commanders.length) body.commanders = commanders;

    const j = await post(body);
    const r = (j && j.results) || {};

    const complete = (r.included || []).map(v => normalize(v, have)).sort(byUsefulness);
    const quasi = (r.almostIncluded || []).map(v => normalize(v, have))
      .filter(v => v.missing.length > 0).sort(byUsefulness);

    return {
      identity: r.identity || '',
      complete,
      quasi,
      // Combo che richiederebbero carte fuori dall'identita' di colore: in Commander
      // sono illegali nel mazzo, quindi le contiamo soltanto.
      fuoriColore: (r.almostIncludedByAddingColors || []).length,
      totaleCarte: cards.reduce((s, c) => s + (c.qty || 1), 0)
    };
  }

  // ----------------------------------------------------------------- rendering --

  function comboHtml(c, mostraMancanti) {
    const pezzi = c.cards.map(n => {
      const manca = c.missing.includes(n);
      return `<span class="cb-piece ${manca ? 'cb-miss' : 'cb-has'}">${manca ? SM.ic('plus') + ' ' : SM.ic('okFill') + ' '}${esc(n)}</span>`;
    }).join('');

    const add = mostraMancanti && c.missing.length === 1
      ? `<button class="cb-add" data-add="${esc(c.missing[0])}">${SM.ic('plus')} Aggiungi ${esc(c.missing[0])}</button>`
      : '';

    return `<div class="cb-item">
      <div class="cb-pieces">${pezzi}</div>
      <div class="cb-out">${c.produces.map(p => `<span class="cb-tag">${esc(p)}</span>`).join('')}</div>
      ${c.mana ? `<p class="cb-mana muted">Mana necessario: ${esc(c.mana)}</p>` : ''}
      ${!c.legalCommander ? `<p class="cb-illegal">${SM.ic('warning')} Non legale in Commander</p>` : ''}
      <details class="cb-steps">
        <summary>Come funziona</summary>
        ${c.prereq ? `<p class="muted"><b>Prerequisiti:</b> ${esc(c.prereq)}</p>` : ''}
        <p>${esc(c.description).replace(/\n/g, '<br>')}</p>
        <button class="cb-link" data-url="${esc(c.url)}">Apri su Commander Spellbook ${SM.ic('external')}</button>
      </details>
      ${add}
    </div>`;
  }

  function resultHtml(res, limite) {
    if (res.empty) return `<p class="empty">Il mazzo è vuoto: aggiungi qualche carta e riprova.</p>`;

    const lim = limite || 25;
    // Quando la lista e' tagliata lo diciamo, altrimenti il numero fra parentesi
    // non tornerebbe con quante combo si vedono davvero.
    const troncato = (tot, mostrate) => tot > mostrate
      ? `<p class="cb-note muted">Mostrate le ${mostrate} più giocate su ${tot}.</p>` : '';

    let h = `<p class="cb-sum muted">Identità di colore <b>${esc(res.identity || '—')}</b> · ${res.totaleCarte} carte nel mazzo</p>`;

    h += `<span class="field-label">${SM.ic('ok')} Combo complete nel mazzo (${res.complete.length})</span>`;
    h += res.complete.length
      ? res.complete.slice(0, lim).map(c => comboHtml(c, false)).join('') + troncato(res.complete.length, Math.min(lim, res.complete.length))
      : `<p class="muted">Nessuna combo completa. Guarda qui sotto quelle a cui manca poco.</p>`;

    const uno = res.quasi.filter(c => c.missing.length === 1);
    h += `<span class="field-label">${SM.ic('plus')} Ti manca una sola carta (${uno.length})</span>`;
    h += uno.length
      ? uno.slice(0, lim).map(c => comboHtml(c, true)).join('') + troncato(uno.length, Math.min(lim, uno.length))
      : `<p class="muted">Nessuna combo a una carta di distanza.</p>`;

    const due = res.quasi.filter(c => c.missing.length === 2);
    if (due.length) {
      const limDue = Math.min(lim, 15);
      h += `<span class="field-label">Ti mancano due carte (${due.length})</span>`;
      h += due.slice(0, limDue).map(c => comboHtml(c, false)).join('') + troncato(due.length, Math.min(limDue, due.length));
    }

    if (res.fuoriColore) {
      h += `<p class="cb-note muted">Altre ${res.fuoriColore} combo esistono ma richiedono carte
        <b>fuori dalla tua identità di colore</b>: in Commander non sono giocabili in questo mazzo.</p>`;
    }
    h += `<p class="cb-note muted">Dati di <b>Commander Spellbook</b> · aggiornati in tempo reale.</p>`;
    return h;
  }

  // Apre il pannello combo per un mazzo. onAdd(nomeCarta) aggiunge al mazzo.
  async function open(deck, idOf, onAdd) {
    let ov = document.getElementById('combo-modal');
    if (!ov) {
      ov = document.createElement('div');
      ov.id = 'combo-modal';
      ov.className = 'lc-overlay';
      document.body.appendChild(ov);
    }
    ov.innerHTML = `<div class="lc-sheet cb-sheet">
      <div class="lc-sheet-h"><b>${SM.ic('combo')} Combo nel mazzo</b><button class="lc-close" data-close>${SM.ic('close')}</button></div>
      <div id="cb-body"><p class="status">Cerco le combo…</p></div>
    </div>`;
    SM.nav.openOverlay(ov, 'combo');
    ov.onclick = (e) => { if (e.target === ov || e.target.closest('[data-close]')) SM.nav.closeOverlay('combo'); };

    const body = ov.querySelector('#cb-body');

    if (!available()) {
      body.innerHTML = `<div class="empty">${SM.ic('globe')} Il combo finder funziona solo nell'<b>app Android</b>.<br>
        <span class="muted">Commander Spellbook autorizza le chiamate solo dal proprio sito, e il browser
        le blocca: nell'app passiamo dal canale nativo, che non ha questa limitazione.</span></div>`;
      return;
    }

    try {
      const res = await find(deck, idOf);
      if (!ov.classList.contains('show')) return;   // chiuso nel frattempo
      body.innerHTML = resultHtml(res);

      body.querySelectorAll('[data-add]').forEach(b => {
        b.onclick = async () => {
          b.disabled = true; b.textContent = 'Aggiungo…';
          try { await onAdd(b.dataset.add); b.innerHTML = SM.ic('ok') + ' Aggiunta'; }
          catch { b.disabled = false; b.innerHTML = SM.ic('plus') + ' Riprova'; }
        };
      });
      body.querySelectorAll('[data-url]').forEach(b => {
        b.onclick = async () => {
          const url = b.dataset.url;
          const P = window.Capacitor && window.Capacitor.Plugins;
          try { if (P && P.Browser) await P.Browser.open({ url }); else window.open(url, '_blank'); }
          catch { window.open(url, '_blank'); }
        };
      });
    } catch (e) {
      body.innerHTML = `<div class="empty">Non riesco a contattare Commander Spellbook.<br>
        <span class="muted">${esc(e.message)} — controlla la connessione e riprova.</span></div>`;
    }
  }

  SM.combos = { find, open, available, resultHtml };
})();
