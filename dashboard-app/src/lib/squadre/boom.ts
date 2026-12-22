/**
 * I Boom di una finestra, letti DAL VIVO e non fotografati.
 *
 * PERCHE' QUESTI NO. Tutto il resto delle pagine delle squadre e' una
 * fotografia scattata di notte, e va benissimo: una consulenza svolta
 * mercoledi' resta svolta per sempre. Un incasso no. Un Boom si cancella, si
 * corregge, si rimborsa, e il giorno a cui appartiene e' quello del pagamento,
 * non quello della correzione: una fotografia di due giorni prima continuerebbe
 * a mostrare una vendita che non c'e' piu'. Sui soldi non e' accettabile,
 * quindi chiusure, venduto e storni si rileggono ogni volta che qualcuno apre
 * la pagina.
 *
 * COSTA POCO. Sono circa 8 incassi al giorno: su tutto lo storico sono tre
 * pagine di ricerca HubSpot, qualche secondo. E NON SVEGLIA IL DATABASE -
 * nemmeno per il setter mancante, vedi sotto - che e' la ragione per cui le
 * pagine aperte durante il giorno non costano niente su Neon.
 *
 * DUE LATI, COME LE DUE TABELLE. L'incasso va all'advisor che ha venduto
 * (`hubspot_owner_id`, la colonna della tabella Advisor) e al setter che ha
 * procurato l'appuntamento (`setter`, la colonna della tabella Setter). Sono
 * due persone diverse nel 39% dei casi. Chi disegna sceglie il lato secondo il
 * ruolo della riga, e per il totale di squadra ne somma uno solo, cosi' la
 * stessa vendita non si conta due volte.
 */
import { CHIUSURE_TIPOLOGIE, BOOM_TIPOLOGIE } from "@/lib/hubspotRegole";
import { campagnaEffettiva } from "@/lib/campagnaEffettiva";
import { guessCategoria } from "@/lib/campaignCategory";
import { categoriaProdotto, CATEGORIE_PRODOTTO } from "@/lib/squadre/prodotti";
import { estremiRoma, sfoglia } from "@/lib/report/giornaliero";

const HUBSPOT = "https://api.hubapi.com";
export const BOOM = "2-130365112";
/** Il valore interno, non l'etichetta "Richiesta rimborso" che si vede a schermo. */
const RIMBORSO = "recessed";

export type Soldi = {
  chiusure: number;
  /** L'incassato del periodo - chiusure, rate e upgrade - che al netto degli
   *  storni e' il "venduto netto" delle pagine. Vedi il commento nel calcolo. */
  venduto: number;
  /** Chiusure piu' rate piu' upgrade: e' la colonna Boom della Dashboard. */
  boom: number;
  storni: number;
  vendutoStornato: number;
  rate: number;
};

/**
 * I SOLDI DI UNA PERSONA IN UN GIORNO, TRE VOLTE.
 *
 * `advisor` e `setter` sono tutto quello che quella persona ha chiuso o
 * procurato, ed e' il numero di sempre: il filtro "Categoria" delle pagine
 * squadre, nel modo *persona*, legge questi e nient'altro.
 *
 * `perProdotto` e `perCampagna` sono gli stessi soldi divisi per categoria -
 * REM, DIV COACH, MBE MKTG, MBE MNGT, MBE SALES - una volta secondo il
 * prodotto venduto e una secondo la campagna da cui l'incasso viene. Chi
 * disegna somma la categoria della propria squadra, che `squadre.json`
 * dichiara una volta sola in `categorie`.
 *
 * SI DIVIDE QUI E NON SI MANDANO I RECORD. Un elenco di incassi sarebbe piu'
 * flessibile, ma su una finestra lunga diventano migliaia di righe con
 * dentro prodotto e campagna di ogni vendita: dati che al browser non
 * servono e che su quelle pagine viaggiano con i nomi delle persone accanto.
 *
 * LE CATEGORIE ASSENTI NON COMPAIONO, e nemmeno i lati: un giorno senza
 * vendite REM non porta una chiave "REM" a zero, e un incasso di cui non si
 * sa il setter non porta un `setter` di zeri. Chi legge somma quello che
 * trova. Misurato su 48 giorni di storico: 129 KB tenendo i lati vuoti.
 */
/**
 * UNA SCATOLA DI SOLDI: i due lati e le due divisioni per categoria.
 *
 * Esiste perche' ce ne sono DUE identiche - le vendite al telefono e quelle
 * fatte all'evento - e una sola forma vuol dire una sola funzione che somma:
 * il giorno che si aggiunge una colonna, si aggiunge da una parte sola.
 */
export type ScatolaSoldi = {
  advisor: Soldi;
  setter: Soldi;
  perProdotto?: Record<string, { advisor?: Soldi; setter?: Soldi }>;
  perCampagna?: Record<string, { advisor?: Soldi; setter?: Soldi }>;
};

