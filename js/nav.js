// Sistema di navigazione "a pagine".
//
// Ogni schermata che si apre SOPRA un'altra (un'altra scheda, un mazzo, un
// pannello, un overlay) si registra qui. Il tasto indietro — quello fisico di
// Android e quello del browser nella PWA — chiude l'ultima aperta invece di
// buttare fuori dall'app. Solo quando non c'è più niente da chiudere l'app esce.
//
// Come funziona: ogni push aggiunge una voce allo stack E una voce alla history
// del browser. Il tasto indietro fa scattare `popstate`, che chiude la voce in
// cima. Anche le chiusure fatte a mano (la ✕, "‹ Mazzi") passano da qui, così
// stack e history restano sempre allineati.
//
// Lato Android il tasto è intercettato in MainActivity.java, che chiama
// SM.nav.back(): se ritorna false l'activity si chiude normalmente.
(function () {
  window.SM = window.SM || {};

  const stack = [];
  // Chiusure fatte dall'app che hanno chiesto un history.back() il cui
  // `popstate` (asincrono) non è ancora arrivato. Quel popstate va solo
  // "consumato": la voce è già stata chiusa. Senza questo, "chiudi il foglio
  // azioni e apri la carta" faceva chiudere la CARTA appena aperta.
  let pendingBacks = 0;
  const deferred = [];   // voci aperte mentre un back era in volo: pushState dopo

  // `hist` dice se la voce è anche nella cronologia del browser. Su file://
  // (e in qualche WebView irrigidita) pushState lancia un'eccezione: in quel
  // caso lo stack funziona lo stesso, ma le chiusure NON possono passare da
  // history.back() — non scatterebbe alcun popstate e il tasto indietro
  // sembrerebbe morto.
  function doPush(e) {
    try { history.pushState({ sm: stack.length }, ''); e.hist = true; }
    catch { e.hist = false; }
  }
  function push(name, close) {
    const e = { name: name || 'schermata', close, hist: false };
    stack.push(e);
    // Un pushState mentre un back è in volo verrebbe annullato da quel back:
    // lo rimandiamo a quando il popstate è arrivato.
    if (pendingBacks > 0) deferred.push(e); else doPush(e);
  }
  function runClose(e) {
    if (e.done) return;
    e.done = true;
    if (typeof e.close === 'function') {
      try { e.close(); } catch (err) { /* una schermata rotta non deve bloccare il tasto indietro */ }
    }
  }

  // Esegue la chiusura della voce in cima (chiamata da popstate).
  function closeTop() {
    const e = stack.pop();
    if (!e) return;
    if (e.done) return;   // già chiusa a mano: la voce era solo un segnaposto
    if (typeof e.close === 'function') {
      try { e.close(); } catch (err) { /* una schermata rotta non deve bloccare il tasto indietro */ }
    }
  }

  // Chiusura richiesta dall'app. Passa dalla history così il tasto indietro
  // non si ritrova con una voce in più da consumare a vuoto.
  function pop(name) {
    if (!stack.length) return false;
    const top = stack[stack.length - 1];
    if (name && top.name !== name) {
      // La schermata da chiudere non è in cima. Succede davvero: con un mazzo
      // aperto passi a Collezione e torni a Mazzi — quei due cambi di
      // sotto-scheda hanno impilato altre due voci SOPRA quella del mazzo.
      //
      // La chiudiamo subito e la marchiamo come già chiusa, ma la lasciamo
      // nello stack: toglierla sfaserebbe il conteggio rispetto alla
      // cronologia del browser. Quando il tasto indietro arriverà su quella
      // voce, la troverà "done" e non rifarà nulla.
      const i = stack.map(e => e.name).lastIndexOf(name);
      if (i < 0) return false;
      const e = stack[i];
      if (!e.done) {
        e.done = true;
        if (typeof e.close === 'function') {
          try { e.close(); } catch (err) { /* vedi closeTop */ }
        }
      }
      return true;
    }
    chiudiInCima();
    return true;
  }

  // Chiamata dal tasto indietro. true = gestito noi, false = può uscire l'app.
  function back() {
    if (!stack.length) return false;
    chiudiInCima();
    return true;
  }

  // Se la voce in cima è anche nella cronologia, passiamo da history.back()
  // (così il tasto indietro del browser resta allineato). Altrimenti chiudiamo
  // direttamente: è il caso di file://, dove pushState non è permesso.
  // La chiusura avviene SUBITO (non al popstate): così ciò che si apre subito
  // dopo non viene chiuso per sbaglio dal popstate in arrivo.
  function chiudiInCima() {
    const top = stack[stack.length - 1];
    if (!top) return;
    if (top.hist) {
      stack.pop();
      pendingBacks++;
      runClose(top);
      history.back();     // il popstate che ne segue viene solo consumato
    } else closeTop();
  }

  // ---- overlay: due righe invece di dieci in ogni file ----
  function openOverlay(ov, name) {
    if (!ov) return;
    if (ov.classList.contains('show')) return;   // già aperto: niente voce doppia
    ov.classList.add('show');
    push(name, () => {
      // Uscita animata: l'elemento sparisce solo a animazione finita.
      if (window.SM && SM.anim) SM.anim.esci(ov, () => ov.classList.remove('show'));
      else ov.classList.remove('show');
    });
  }
  function closeOverlay(name) { return pop(name); }

  window.addEventListener('popstate', () => {
    if (pendingBacks > 0) {
      pendingBacks--;
      if (!pendingBacks) deferred.splice(0).forEach(e => { if (stack.includes(e) && !e.done) doPush(e); });
      return;
    }
    if (stack.length) closeTop();
  });

  SM.nav = {
    push, pop, back, openOverlay, closeOverlay,
    canGoBack: () => stack.length > 0,
    depth: () => stack.length,
    topName: () => (stack.length ? stack[stack.length - 1].name : null),
    reset: () => { stack.length = 0; }
  };
})();
