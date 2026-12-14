// IL BILANCIO DI UN EVENTO DAL VIVO: quanto e' costato portarci la gente, e
// quanto si e' caricato una volta che era in sala.
//
// LE DUE CIFRE NON STANNO NELLO STESSO MESE, ed e' il motivo per cui questo
// file esiste invece di una colonna in piu' nella tabella. Misurato su ICMD
// 14: dei 182.400 EUR di campagne, 107.644 sono di ottobre e 41.232 di
// settembre, mentre i 703.303 EUR caricati arrivano da novembre in poi e
// continuano ad arrivare. Qualunque periodo si scelga nel filtro, la tabella
// normale mostrerebbe la spesa senza l'incasso o l'incasso senza la spesa.
// Qui invece ciascuna cifra prende la sua finestra naturale: tutto il ciclo.
//
// COME SI LEGANO SPESA E INCASSO. Non attraverso la campagna del contatto -
// `id_campagna_refresh` viene riscritto a ogni riconversione e a nove giorni
// dall'evento il 15% l'aveva gia' perso - ma attraverso due campi che nessuno
// sovrascrive: sul Boom, `tipo_di_vendita` = "da Evento" ed `edizione`. Sulle
// vendite di ICMD 14 l'edizione e' compilata su 242 Boom su 251.
//
// Il nome della campagna porta il numero dell'edizione ("icmd_14_tour_roma"),
// quindi il legame vale per tutte le edizioni senza un elenco da mantenere.

import { leggiSpesaAds } from "@/lib/spesaAds";
import { risolviAlias } from "@/lib/campagne";
import { sfogliaRicerca } from "@/lib/hubspotRicerca";
import { BOOM_TIPOLOGIE, CHIUSURE_TIPOLOGIE } from "@/lib/hubspotRegole";

const BOOM_OBJECT = "2-130365112";
const URL_BOOM = `https://api.hubapi.com/crm/v3/objects/${BOOM_OBJECT}/search`;

/** Quanti mesi indietro si legge il foglio della spesa. */
const MESI_SPESA = 30;

export type BilancioEvento = {
  /** L'etichetta della presenza: "ICMD 14", "Donna Leader 1". */
  evento: string;
  /** Somma del foglio Ads su tutte le campagne dell'edizione, da sempre. */
  spesa: number;
  /** Somma degli importi dei Boom "da Evento" di quell'edizione, da sempre. */
  caricato: number;
  /** Quante vendite: i Boom di prima battuta (Acconto, Quota unica). */
  chiusure: number;
  /**
   * La spesa di questa edizione e' tagliata: il foglio comincia dopo, o
   * proprio nel mese piu' vecchio in cui questa edizione ha speso.
   *
   * SERVE A NON PUBBLICARE UN RITORNO FINTO. I tab del Report Storico
   * precedenti al 2026 non esistono: ICMD 13 risultava con 26.546 EUR di
   * campagne contro 888.488 caricati, cioe' 33 volte la spesa, e quel numero
   * non dice che l'edizione sia andata trentatre volte meglio di ICMD 14 - dice
   * che le sue campagne sono state pagate in mesi che il foglio non ha.
   */
  spesaParziale: boolean;
};

/**
 * Il numero dell'edizione dentro l'etichetta: "ICMD 14" -> "14".
 *
 * Null per le etichette che non finiscono con un numero, e per "Donna Leader
 * 1", che un numero ce l'ha ma non e' un'edizione ICMD: il suo 1 andrebbe a
 * pescare i Boom con edizione "1", che sono di un'altra storia.
 */
export function edizioneDiEvento(evento: string): string | null {
  const m = evento.trim().match(/^ICMD\s*([0-9]+)$/i);
  return m ? m[1] : null;
}

/**
 * Il nome di questa campagna appartiene a questa edizione?
 *
 * Il confine e' il carattere dopo il numero: senza, "icmd_1" prenderebbe anche
 * "icmd_14_tour_roma" e la prima edizione si porterebbe via la spesa della
 * quattordicesima. Si accettano "icmd_14_...", "icmd14_..." e "icmd_14 | ..."
 * perche' nel foglio compaiono tutte e tre le grafie.
 */
export function eCampagnaDellEdizione(nome: string, edizione: string): boolean {
  return new RegExp(`^icmd[_ ]?${edizione}(?![0-9])`, "i").test(nome.trim());
}

/**
 * La spesa pubblicitaria di ogni edizione, su tutto il ciclo, e se e' tagliata.
 *
 * `parziale` e' vero quando il mese piu' vecchio in cui quell'edizione risulta
 * aver speso e' anche il mese piu' vecchio che il foglio possiede: oltre quel
 * confine non si vede, e quello che non si vede non si puo' dire che non ci
 * sia stato.
 */