export type SoldiDiPersona = ScatolaSoldi & {
  /**
   * LE VENDITE FATTE ALL'EVENTO, TENUTE FUORI DA TUTTO IL RESTO.
   *
   * Sono i Boom con `tipo_di_vendita` = "da Evento": il backend venduto in
   * sala nei giorni della convention. Non stanno nei totali qui sopra - ne'
   * in `advisor`/`setter`, ne' nelle due divisioni per categoria - e vivono
   * in questa scatola, che ha la stessa forma.
   *
   * PERCHE' FUORI E NON DENTRO CON UN SEGNALE. Le pagine squadre misurano il
   * lavoro al telefono: a dicembre 2026 le cinque squadre segnavano 556.629
   * EUR, di cui 481.243 incassati nei due giorni dell'evento - l'86% - e
   * cento chiusure di cui ottantadue in sala. Letti insieme, quei numeri non
   * dicono piu' niente ne' del telefono ne' dell'evento, e il confronto con
   * l'obiettivo del mese diventa una lotteria che dipende dal calendario
   * della convention. Deciso da Angelo il 14 dicembre 2026.
   *
   * TENERLE FUORI E' ANCHE LA SCELTA PRUDENTE: chi legge questa risposta e
   * si dimentica di questa scatola ottiene il telefonico, cioe' un numero
   * piu' piccolo del vero, non una somma gonfiata che nessuno nota.
   *
   * CHI LE VUOLE VEDERE LE CHIEDE: sulle pagine squadre e' la voce "Vendite
   * da evento" della finestra Performance, che mostra questa scatola al
   * posto dell'altra. Vale per tutte le squadre, ICMD compresa - anche li'
   * il mestiere sono i biglietti, e il backend in sala si guarda a parte.
   *
   * L'ETICHETTA REGGE. Su 6.988 Boom di tutto lo storico i valori sono i
   * quattro del menu, senza una variante di scrittura; a dicembre 2026, 242
   * dei 248 "da Evento" stanno nella pipeline "Backend da Evento" e nessun
   * "Telefonica" ci finisce; e il flusso che riscrive questo campo (il 2027808984,
   * vedi sotto) tocca solo i "Contatto Personale".
   */
  evento?: ScatolaSoldi;
  /**
   * GLI STESSI SOLDI, SOLO QUELLI DEI CONTATTI PERSONALI.
   *
   * Sono i Boom con `tipo_di_vendita` = "Contatto Personale", cioe' le
   * vendite su contatti che la persona ha portato lei: il piano Setter
   * (sez. E) le paga il 20% dell'incassato, a ogni livello, e la pagina
   * squadre lo somma al Guadagno. Chiesto da Angelo il 24 novembre 2026.
   *
   * SENZA I BIGLIETTI ICMD, che hanno il loro regime - 70% del netto fuori
   * D.B., 30% dentro - e non sono high ticket. Si escludono qui e non da
   * chi disegna, perche' da fuori l'intersezione "personale e non ICMD" non
   * si potrebbe ricostruire da due somme separate.
   */
  personale?: { advisor?: Soldi; setter?: Soldi };
};

export type BoomFinestra = {
  letto: string;
  finestra: { da: string; a: string };
  nomi: Record<string, string>;
  giorni: Record<string, Record<string, SoldiDiPersona>>;
  /**
   * GLI STORNI, PER MESE DEL RIMBORSO E NON PER GIORNO DELLA VENDITA.
   *
   * Deciso da Angelo il 18 dicembre 2026, ed e' il motivo per cui questo
   * blocco esiste accanto a `giorni` invece di stare dentro.
   *
   * La data che conta e' quella in cui i soldi sono usciti, non quella in cui
   * erano entrati: un mese gia' chiuso - su cui le provvigioni sono state
   * liquidate - non si riscrive perche' a dicembre qualcuno ha disdetto una
   * vendita di giugno. In cambio, il mese in cui il rimborso parte se lo
   * prende tutto.
   *
   * LA CHIAVE E' IL MESE, "2026-12", non un giorno. Lo storno non e' un fatto
   * di una giornata: Mary paga quando paga, e quella data dice solo quando il
   * bonifico e' uscito. Qualunque finestra dentro un mese deve vedere lo
   * storno di quel mese intero, altrimenti guardando "questa settimana" il
   * caricato tornerebbe su e giu' a seconda di dove cade un bonifico.
   *
   * Conseguenza da tenere a mente: le parti non fanno il tutto. Quattro viste
   * settimanali di dicembre mostrano quattro volte lo storno di dicembre. E'
   * inevitabile se lo storno appartiene al mese, ed e' il prezzo di non far
   * ballare il numero.
   *
   * Dentro ogni cella si riempiono solo `storni` (quante vendite sono tornate
   * indietro) e `vendutoStornato` (quanti euro): gli altri campi restano a
   * zero, perche' un rimborso non e' una vendita e non va sommato a niente.
   */
  storni: Record<string, Record<string, SoldiDiPersona>>;
};

/** Il mese "2026-12" di un giorno "2026-12-18". */
const meseDi = (giorno: string): string => giorno.slice(0, 7);

/** Il mese dopo: "2026-12" -> "2027-01". */
function meseDopo(mese: string): string {
  const [y, m] = mese.split("-").map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
}

const vuoti = (): Soldi => ({
  chiusure: 0,
  venduto: 0,
  boom: 0,
  storni: 0,
  vendutoStornato: 0,
  rate: 0
});

