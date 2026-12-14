// Categoria di una campagna, dedotta dal nome (id_campagna_refresh).
//
// LA REGOLA E' QUELLA DEL DIPARTIMENTO MARKETING, riportata qui sotto alla
// lettera: si guarda se il nome CONTIENE una certa sottostringa, e vince la
// prima riga dell'elenco che trova corrispondenza.
//
// Il trattino basso finale non e' un dettaglio: e' quello che impedisce a
// "lms_mep_ew_imprenditore_assente" di finire in Imprenditoria, visto che
// contiene "imprenditore_" ma non "imprenditoria_". Prima di questa versione il
// confronto era per token con qualche match per prefisso, e quella campagna
// finiva davvero nella categoria sbagliata.
//
// DUE CONSEGUENZE DA CONOSCERE, misurate sulle 1.870 campagne conformi:
//
// 1. Un nome che FINISCE col codice non ha il trattino basso dopo, quindi non
//    corrisponde e resta in "Altro": 28 campagne e 22.862 eventi, fra cui
//    "chatter_mep" (14.774) e "chatter_rem" (5.519). E' cosi' anche nel foglio
//    di partenza; se un giorno si volesse recuperarle basta accettare il codice
//    anche a fine stringa.
//
// 2. Quando un nome contiene due codici vince quello piu' in alto nell'elenco,
//    non quello che compare prima nel nome. Riguarda 4 campagne e 920 eventi:
//    "icmd_mep_persi" e "icmd_mep_calendario_dell_avvento" vanno in MEP, non in
//    ICMD.
import { risolviAlias } from "@/lib/campagne";

/**
 * Una categoria si riconosce per SOTTOSTRINGA ("contiene") oppure, quando la
 * sottostringa non basta, per FORMA DEL NOME ("regex").
 *
 * La seconda serve a una sola categoria, ICMD PRESENTI, e il motivo e' che li'
 * il numero dell'edizione sta in mezzo al nome: nessun frammento fisso prende
 * "icmd_8_presenti" e "icmd_14_presenti" senza prendere anche
 * "icmd_8_NON_presenti", che sono le persone opposte.
 */
type CategoryDef = { label: string; contiene: string[]; regex?: RegExp; fuoriDalMenu?: boolean };

/** La categoria di chi era in sala. Vive, ma non si sceglie dal menu. */
export const CATEGORIA_PRESENZE = "In Person";



