// Persistenza locale della lista carte (localStorage) + statistiche.
window.SM = window.SM || {};

const KEY = 'scanmtg.cards.v2';

function load() {
  try {
    return JSON.parse(localStorage.getItem(KEY)) || [];
  } catch {
    return [];
  }
}

function save(cards) {
  localStorage.setItem(KEY, JSON.stringify(cards));
}

// Identità: stessa carta = stesso nome (EN) + set + numero.
function idOf(c) {
  return `${c.name}|${c.set}|${c.collector}`.toLowerCase();
}

function addCard(cards, card, qty) {
  const id = idOf(card);
  const existing = cards.find(c => idOf(c) === id);
  if (existing) {
    existing.qty += qty;
  } else {
    cards.push({ ...card, qty });
  }
  save(cards);
  return cards;
}

function setQty(cards, id, qty) {
  const c = cards.find(x => idOf(x) === id);
  if (c) c.qty = Math.max(1, qty);
  save(cards);
  return cards;
}

function removeCard(cards, id) {
  const out = cards.filter(c => idOf(c) !== id);
  save(out);
  return out;
}

function totalCount(cards) {
  return cards.reduce((n, c) => n + c.qty, 0);
}

// ---- Statistiche ----
const COLOR_NAMES = { W: 'Bianco', U: 'Blu', B: 'Nero', R: 'Rosso', G: 'Verde' };
const RARITY_NAMES = { common: 'Comuni', uncommon: 'Non comuni', rare: 'Rare', mythic: 'Mitiche' };

function colorBucket(c) {
  const cols = c.colors || [];
  if (cols.length === 0) return 'Incolore';
  if (cols.length > 1) return 'Multicolore';
  return COLOR_NAMES[cols[0]] || cols[0];
}

// Prezzo di UNA copia: il foil se la carta è foil (o se esiste solo foil),
// altrimenti il normale. null = prezzo sconosciuto.
function cardPrice(c) {
  const n = typeof c.priceEur === 'number' ? c.priceEur : null;
  const f = typeof c.priceEurFoil === 'number' ? c.priceEurFoil : null;
  if (c.foil) return f != null ? f : n;
  return n != null ? n : f;
}

// Una carta "nuda" (importata da CSV senza passare da Scryfall) non ha rarità:
// i suoi colori/rarità/set non sono noti e non vanno contati come "Incolore".
const known = c => !!c.rarity;

function stats(cards) {
  const total = totalCount(cards);
  let value = 0, priced = 0, unpriced = 0, unknown = 0;
  const byColor = {}, byRarity = {}, bySet = {};

  for (const c of cards) {
    const q = c.qty || 0;
    const p = cardPrice(c);
    if (p != null) { value += p * q; priced += q; }
    else unpriced += q;
    if (!known(c)) { unknown += q; continue; }
    const col = colorBucket(c);
    byColor[col] = (byColor[col] || 0) + q;
    const rar = RARITY_NAMES[c.rarity] || (c.rarity ? c.rarity : 'Altre');
    byRarity[rar] = (byRarity[rar] || 0) + q;
    const set = c.setName || c.set || '—';
    bySet[set] = (bySet[set] || 0) + q;
  }

  const toSorted = obj => Object.entries(obj).sort((a, b) => b[1] - a[1]);
  return {
    total, distinct: cards.length,
    value, priced, unpriced, unknown,
    byColor: toSorted(byColor),
    byRarity: toSorted(byRarity),
    bySet: toSorted(bySet)
  };
}

// ---- Collezione e Mazzi (array generici, salvataggio esplicito dal chiamante) ----
const COLL_KEY = 'scanmtg.collection.v1', DECKS_KEY = 'scanmtg.decks.v1';
function loadArr(key) { try { return JSON.parse(localStorage.getItem(key)) || []; } catch { return []; } }
// false = memoria del telefono piena (localStorage ha un tetto di qualche MB).
function saveArr(key, a) {
  try { localStorage.setItem(key, JSON.stringify(a)); return true; }
  catch (e) { return false; }
}

// Unisce/incrementa una carta in un array qualsiasi (NON salva: pensa il chiamante).
function mergeCard(arr, card, qty) {
  const id = idOf(card);
  const ex = arr.find(c => idOf(c) === id);
  if (ex) ex.qty += qty; else arr.push({ ...card, qty });
  return arr;
}

// Come mergeCard ma per tante carte insieme, con un indice: importare 2000
// carte in una collezione di 2000 con find() sarebbero 4 milioni di confronti.
// items = [{ card, qty }]. Ritorna l'oggetto finale di ogni item (stesso ordine).
function mergeMany(arr, items) {
  const idx = new Map(arr.map(c => [idOf(c), c]));
  return items.map(({ card, qty }) => {
    const id = idOf(card);
    let ex = idx.get(id);
    if (ex) ex.qty += qty;
    else { ex = { ...card, qty }; arr.push(ex); idx.set(id, ex); }
    return ex;
  });
}

const loadCollection = () => loadArr(COLL_KEY);
const saveCollection = a => saveArr(COLL_KEY, a);
const loadDecks = () => loadArr(DECKS_KEY);
const saveDecks = a => saveArr(DECKS_KEY, a);

SM.store = {
  load, save, idOf, addCard, setQty, removeCard, totalCount, stats, cardPrice,
  mergeCard, mergeMany, loadCollection, saveCollection, loadDecks, saveDecks
};