/** Il giorno di Roma di un istante, comunque sia scritto. */
function giornoRoma(grezzo: string | undefined): string {
  const v = (grezzo ?? "").trim();
  if (!v) return "";
  const ms = /^\d+$/.test(v) ? Number(v) : new Date(v).getTime();
  if (!Number.isFinite(ms)) return "";
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Rome" }).format(new Date(ms));
}

/**
 * Il setter degli incassi che non lo portano scritto, risalendo alla
 * trattativa da cui nascono.
 *
 * E' lo stesso ripiego di completaSetter() in /api/hubspot-data: `setter` e'
 * compilato sull'87% degli incassi, `id_trattativa` sul 98%. Senza questo
 * passaggio un incasso su otto non arriverebbe a nessun setter.
 *
 * SI CHIEDE A HUBSPOT E NON AL DATABASE, al contrario della Dashboard: questa
 * funzione gira a ogni apertura di pagina, e Neon si paga a ore di accensione.
 * La differenza e' che HubSpot da' il setter di ADESSO mentre il database
 * darebbe quello congelato al giorno dell'appuntamento; sugli incassi di un
 * mese e' la stessa cosa, salvo che qualcuno riscriva il setter a cose fatte.
 */
async function setterDalleTrattative(token: string, ids: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const unici = [...new Set(ids.filter(Boolean))];
  for (let i = 0; i < unici.length; i += 100) {
    const r = await fetch(`${HUBSPOT}/crm/v3/objects/deals/batch/read`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        properties: ["setter"],
        inputs: unici.slice(i, i + 100).map((id) => ({ id }))
      })
    });
    // UNA TRATTATIVA CANCELLATA fa fallire tutto il blocco con 207/404: si
    // lascia perdere quel blocco invece di fermare tutto.
    if (!r.ok) continue;
    const d = (await r.json()) as {
      results?: Array<{ id: string; properties: Record<string, string> }>;
    };
    for (const t of d.results ?? []) {
      const s = (t.properties.setter ?? "").trim();
      if (s) out.set(t.id, s);
    }
  }
  return out;
}