const CATEGORY_DEFS: CategoryDef[] = [
  { label: "DIV COACH", contiene: ["div_coach_"] },
  { label: "Imprenditoria", contiene: ["imprenditoria_"] },
  { label: "MBE MKTG", contiene: ["mbe_mktg_"] },
  { label: "MBE MNGT", contiene: ["mbe_mngt_"] },
  // Le due eccezioni sono campagne MBE che non portano "mbe" nel nome. Si
  // tirano dietro le varianti con i suffissi soliti, quindi coprono 8 campagne
  // e 2.793 eventi: le tre famiglie "le_7_frasi", "vendite_artificiali_webinar"
  // e "sales_skills". Nessuna di queste era gia' classificata altrove.
  { label: "MBE SALES", contiene: ["mbe_sales_", "lms_sales_", "lms_ew_sales_"] },
  { label: "MEP", contiene: ["mep_"] },
  { label: "REM", contiene: ["rem_"] },
  { label: "ADE", contiene: ["ade_"] },
  // IN PERSON: CHI ERA ALL'EVENTO, CHE NON E' UNA CAMPAGNA DI MARKETING.
  //
  // "icmd_14_presenti" e le sue sorelle sono id scritti a mano su chi era
  // all'evento: zero spesa pubblicitaria - verificato sul foglio Ads di
  // ottobre, novembre e dicembre 2026, dove non compare una sola riga - e
  // persone che la pubblicita' non ha portato. Dentro ICMD i loro lead e i
  // loro incassi si sommano a quelli delle campagne vere e fanno leggere
  // all'edizione risultati che non sono suoi.
  //
  // SI COMPORTA COME REM O MEP: una voce nel filtro, e sotto una riga per
  // ciascun evento - "icmd_8_presenti", "icmd_14_presenti",
  // "presenti_evento_donnaleader" - con i suoi numeri. Misurato il 14 dicembre
  // 2026: ICMD 8 con 1.978 persone, 14 con 1.260, 9 con 1.011, 12 con 786, 13
  // con 625, 10 con 86, 11 con 4 (la 11 ha i suoi presenti sulle varianti col
  // cognome dell'advisor) e Donna Leader con 204.
  //
  // CI SONO SOLO I PRESENTI, non tutto quello che gira intorno a un evento:
  // le campagne che hanno portato il pubblico - "icmd_14_workshop_ottobre",
  // "evento_donnaleader_richiesta_informazioni" - restano nelle loro linee,
  // che e' il posto dove si giudica la pubblicita'. Qui si guarda chi era in
  // sala.
  //
  // STA PRIMA DI "ICMD", ed e' l'unica cosa che le tiene separate: vince la
  // prima riga dell'elenco che trova corrispondenza, quindi le altre campagne
  // "icmd_*" restano in ICMD e solo i presenti escono.
  //
  // PERCHE' UNA FORMA E NON UN FRAMMENTO. "_presenti" prenderebbe anche
  // "icmd_8_NON_presenti" - 833 persone, cioe' esattamente chi all'evento non
  // c'era - e l'elenco esplicito delle edizioni andrebbe allungato a mano alla
  // quindicesima. La forma dice quello che serve: "icmd", il numero
  // dell'edizione, "presenti", e poi o finisce o continua con un suffisso.
  //
  // IL SUFFISSO FINALE E' VOLUTO: raccoglie "icmd_11_presenti_asia" e le altre
  // varianti col cognome di chi ha preso in carico la persona, che sono gli
  // stessi presenti e non un'altra campagna.
  //
  // L'ARCHIVIO VERO DELLE PRESENZE NON E' PIU' QUESTO. Dal 14 dicembre 2026 chi
  // era a un evento si legge dalla proprieta' contatto
  // `presenza_eventi_dal_vivo` (6.415 contatti), che non si sovrascrive; il
  // nome della campagna resta il modo in cui la tabella raggruppa le righe,
  // perche' lead, telefonate e incassi arrivano tutti indicizzati per campagna.
  // NON COMPARE NEL MENU CATEGORIA, e non e' una dimenticanza: quelle righe si
  // guardano da Tipologia -> "In Person", dove una riga e' un'edizione
  // intera con la sua spesa e il suo caricato (Angelo, 14 dicembre 2026).
  // Avere la stessa cosa in due filtri diversi vuol dire due strade per lo
  // stesso posto, e una delle due porta a una versione peggiore: in Categoria
  // le righe sarebbero gli id scritti a mano, "icmd_14_presenti", senza spesa
  // e senza il legame con le campagne dell'edizione.
  //
  // LA CATEGORIA PERO' RESTA, perche' e' quella che tiene i presenti FUORI da
  // ICMD: senza, i loro lead e i loro incassi tornerebbero a sommarsi alle
  // campagne vere - a dicembre 1.233 persone e 710.207 EUR.
  { label: CATEGORIA_PRESENZE, contiene: [], regex: /^(icmd_?[0-9]+_presenti(_|$)|presenti_evento_)/, fuoriDalMenu: true },
  // Unico codice che vale anche senza trattino basso: copre "icmd13_...",
  // "icmd7_..." e simili.
  { label: "ICMD", contiene: ["icmd_", "icmd"] }
];

/**
 * Le due voci di raccolta, che vanno in fondo a ogni elenco di categorie.
 *
 * "Altro" e "Nessuna" non sono linee di prodotto ma il posto dove finisce cio'
 * che la regola non riconosce: in mezzo alle altre, in ordine alfabetico,
 * "Altro" comparirebbe per primo e sembrerebbe una categoria come le altre.
 *
 * Sta qui e non nei due punti che ne hanno bisogno - l'elenco del filtro e
 * l'ordine delle righe in tabella - perche' i due ordinamenti devono
 * coincidere: separati sarebbero divergiuti alla prima modifica.
 */
export function categoriaResidua(categoria: string): boolean {
  const c = categoria.trim().toLowerCase();
  return c === "altro" || c === "nessuna";
}

/**
 * Dove sta una categoria nell'elenco: 0 in mezzo, 1 verso il fondo, 2 in
 * fondo. A parita' si ordina per nome.
 *
 * ICMD PENULTIMA, prima delle voci di raccolta (Angelo, 14 dicembre 2026).
 * Non e' una linea di prodotto come REM o MEP ma l'evento dal vivo, e le sue
 * campagne servono a riempire una sala, non a vendere un percorso: in mezzo
 * alle altre si legge come se fosse un programma, in fondo si vede per quello
 * che e'. Chi vuole il bilancio dell'edizione lo trova da Tipologia -> "In
 * Presenza".
 */
export function rangoCategoria(categoria: string): number {
  if (categoriaResidua(categoria)) return 2;
  return categoria.trim().toLowerCase() === "icmd" ? 1 : 0;
}

