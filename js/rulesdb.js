// Motore di ricerca OFFLINE: carte, ruling ufficiali, regolamento, glossario.
// Legge i file generati da build-carddb.js (www/data/). Non genera testo: cerca
// ed estrae, quindi non puo' inventare risposte.
//
// Memoria: cards.txt resta UNA stringa sola; teniamo solo un indice di offset
// (Uint32Array) e affettiamo il record richiesto al momento. Cosi' 8 MB di dati
// non diventano 35.000 oggetti JS.
(function () {
  window.SM = window.SM || {};

  const FS_ = '\x1f', RS = '\x1e';   // separatori: campo / riga-dentro-campo
  const SHARDS = 64;

  let blob = null;       // contenuto di cards.txt
  let offs = null;       // offs[i] = inizio della riga i (l'ultimo elemento e' la sentinella)
  let count = 0;
  let nameIdx = null;    // nome normalizzato -> indice di riga
  let rulesText = null;  // Comprehensive Rules
  let ruleIdx = null;    // "702.19" -> offset dentro rulesText
  let sectionIdx = null; // "702"    -> offset dell'intestazione di sezione
  let gloss = null;      // termine normalizzato -> { term, def }
  let meta = null;
  let ready = false, loadingPromise = null;
  const progressCbs = [];   // chi vuole seguire l'avanzamento del caricamento

  const shardCache = new Map();   // blocco ruling gia' caricati
  const baseUrl = () => new URL('.', location.href).href;

  // Deve combaciare con normName() in build-carddb.js.
  function normName(s) {
    return String(s || '').toLowerCase().normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
  }

  // Deve combaciare con shardOf() in build-carddb.js (FNV-1a).
  function shardOf(key) {
    let h = 0x811c9dc5;
    for (let i = 0; i < key.length; i++) {
      h ^= key.charCodeAt(i);
      h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0;
    }
    return h % SHARDS;
  }

  const escapeRe = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  // ------------------------------------------------------------- caricamento --

  async function text(file) {
    const res = await fetch(baseUrl() + file);
    if (!res.ok) throw new Error(`${file}: HTTP ${res.status}`);
    return res.text();
  }

  // Indicizzazione a blocchi: 35.000 carte in un colpo solo congelerebbero la
  // schermata per qualche decimo di secondo (e sul telefono di piu'). Ogni
  // tanto restituiamo il controllo al browser, così la barra di avanzamento si
  // muove davvero e nulla scatta.
  const respira = () => new Promise(r => setTimeout(r, 0));
  const BLOCCO = 4000;

  async function indexCards(onProgress) {
    const starts = [0];
    for (let p = blob.indexOf('\n'); p !== -1; p = blob.indexOf('\n', p + 1)) starts.push(p + 1);
    // L'ultima riga non ha '\n': la sentinella fa tornare i conti in rec().
    offs = new Uint32Array(starts.length + 1);
    offs.set(starts);
    offs[starts.length] = blob.length + 1;
    count = starts.length;

    nameIdx = new Map();
    for (let i = 0; i < count; i++) {
      const end = blob.indexOf(FS_, offs[i]);
      if (end >= 0) {
        const key = normName(blob.slice(offs[i], end));
        if (!nameIdx.has(key)) nameIdx.set(key, i);   // la prima stampa vince
      }
      if ((i & (BLOCCO - 1)) === BLOCCO - 1) {
        if (onProgress) onProgress(0.55 + 0.4 * (i / count));
        await respira();
      }
    }
  }

  function indexRules() {
    ruleIdx = new Map();
    sectionIdx = new Map();
    let m;
    // Regole e sottoregole: "702.19", "509.1a"
    const re = /(?:^|\n)(\d{3}\.\d+[a-z]?)[. ]/g;
    while ((m = re.exec(rulesText)) !== null) {
      if (!ruleIdx.has(m[1])) ruleIdx.set(m[1], m.index + (m[0][0] === '\n' ? 1 : 0));
    }
    // Intestazioni di sezione: "702. Keyword Abilities"
    const rs = /(?:^|\n)(\d{3})\. [A-Z]/g;
    while ((m = rs.exec(rulesText)) !== null) {
      if (!sectionIdx.has(m[1])) sectionIdx.set(m[1], m.index + (m[0][0] === '\n' ? 1 : 0));
    }
  }

  function indexGlossary(raw) {
    gloss = new Map();
    for (const line of raw.split('\n')) {
      if (!line) continue;
      const f = line.split(FS_);
      if (f.length < 3) continue;
      gloss.set(f[0], { term: f[1], def: f[2].split(RS).join('\n') });
    }
  }

  // `onProgress(0..1)` riceve l'avanzamento. Chiamare load() più volte non
  // ricarica niente: si aggancia alla stessa promessa già in corso.
  function load(onProgress) {
    if (ready) return Promise.resolve(true);
    if (loadingPromise) {
      if (onProgress) progressCbs.push(onProgress);
      return loadingPromise;
    }
    if (onProgress) progressCbs.push(onProgress);
    const avanza = p => progressCbs.forEach(f => { try { f(p); } catch { } });

    loadingPromise = (async () => {
      avanza(0.02);
      // Prima i file piccoli: la scheda diventa utilizzabile prima.
      const [r, g, m] = await Promise.all([
        text('data/rules.txt'),
        text('data/glossary.txt'),
        text('data/meta.json')
      ]);
      rulesText = r;
      indexRules();
      indexGlossary(g);
      try { meta = JSON.parse(m); } catch { meta = null; }
      avanza(0.25);

      blob = await text('data/cards.txt');     // il file grosso (8 MB)
      avanza(0.55);
      await indexCards(avanza);
      avanza(1);

      ready = true;
      progressCbs.length = 0;
      return true;
    })();
    loadingPromise.catch(() => { loadingPromise = null; progressCbs.length = 0; });
    return loadingPromise;
  }

  // ------------------------------------------------------------------ carte --

  function rec(i) {
    if (i < 0 || i >= count) return null;
    const f = blob.slice(offs[i], offs[i + 1] - 1).split(FS_);
    return {
      name: f[0] || '',
      cost: f[1] || '',
      type: f[2] || '',
      text: (f[3] || '').split(RS).join('\n'),
      cmc: f[4] === '' ? null : parseFloat(f[4]),
      colorIdentity: f[5] || '',
      rarity: f[6] || '',
      pt: f[7] || '',
      keywords: f[8] ? f[8].split(',').filter(Boolean) : [],
      local: true
    };
  }

  // Carta per nome esatto (normalizzato). null se non e' nel pacchetto locale.
  function card(name) {
    const i = nameIdx.get(normName(name));
    return i === undefined ? null : rec(i);
  }

  // Suggerimenti per nome: prima chi inizia con la query, poi chi la contiene.
  function searchNames(query, limit) {
    limit = limit || 20;
    const q = normName(query);
    if (!q) return [];
    const starts = [], has = [];
    for (const [key, i] of nameIdx) {
      if (key.startsWith(q)) { if (starts.length < limit) starts.push(i); }
      else if (has.length < limit && key.includes(q)) has.push(i);
      if (starts.length >= limit) break;
    }
    return starts.concat(has).slice(0, limit).map(rec);
  }

  // Ricerca nel testo della carta (nome + tipo + testo oracle).
  function searchText(phrase, limit) {
    limit = limit || 40;
    const p = String(phrase || '').trim();
    if (p.length < 3) return [];
    const re = new RegExp(escapeRe(p), 'gi');
    const out = [], seen = new Set();
    let m;
    while ((m = re.exec(blob)) !== null && out.length < limit) {
      const i = lineAt(m.index);
      if (!seen.has(i)) { seen.add(i); out.push(rec(i)); }
      re.lastIndex = offs[i + 1];   // una sola occorrenza per carta
    }
    return out;
  }

  // Da posizione nel blob a indice di riga (ricerca binaria sugli offset).
  function lineAt(pos) {
    let lo = 0, hi = count - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (offs[mid] <= pos) lo = mid; else hi = mid - 1;
    }
    return lo;
  }

  // ----------------------------------------------------------------- ruling --

  async function loadShard(n) {
    if (shardCache.has(n)) return shardCache.get(n);
    const map = new Map();
    try {
      const raw = await text(`data/rulings/${String(n).padStart(2, '0')}.txt`);
      for (const line of raw.split('\n')) {
        if (!line) continue;
        const cut = line.indexOf(FS_);
        if (cut < 0) continue;
        map.set(line.slice(0, cut), line.slice(cut + 1).split(RS));
      }
    } catch { /* blocco mancante: nessun ruling */ }
    shardCache.set(n, map);
    return map;
  }

  // Ruling ufficiali di una carta (array di stringhe). [] se non ne ha.
  async function rulings(name) {
    const key = normName(name);
    const map = await loadShard(shardOf(key));
    return map.get(key) || [];
  }

  // ------------------------------------------------------- regole e glossario --

  // "702.19" e' una sottoregola di "702.19"? e "702.19a"? si'. E "702.190"? no.
  // Serve distinguere, altrimenti cercando 702.1 si tirerebbero dentro 702.10..702.19.
  function isSub(candidate, num) {
    if (candidate === num) return true;
    if (!candidate.startsWith(num)) return false;
    return /^[a-z]$/.test(candidate.slice(num.length));
  }

  // Testo di una regola: "702.19" -> la regola e le sue sottoregole (702.19a...).
  // Con un numero di sezione ("702") ritorna l'intera sezione.
  function rule(number) {
    const num = String(number || '').trim().replace(/\.$/, '');

    // Sezione intera: da "702. Keyword Abilities" fino alla sezione successiva.
    if (/^\d{3}$/.test(num)) {
      if (!sectionIdx.has(num)) return null;
      const start = sectionIdx.get(num);
      let end = rulesText.length;
      const rs = /\n(\d{3})\. [A-Z]/g;
      rs.lastIndex = start + 1;
      const m = rs.exec(rulesText);
      if (m) end = m.index;
      return { number: num, text: rulesText.slice(start, end).trim() };
    }

    if (!ruleIdx.has(num)) return null;
    const start = ruleIdx.get(num);
    // Fine = prima regola successiva che non sia una sottoregola di questa.
    const re = /\n(\d{3}\.\d+[a-z]?)[. ]/g;
    re.lastIndex = start + 1;
    let end = rulesText.length, m;
    while ((m = re.exec(rulesText)) !== null) {
      if (!isSub(m[1], num)) { end = m.index; break; }
    }
    return { number: num, text: rulesText.slice(start, end).trim() };
  }

  // Ricerca libera nel regolamento: ritorna i paragrafi che contengono la frase.
  function searchRules(phrase, limit) {
    limit = limit || 25;
    const p = String(phrase || '').trim();
    if (p.length < 3) return [];
    const re = new RegExp(escapeRe(p), 'gi');
    const out = [];
    let m;
    while ((m = re.exec(rulesText)) !== null && out.length < limit) {
      let s = rulesText.lastIndexOf('\n', m.index) + 1;
      let e = rulesText.indexOf('\n', m.index);
      if (e < 0) e = rulesText.length;
      const para = rulesText.slice(s, e).trim();
      if (para) out.push({ number: (para.match(/^(\d{3}(?:\.\d+[a-z]?)?)/) || [])[1] || '', text: para });
      re.lastIndex = e + 1;
    }
    return out;
  }

  // Voce di glossario: esatta, oppure la prima che inizia con la query.
  function glossary(term) {
    const q = normName(term);
    if (!q) return null;
    if (gloss.has(q)) return gloss.get(q);
    for (const [k, v] of gloss) if (k.startsWith(q)) return v;
    return null;
  }

  function glossarySearch(term, limit) {
    const q = normName(term);
    if (!q) return [];
    const out = [];
    for (const [k, v] of gloss) {
      if (k.includes(q)) out.push(v);
      if (out.length >= (limit || 12)) break;
    }
    return out;
  }

  SM.rulesdb = {
    load, isReady: () => ready, meta: () => meta, count: () => count,
    card, searchNames, searchText,
    rulings,
    rule, searchRules, glossary, glossarySearch,
    normName
  };
})();