export async function calcolaBoom(
  token: string,
  da: string,
  a: string,
  nomi: Map<string, string>,
  racconta: (riga: string) => void = () => {}
): Promise<BoomFinestra> {
  const estremi = { da: estremiRoma(da).da, a: estremiRoma(a).a };

  const incassi = await sfoglia(
    token,
    BOOM,
    [
      { propertyName: "data_di_pagamento", operator: "GTE", value: String(estremi.da) },
      { propertyName: "data_di_pagamento", operator: "LT", value: String(estremi.a) }
    ],
    [
      "data_di_pagamento",
      "importo",
      "tipologia_di_incasso",
      "boom_stage",
      "hubspot_owner_id",
      "setter",
      "id_trattativa",
      // IL PRODOTTO E LA CAMPAGNA, per il filtro "Categoria". Sono proprieta'
      // dello stesso oggetto: non costano una chiamata in piu'. La campagna
      // sono tre campi e non uno, perche' per gli incassi nati prima del 27
      // agosto 2026 quello buono e' `track_last` - vedi campagnaEffettiva().
      "prodotto",
      "id_campagna_track",
      "id_campagna_track_last",
      "hs_createdate",
      // CHI HA PORTATO IL CONTATTO, per il 20% del piano Setter: e' una
      // proprieta' dello stesso oggetto e non costa una chiamata in piu'.
      "tipo_di_vendita"
    ],
    400
  );

  /**
   * I BOOM RIMBORSATI NEI MESI CHE LA FINESTRA TOCCA.
   *
   * Sono un'altra gente da quelli qui sopra: la vendita puo' essere di giugno
   * e il rimborso di dicembre, quindi questi record la prima ricerca non li
   * vede. Si chiedono per `data_rimborso`, dal primo giorno del primo mese
   * toccato all'ultimo dell'ultimo - non dal primo giorno della finestra -
   * perche' lo storno appartiene al mese intero (vedi `storni` nel tipo).
   *
   * LE STESSE PROPRIETA' DELLA PRIMA LETTURA, piu' le due del rimborso: lo
   * storno deve sapere dire proprietario, prodotto, campagna e tipo di
   * vendita come lo sa dire l'incasso, altrimenti finisce nella riga
   * sbagliata o scavalca il filtro delle vendite da evento.
   */
  const mesi = { da: meseDi(da), a: meseDi(a) };
  const estremiMesi = {
    da: estremiRoma(`${mesi.da}-01`).da,
    a: estremiRoma(`${meseDopo(mesi.a)}-01`).da
  };
  const rimborsi = await sfoglia(
    token,
    BOOM,
    [
      /**
       * SOLO I MESI DELLA FINESTRA.
       *
       * Un rimborso pesa nel mese in cui arriva e in nessun altro, quindi i
       * rimborsi piu' vecchi non servono a niente: non c'e' piu' nessun mese
       * passato da ricalcolare. Vedi `storni`.
       */
      { propertyName: "data_rimborso", operator: "GTE", value: String(estremiMesi.da) },
      { propertyName: "data_rimborso", operator: "LT", value: String(estremiMesi.a) }
    ],
    [
      "data_rimborso",
      // IL MESE DELLA VENDITA, che e' meta' della chiave: vedi `storni`.
      "data_di_pagamento",
      "importo_rimborsato",
      "importo",
      "tipologia_di_incasso",
      "boom_stage",
      "hubspot_owner_id",
      "setter",
      "id_trattativa",
      "prodotto",
      "id_campagna_track",
      "id_campagna_track_last",
      "hs_createdate",
      "tipo_di_vendita"
    ],
    400
  );

  /**
   * LE VENDITE ANNULLATE: rimborsate entro 14 giorni, nello stesso mese.
   *
   * L'Allegato A Setter v2.2 (sez. 2.1) dice che una vendita rimborsata
   * entro 14 giorni dalla data di pagamento "non e' considerata valida ai
   * fini dei conteggi". Non e' uno storno: e' una vendita che non c'e' mai
   * stata. Non conta come chiusura - quindi il gettone da 100 euro non si
   * paga - e non entra nell'incassato di nessuno. Sparisce, con il suo
   * rimborso: non si toglie da una colonna per rimetterla nell'altra.
   *
   * SOLO SE IL RIMBORSO CADE NELLO STESSO MESE. La sez. 2.3 vieta di
   * riaprire un mese gia' chiuso, e vince: una vendita del 28 rimborsata il
   * 5 del mese dopo resta contata dov'era - la sua chiusura, il suo gettone
   * - e il suo importo si toglie dall'incassato del mese in cui il rimborso
   * arriva, come ogni altro storno.
   */
  const GIORNI_ANNULLAMENTO = 14;
  const giorniTra = (da: string, a: string) =>
    (Date.parse(`${a}T00:00:00Z`) - Date.parse(`${da}T00:00:00Z`)) / 86_400_000;
  const annullati = new Set(
    rimborsi
      .filter((b) => {
        if ((b.properties.boom_stage ?? "").trim() !== RIMBORSO) return false;
        if (!b.properties.data_di_pagamento || !b.properties.data_rimborso) return false;
        const pagato = giornoRoma(b.properties.data_di_pagamento);
        const reso = giornoRoma(b.properties.data_rimborso);
        if (meseDi(pagato) !== meseDi(reso)) return false;
        const quanti = giorniTra(pagato, reso);
        return quanti >= 0 && quanti <= GIORNI_ANNULLAMENTO;
      })
      .map((b) => b.id)
  );
  const incassiVeri = incassi.filter((b) => !annullati.has(b.id));
  const rimborsiVeri = rimborsi.filter((b) => !annullati.has(b.id));

  // IL RIPIEGO VALE PER TUTTI E DUE I GRUPPI, in una chiamata sola: un Boom
  // rimborsato senza setter scritto ha lo stesso buco di un incasso, e
  // chiederlo due volte sarebbe due giri di HubSpot per la stessa risposta.
  const senzaSetter = [...incassiVeri, ...rimborsiVeri]
    .filter((b) => !(b.properties.setter ?? "").trim())
    .map((b) => (b.properties.id_trattativa ?? "").trim())
    .filter(Boolean);
  const dedotti = senzaSetter.length ? await setterDalleTrattative(token, senzaSetter) : new Map();
  racconta(
    `incassi: ${incassiVeri.length}, rimborsi: ${rimborsiVeri.length}, annullati entro ${GIORNI_ANNULLAMENTO} giorni: ${annullati.size}, senza setter ${senzaSetter.length}, dedotti ${dedotti.size}`
  );

  /** Il vocabolario del filtro: le categorie che una squadra ha davvero. */
  const sueCategorie = new Set(CATEGORIE_PRODOTTO.map((c) => c.etichetta));

  const giorni: Record<string, Record<string, SoldiDiPersona>> = {};
  /**
   * GLI STORNI, CON IL MESE DEL RIMBORSO PER CHIAVE.
   *
   * Stessa forma di `giorni` - le stesse scatole, le stesse categorie, lo
   * stesso ripiano dei contatti personali - ma la chiave e' il mese, non il
   * giorno, perche' uno storno appartiene al mese intero.
   *
   * IL MESE E' QUELLO IN CUI I SOLDI SONO USCITI, mai quello della vendita.
   * Allegato A Setter v2.2 (sez. 2.3): "i bonus gia' maturati e riconosciuti
   * nei mesi precedenti NON vengono mai stornati retroattivamente";
   * l'importo della vendita tornata indietro si sottrae dall'incassato del
   * mese corrente, e lo scaglione che si ricalcola e' solo quello del mese
   * corrente. Il Piano Provvigionale Advisor dice lo stesso per gli advisor:
   * i cedolini chiusi non si riaprono.
   *
   * Quindi il mese della vendita qui non serve a nessuno: serve solo prima,
   * per decidere se la vendita e' da annullare del tutto (vedi
   * `annullati`), e li' finisce il suo compito.
   */
  const storni: Record<string, Record<string, SoldiDiPersona>> = {};

  /**
   * LA SCATOLA IN CUI VA QUESTO INCASSO: il telefono o l'evento.
   *
   * LA CELLA DELLA PERSONA SI CREA IN OGNI CASO, anche quando l'incasso va
   * nella scatola dell'evento: la scatola ci vive dentro, e una persona che
   * in quel giorno ha venduto soltanto in sala deve comunque avere la sua
   * riga - con i due lati a zero, che e' la risposta giusta per il telefono.
   */
  const scatola = (
    dest: Record<string, Record<string, SoldiDiPersona>>,
    chiave: string,
    chi: string,
    daEvento: boolean
  ): ScatolaSoldi | null => {
    const id = (chi ?? "").trim();
    if (!id) return null;
    dest[chiave] ??= {};
    const cella = (dest[chiave][id] ??= { advisor: vuoti(), setter: vuoti() });
    if (!daEvento) return cella;
    return (cella.evento ??= { advisor: vuoti(), setter: vuoti() });
  };

  /**
   * La stessa cella, ma dentro una categoria.
   *
   * Si crea solo quando quell'incasso ha davvero una categoria: le vendite di
   * prodotti che non sono di nessuna squadra - MEP, LIFE, Academy, i biglietti
   * ICMD - non entrano in nessuna chiave, e nel modo prodotto non si vedono.
   * E' il senso del filtro.
   */
  const latoDi = (
    cella: ScatolaSoldi,
    dove: "perProdotto" | "perCampagna",
    categoria: string | null,
    quale: "advisor" | "setter"
  ): Soldi | null => {
    if (!categoria) return null;
    const per = (cella[dove] ??= {});
    const voce = (per[categoria] ??= {});
    // SOLO IL LATO CHE RICEVE: per ogni incasso si tocca un lato alla volta,
    // e creare anche l'altro vorrebbe dire spedire meta' risposta di zeri.
    voce[quale] ??= vuoti();
    return voce[quale]!;
  };

  /**
   * La stessa cella, nel ripiano dei contatti personali.
   *
   * Non ha categoria: e' una sola voce per persona e per lato, perche' la
   * domanda a cui risponde e' una sola - quanto ha incassato su contatti
   * suoi - e un dizionario per prodotto raddoppierebbe il peso per niente.
   */
  const latoPersonale = (
    dest: Record<string, Record<string, SoldiDiPersona>>,
    chiave: string,
    chi: string,
    quale: "advisor" | "setter"
  ): Soldi | null => {
    const id = (chi ?? "").trim();
    if (!id) return null;
    // SEMPRE SULLA CELLA PRINCIPALE, mai dentro la scatola dell'evento: sono
    // due valori dello stesso menu, quindi un Boom "Contatto Personale" non
    // e' mai "da Evento" e viceversa.
    const cella = dest[chiave]?.[id];
    if (!cella) return null;
    const voce = (cella.personale ??= {});
    voce[quale] ??= vuoti();
    return voce[quale]!;
  };

  /**
   * UN GIRO SOLO PER INCASSI E RIMBORSI.
   *
   * La classificazione che viene dopo - scatola dell'evento, categoria di
   * prodotto, categoria di campagna, contatto personale - deve valere uguale
   * per i due. Con due cicli, il giorno che qualcuno cambia la regola
   * dell'evento in uno solo, storni e venduto finirebbero in scatole diverse
   * senza che niente lo dica, e il caricato si sgonfierebbe da una parte
   * mentre lo storno sparisce dall'altra.
   *
   * Cambia solo la chiave - il giorno per un incasso, il mese per uno storno -
   * e cosa si scrive in fondo.
   */
  const lavoro = [
    ...incassiVeri.map((b) => ({
      b,
      dest: giorni,
      chiave: giornoRoma(b.properties.data_di_pagamento),
      storno: false
    })),
    ...rimborsiVeri.map((b) => ({
      b,
      dest: storni,
      chiave: meseDi(giornoRoma(b.properties.data_rimborso)),
      storno: true
    }))
  ];

  for (const { b, dest, chiave, storno } of lavoro) {
    if (!chiave) continue;
    // LA FINESTRA VALE SOLO PER GLI INCASSI. I rimborsi la ricerca li ha gia'
    // presi per mese, e ritagliarli sui giorni della finestra vorrebbe dire
    // buttare via proprio quelli che devono valere per il mese intero.
    if (!storno && (chiave < da || chiave > a)) continue;
    // UNA DATA DI RIMBORSO SU UN BOOM CHE NON E' IN RECESSO e' una
    // contraddizione: si lascia stare invece di toglierla dal caricato.
    if (storno && (b.properties.boom_stage ?? "").trim() !== RIMBORSO) continue;
    /**
     * QUANTI SOLDI MUOVE QUESTA RIGA.
     *
     * Per un incasso e' l'importo. Per uno storno e' `importo_rimborsato`,
     * cioe' quello che e' tornato indietro davvero: i rimborsi parziali
     * esistono - 1.693 su un contratto intero, 500 su cinquemila - e togliere
     * l'importo del contratto toglierebbe soldi che nessuno ha restituito.
     */
    const importo = storno
      ? Number(b.properties.importo_rimborsato) || 0
      : Number(b.properties.importo) || 0;
    const tipologia = (b.properties.tipologia_di_incasso ?? "").trim();

    // SENZA PROPRIETARIO L'INCASSO SI SALTA, come fa /api/hubspot-data: un
    // incasso che non si sa di chi sia non appartiene a nessuna riga.
    const proprietario = (b.properties.hubspot_owner_id ?? "").trim();
    if (!proprietario) continue;
    const setter =
      (b.properties.setter ?? "").trim() ||
      dedotti.get((b.properties.id_trattativa ?? "").trim()) ||
      "";

    // LE DUE CATEGORIE DI QUESTO INCASSO, per il filtro delle pagine squadre.
    // `null` vuol dire "di nessuna squadra", e in quel caso l'incasso resta
    // soltanto nel totale della persona: e' quello che il filtro deve fare.
    const catProdotto = categoriaProdotto(b.properties.prodotto);
    // SOLO LE CATEGORIE CHE UNA SQUADRA HA. guessCategoria risponde sempre
    // qualcosa - MEP, ICMD, Imprenditoria, "Altro", "Nessuna" - e nessuna di
    // quelle e' la categoria di una delle cinque squadre commerciali: tenerle
    // vorrebbe dire spedire a ogni pagina mezza dozzina di chiavi che nessuno
    // legge, con i nomi delle persone accanto. Il vocabolario e' quello dei
    // prodotti, cosi' le due dimensioni del filtro parlano la stessa lingua.
    const trovata = guessCategoria(
      campagnaEffettiva(
        b.properties.id_campagna_track,
        b.properties.id_campagna_track_last,
        Date.parse(b.properties.hs_createdate ?? "")
      )
    );
    const catCampagna = sueCategorie.has(trovata) ? trovata : null;

    /**
     * IL CONTATTO PERSONALE, scritto a mano su `tipo_di_vendita`.
     *
     * Si confronta senza badare a maiuscole e spazi doppi: e' un menu, ma
     * nello storico la stessa etichetta compare scritta in piu' modi.
     *
     * ATTENZIONE: il "Flusso di Verifica Contatto Personale su Boom"
     * (HubSpot 2027808984) RISCRIVE questo campo a "Telefonica" dopo 22
     * minuti quando il contatto non ha `proprietario_contatto_personale` -
     * un campo compilato su 136 contatti su 561.211. Un Boom declassato
     * cosi' qui non si vede piu', e il 20% non viene pagato: il rimedio e'
     * compilare il campo sul contatto, non cercarlo da questa parte.
     */
    const personale = /^contatto\s+personale$/i.test(
      (b.properties.tipo_di_vendita ?? "").trim()
    ) && catProdotto !== "ICMD";

    /**
     * LA VENDITA FATTA IN SALA, scritta sullo stesso menu.
     *
     * Stesso confronto tollerante del personale qui sopra, per la stessa
     * ragione. Decide in quale delle due scatole finisce tutto l'incasso -
     * totale, prodotto e campagna insieme - perche' le due scatole hanno la
     * stessa forma e non si mescolano mai.
     */
    const daEvento = /^da\s+evento$/i.test((b.properties.tipo_di_vendita ?? "").trim());

    for (const [chi, quale] of [
      [proprietario, "advisor"],
      [setter, "setter"]
    ] as const) {
      const dove = scatola(dest, chiave, chi, daEvento);
      if (!dove) continue;
      // LO STESSO INCASSO IN TRE POSTI: il totale della persona, la sua
      // categoria di prodotto e la sua categoria di campagna. Non sono tre
      // somme diverse - sono la stessa somma scritta tre volte - quindi la
      // regola sta in una funzione sola: scriverla tre volte vorrebbe dire
      // che fra sei mesi due copie dicono una cosa e la terza un'altra.
      // Tutti e tre dentro la scatola scelta sopra.
      const celle = [
        dove[quale],
        latoDi(dove, "perProdotto", catProdotto, quale),
        latoDi(dove, "perCampagna", catCampagna, quale),
        personale && !daEvento ? latoPersonale(dest, chiave, chi, quale) : null
      ];
      for (const v of celle) {
      if (!v) continue;
      if (storno) {
        /**
         * QUELLO CHE E' TORNATO INDIETRO, nel mese in cui e' uscito.
         *
         * Gli storni si scrivono solo qui dentro: accanto alla vendita, in
         * `giorni`, non ce n'e' piu' traccia. Era li' fino al 18 dicembre
         * 2026, e diceva un'altra cosa - "di quello che abbiamo venduto in
         * questo periodo, tanto e' tornato indietro" - che e' una domanda
         * onesta ma non quella a cui serve rispondere: il caricato di un mese
         * deve dire quanti soldi quel mese ha tenuto.
         *
         * IL CONTEGGIO SEGUE LE CHIUSURE, gli euro no. `storni` conta quante
         * VENDITE sono tornate indietro, e una rata non era una vendita in
         * piu'; `vendutoStornato` invece prende tutto, rate comprese, perche'
         * dal caricato esce denaro qualunque riga l'avesse portato.
         */
        if (CHIUSURE_TIPOLOGIE.has(tipologia)) v.storni += 1;
        if (BOOM_TIPOLOGIE.has(tipologia)) v.vendutoStornato += importo;
        continue;
      }
      /**
       * IL VENDUTO E' L'INCASSATO. Deciso l'11 novembre 2026.
       *
       * Prima erano soltanto Acconto e Quota unica: rate e upgrade restavano
       * fuori. Due conseguenze, tutte e due sbagliate. La prima: un contratto
       * da 5.000 euro con 1.000 di acconto entrava per 1.000, e gli altri
       * 4.000 non comparivano in nessun mese, perche' arrivavano come rate.
       * La seconda: la colonna Boom della Dashboard quelle rate le conta, e
       * la stessa persona nello stesso periodo aveva due cifre diverse sulle
       * due pagine, senza che nulla lo dicesse.
       *
       * Adesso il venduto netto delle squadre e' la colonna Boom della
       * Dashboard meno i recessi: una parola, un numero, in tutte e due le
       * pagine.
       *
       * LE CHIUSURE RESTANO IL CONTEGGIO DELLE VENDITE NUOVE - Acconto e
       * Quota unica - perche' quello e' il numero di trattative chiuse, e una
       * rata non e' una vendita in piu'. E' la ragione per cui il rapporto
       * "conversione" continua a tornare.
       */
      if (CHIUSURE_TIPOLOGIE.has(tipologia)) {
        v.chiusure += 1;
      } else if (tipologia === "Rata") {
        v.rate += importo;
      }
      if (BOOM_TIPOLOGIE.has(tipologia)) {
        v.boom += importo;
        v.venduto += importo;
      }
      }
    }
  }

  // ANCHE CHI COMPARE SOLO PER UNO STORNO: una persona che in questo periodo
  // non ha venduto niente ma si e' vista disdire una vendita vecchia ha
  // comunque una riga, e senza il suo nome la riga non si leggerebbe.
  const usati = new Set([
    ...Object.values(giorni).flatMap((p) => Object.keys(p)),
    ...Object.values(storni).flatMap((p) => Object.keys(p))
  ]);
  return {
    letto: new Date().toISOString(),
    finestra: { da, a },
    // SENZA L'ANAGRAFICA SI LASCIA VUOTO invece di riempire di
    // "(proprietario 12345)": chi chiama senza passarla non vuole i nomi, e
    // un dizionario di segnaposto si legge come un guasto.
    nomi: nomi.size
      ? Object.fromEntries([...usati].map((id) => [id, nomi.get(id) ?? `(proprietario ${id})`]))
      : {},
    giorni,
    storni
  };
}