/**
 * Le categorie e i frammenti che le definiscono, per chi deve farci altro.
 *
 * SERVE ALLE CAMPAGNE PREFERITE PER PERSONA, che salvano i FRAMMENTI e non le
 * etichette: l'app di assegnazione confronta `id_campagna_refresh` con quegli
 * stessi frammenti, trattino basso finale compreso, cosi' la categoria che
 * decide chi riceve un lead e la categoria scritta nella tabella Campagne sono
 * la stessa cosa e non due regole che si somigliano.
 *
 * Si espone l'elenco invece di ricopiarlo di la': una copia divergerebbe alla
 * prima campagna nuova, e nessuno se ne accorgerebbe finche' qualcuno non si
 * lamenta dei lead sbagliati.
 */
export const CATEGORIE: ReadonlyArray<{ etichetta: string; frammenti: readonly string[] }> =
  CATEGORY_DEFS.map((d) => ({ etichetta: d.label, frammenti: d.contiene }));

export function guessCategoria(campagna: string): string {
  const grezzo = campagna.trim();
  if (!grezzo) return "Nessuna";
  // L'ALIAS VALE ANCHE QUI, e serve alla vista Separate: li' il nome resta
  // grezzo di proposito - e' la vista diagnostica - ma la categoria no. Senza
  // questa riga "VL | p05 | Ti sfido 5 giorni | ABO" tornerebbe in "Altro"
  // appena si passa a Separate, pur essendo una campagna ICMD che abbiamo
  // appena finito di ricollegare.
  const nome = risolviAlias(grezzo);
  // LE MAIUSCOLE NON CONTANO: il confronto e' sul nome normalizzato, quindi
  // "icmd13_Docufilm" va in ICMD come andrebbe "icmd13_docufilm". Da ottobre
  // 2026 i nomi fuori convenzione non vengono piu' scartati, ma non per questo
  // vanno tutti in "Altro": chi porta un codice di prodotto appartiene alla sua
  // linea. In "Altro" ci finisce solo chi non ne porta nessuno - "Social",
  // "Contatto Personale" - che e' il comportamento di sempre.

  for (const def of CATEGORY_DEFS) {
    if (def.regex?.test(nome)) return def.label;
    if (def.contiene.some((frammento) => nome.includes(frammento))) return def.label;
  }
  return "Altro";
}

/**
 * Il nome campagna senza il pezzo iniziale che ne indica la categoria.
 *
 * "lms_imprenditoria_workshop_marketing_artificiale" diventa
 * "workshop_marketing_artificiale": la categoria e' gia' scritta nella colonna
 * accanto, ripeterla dentro ogni nome occupa mezza tabella per non dire niente.
 *
 * Taglia dopo lo STESSO frammento che ha deciso la categoria - stesso elenco,
 * stesso ordine di priorita' - percio' i due valori non possono contraddirsi:
 * se la riga dice MEP, il taglio e' avvenuto su "mep_".
 *
 * Restituisce il nome intero quando non c'e' niente da togliere: nomi in
 * "Altro", che nessun frammento riconosce, e il caso limite del nome che
 * finisce col codice e non lascerebbe che una stringa vuota.
 */
export function nomeSenzaCategoria(campagna: string): string {
  const nome = campagna.trim();
  const minuscolo = nome.toLowerCase();

  // LE ETICHETTE DEGLI EVENTI RESTANO INTERE. Nella vista "In Person" le
  // righe si chiamano "ICMD 14", "Donna Leader 1": la famiglia fa da
  // categoria, ma togliendola dal nome resterebbe il numero nudo - "14" - che
  // da solo non dice niente. Si riconoscono dalla forma, sigla piu' numero, e
  // dallo spazio: le campagne vere usano il trattino basso.
  if (/^[a-z]+(\s[a-z]+)*\s[0-9]+$/.test(minuscolo)) return nome;

  for (const def of CATEGORY_DEFS) {
    // Le categorie riconosciute per forma del nome non tagliano niente: in
    // ICMD PRESENTI il pezzo iniziale e' il numero dell'edizione, cioe'
    // l'unica cosa che distingue una riga dall'altra.
    if (def.regex?.test(minuscolo)) return nome;
    for (const frammento of def.contiene) {
      const i = minuscolo.indexOf(frammento);
      if (i < 0) continue;
      // Il trattino basso di apertura se ne va con il prefisso: fa parte del
      // taglio, non del nome.
      const resto = nome.slice(i + frammento.length).replace(/^_+/, "");
      return resto || nome;
    }
  }
  return nome;
}

/**
 * Le categorie che il filtro Categoria non deve offrire.
 *
 * Sta dopo CATEGORY_DEFS e non accanto al tipo: una costante di modulo che
 * legge l'elenco va valutata quando l'elenco esiste gia', altrimenti la pagina
 * muore in partenza con "Cannot access CATEGORY_DEFS before initialization".
 */
export const CATEGORIE_FUORI_DAL_MENU: ReadonlySet<string> = new Set(
  CATEGORY_DEFS.filter((c) => c.fuoriDalMenu).map((c) => c.label)
);