export async function spesaPerEvento(
  eventi: string[]
): Promise<Map<string, { spesa: number; parziale: boolean }>> {
  const out = new Map<string, { spesa: number; parziale: boolean }>();
  const edizioni = new Map<string, string>();
  for (const e of eventi) {
    const n = edizioneDiEvento(e);
    if (n) edizioni.set(e, n);
  }
  if (!edizioni.size) return out;

  const oggi = new Date();
  const inizio = new Date(Date.UTC(oggi.getUTCFullYear(), oggi.getUTCMonth() - MESI_SPESA, 1));
  const righe = await leggiSpesaAds(inizio.toISOString().slice(0, 10), oggi.toISOString().slice(0, 10));

  // Il mese piu' vecchio che il foglio possiede davvero: i tab mancanti
  // vengono scartati da leggiSpesaAds, quindi qui restano solo quelli veri.
  let primoMeseFoglio = "9999-99";
  for (const r of righe) {
    const mese = r.data.slice(0, 7);
    if (mese && mese < primoMeseFoglio) primoMeseFoglio = mese;
  }

  const primoMese = new Map<string, string>();
  for (const r of righe) {
    // Gli alias prima del confronto: le inserzioni "VL" e le "richieste_info"
    // portano la spesa di una campagna il cui nome, scritto cosi', non si
    // riconoscerebbe. Vedi ALIAS_SPESA in campagne.ts.
    const nome = risolviAlias(r.campagna);
    for (const [evento, edizione] of edizioni) {
      if (!eCampagnaDellEdizione(nome, edizione)) continue;
      const cur = out.get(evento) ?? { spesa: 0, parziale: false };
      cur.spesa += r.spesa;
      out.set(evento, cur);
      const mese = r.data.slice(0, 7);
      const visto = primoMese.get(evento);
      if (mese && (!visto || mese < visto)) primoMese.set(evento, mese);
      break;
    }
  }

  for (const [evento, cur] of out) {
    cur.parziale = (primoMese.get(evento) ?? "9999-99") <= primoMeseFoglio;
  }
  return out;
}

/**
 * Il caricato di ogni edizione: i Boom nati al banchetto.
 *
 * UNA SOLA RICERCA PER TUTTE LE EDIZIONI. Filtrare per edizione una alla volta
 * vorrebbe dire otto ricerche sfogliate, e il tetto di HubSpot e' al secondo:
 * si chiede "da Evento" e si smista qui.
 *
 * NIENTE FILTRO SULLE DATE, perche' le rate di un'edizione continuano ad
 * arrivare per mesi e il bilancio deve comprenderle: e' la differenza fra
 * "quanto ha reso l'evento" e "quanto e' entrato questo mese".
 */
export async function caricatoPerEdizione(
  token: string
): Promise<Map<string, { caricato: number; chiusure: number }>> {
  const righe = await sfogliaRicerca<{
    importo: string | null;
    edizione: string | null;
    tipologia_di_incasso: string | null;
  }>(
    token,
    URL_BOOM,
    {
      filterGroups: [
        { filters: [{ propertyName: "tipo_di_vendita", operator: "EQ", value: "da Evento" }] }
      ],
      properties: ["importo", "edizione", "tipologia_di_incasso"]
    },
    "eventi-bilancio"
  );

  const out = new Map<string, { caricato: number; chiusure: number }>();
  for (const r of righe) {
    const edizione = (r.properties?.edizione ?? "").trim();
    if (!edizione) continue;
    const tipologia = (r.properties?.tipologia_di_incasso ?? "").trim();
    const cur = out.get(edizione) ?? { caricato: 0, chiusure: 0 };
    // Le stesse due regole della tabella Campagne e della pagina Advisor, cosi'
    // i numeri si riconciliano per costruzione: vedi hubspotRegole.ts.
    if (BOOM_TIPOLOGIE.has(tipologia)) cur.caricato += Number(r.properties?.importo) || 0;
    if (CHIUSURE_TIPOLOGIE.has(tipologia)) cur.chiusure += 1;
    out.set(edizione, cur);
  }
  return out;
}

/** Spesa e caricato di ogni evento, nella stessa riga. */
export async function bilancioEventi(token: string, eventi: string[]): Promise<BilancioEvento[]> {
  const [spesa, caricato] = await Promise.all([spesaPerEvento(eventi), caricatoPerEdizione(token)]);
  return eventi.map((evento) => {
    const edizione = edizioneDiEvento(evento);
    const c = edizione ? caricato.get(edizione) : undefined;
    const s = spesa.get(evento);
    return {
      evento,
      spesa: s?.spesa ?? 0,
      caricato: c?.caricato ?? 0,
      chiusure: c?.chiusure ?? 0,
      spesaParziale: s?.parziale ?? false
    };
  });
}