/**
 * L'ELENCO DEI BOOM DI UNA PERSONA, uno per riga.
 *
 * PERCHE' A PARTE E NON DENTRO `calcolaBoom`. Quella funzione risponde a ogni
 * apertura di pagina e manda SOMME, di proposito: un elenco di incassi su una
 * finestra lunga sono migliaia di righe con dentro il nome di ogni cliente, e
 * su quelle pagine viaggerebbero sempre, lette o no. Questo elenco invece
 * arriva solo quando qualcuno preme "Chiusure" su una scheda, e riguarda una
 * persona sola in un periodo solo.
 *
 * DUE RICERCHE PERCHE' HUBSPOT NON HA L'OR fra gruppi di filtri diversi in
 * modo comodo: una per i Boom che ha venduto, una per quelli che ha
 * procurato. Le righe che compaiono in tutte e due - ha fatto i due mestieri
 * sullo stesso incasso - si uniscono per id.
 */
export type BoomDiPersona = {
  id: string;
  giorno: string;
  cliente: string;
  prodotto: string;
  tipologia: string;
  /**
   * "Telefonica", "da Evento", "Contatto Personale"... cosi' com'e' scritto.
   *
   * Serve a chi disegna l'elenco per tenerlo d'accordo col totale della
   * tabella: quella, di suo, mostra il telefonico, e un elenco che portasse
   * dentro anche le vendite dell'evento darebbe due numeri diversi per la
   * stessa colonna. Si manda il valore e non un "daEvento: true" perche' lo
   * stesso campo distingue anche i contatti personali.
   */
  tipoVendita: string;
  importo: number;
  stornato: boolean;
  proprietario: string;
  setter: string;
  /** I nomi, risolti qui: la pagina conosce solo la sua squadra. */
  proprietarioNome?: string;
  setterNome?: string;
  idTrattativa: string;
  /** "venduto", "procurato" o tutti e due. */
  ruolo: string[];
};

export async function elencoBoomDiPersona(
  token: string,
  da: string,
  a: string,
  idPersona: string
): Promise<BoomDiPersona[]> {
  const estremi = { da: estremiRoma(da).da, a: estremiRoma(a).a };
  const campi = [
    "data_di_pagamento", "importo", "tipologia_di_incasso", "boom_stage",
    "hubspot_owner_id", "setter", "prodotto", "nome_cliente", "cognome_cliente", "email", "id_trattativa",
    "tipo_di_vendita"
  ];
  const finestra = [
    { propertyName: "data_di_pagamento", operator: "GTE", value: String(estremi.da) },
    { propertyName: "data_di_pagamento", operator: "LT", value: String(estremi.a) }
  ];

  const perId = new Map<string, BoomDiPersona>();
  for (const [campo, ruolo] of [["hubspot_owner_id", "venduto"], ["setter", "procurato"]] as const) {
    const righe = await sfoglia(
      token,
      BOOM,
      [...finestra, { propertyName: campo, operator: "EQ", value: idPersona }],
      campi,
      20
    );
    for (const b of righe) {
      const p = b.properties;
      const gia = perId.get(b.id);
      if (gia) {
        gia.ruolo.push(ruolo);
        continue;
      }
      perId.set(b.id, {
        id: b.id,
        giorno: giornoRoma(p.data_di_pagamento),
        cliente: [p.nome_cliente, p.cognome_cliente].filter(Boolean).join(" ").trim() || (p.email ?? ""),
        prodotto: (p.prodotto ?? "").trim(),
        tipologia: (p.tipologia_di_incasso ?? "").trim(),
        tipoVendita: (p.tipo_di_vendita ?? "").trim(),
        importo: Number(p.importo) || 0,
        stornato: (p.boom_stage ?? "").trim() === RIMBORSO,
        proprietario: (p.hubspot_owner_id ?? "").trim(),
        setter: (p.setter ?? "").trim(),
        idTrattativa: (p.id_trattativa ?? "").trim(),
        ruolo: [ruolo]
      });
    }
  }

  const righe = [...perId.values()];

  /**
   * IL NOME DEL CLIENTE QUANDO IL BOOM NON CE L'HA.
   *
   * `nome_cliente` e `cognome_cliente` sono spesso vuoti - li compila il
   * modulo di iscrizione, gli altri Boom no - e restava l'email. Si va a
   * prendere il CONTATTO collegato, che il nome ce l'ha per davvero.
   *
   * NON IL NOME DELLA TRATTATIVA, che era il ripiego di prima: "REM 2.0 x 1
   * - Gabriele Chiesa" e' il nome di una vendita, non di una persona, e in
   * una colonna intitolata Cliente si legge male.
   *
   * DUE CHIAMATE IN TUTTO: le associazioni di tutti i Boom senza nome, e poi
   * i contatti trovati, letti in blocco.
   */
  const senzaNome = righe.filter((r) => !r.cliente || r.cliente.includes("@"));
  if (senzaNome.length) {
    try {
      const ass = await fetch(`${HUBSPOT}/crm/v4/associations/${BOOM}/contacts/batch/read`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ inputs: senzaNome.slice(0, 100).map((r) => ({ id: r.id })) })
      });
      const perBoom = new Map<string, string>();
      if (ass.ok) {
        const d = (await ass.json()) as {
          results?: Array<{ from: { id: string }; to: Array<{ toObjectId: string }> }>;
        };
        for (const r of d.results ?? []) {
          const primo = (r.to ?? [])[0];
          if (primo) perBoom.set(r.from.id, String(primo.toObjectId));
        }
      }
      const idContatti = [...new Set([...perBoom.values()])];
      if (idContatti.length) {
        const c = await fetch(`${HUBSPOT}/crm/v3/objects/contacts/batch/read`, {
          method: "POST",
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
          cache: "no-store",
          body: JSON.stringify({
            properties: ["firstname", "lastname", "email"],
            inputs: idContatti.slice(0, 100).map((id) => ({ id }))
          })
        });
        if (c.ok) {
          const d = (await c.json()) as { results?: Array<{ id: string; properties: Record<string, string> }> };
          const nomi = new Map(
            (d.results ?? []).map((x) => [
              x.id,
              [x.properties.firstname, x.properties.lastname].filter(Boolean).join(" ").trim()
            ])
          );
          for (const riga of senzaNome) {
            const nome = nomi.get(perBoom.get(riga.id) ?? "");
            if (nome) riga.cliente = nome;
          }
        }
      }
    } catch {
      // Senza il contatto resta l'email: l'elenco si apre lo stesso.
    }
  }

  /**
   * I NOMI DEI PROPRIETARI, al posto degli id. Sono pochi - le persone che
   * hanno venduto quello che questa ha procurato - e si leggono uno per uno
   * invece che sfogliando l'elenco intero, che e' quello che a novembre 2026
   * ha fatto scattare il 429 sulla rotta dei Boom.
   */
  const idOwner = [...new Set(righe.flatMap((r) => [r.proprietario, r.setter]).filter(Boolean))];
  const nomiOwner = new Map<string, string>();
  for (const id of idOwner) {
    try {
      const r = await fetch(`${HUBSPOT}/crm/v3/owners/${id}`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store"
      });
      if (!r.ok) continue;
      const o = (await r.json()) as { firstName?: string; lastName?: string; email?: string };
      const nome = [o.firstName, o.lastName].filter(Boolean).join(" ").trim() || (o.email ?? "");
      if (nome) nomiOwner.set(id, nome);
    } catch {
      // Resta l'id: meglio un numero che una riga senza colonna.
    }
  }
  for (const riga of righe) {
    riga.proprietarioNome = nomiOwner.get(riga.proprietario) ?? riga.proprietario;
    riga.setterNome = nomiOwner.get(riga.setter) ?? riga.setter;
  }

  // Dal piu' recente: in un elenco di incassi si cerca quasi sempre l'ultimo.
  return righe.sort((x, y) => (x.giorno < y.giorno ? 1 : x.giorno > y.giorno ? -1 : 0));
}
