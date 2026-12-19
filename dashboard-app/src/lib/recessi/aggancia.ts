import { chiaveNome } from "@/lib/nomi";
import { righeRecessi, type RigaRecesso } from "@/lib/recessi/foglioMary";

/**
 * DAL RECESSO SCRITTO NEL FOGLIO AL BOOM DA MARCARE SU HUBSPOT.
 *
 * LA CATENA E' contatto -> trattative -> Boom, e non contatto -> Boom. I Boom
 * stanno appesi alle trattative: cercarli dal contatto da' quasi sempre zero,
 * e sbagliare questo passaggio fa crollare l'aggancio dal 57% al 23%.
 *
 * SI AGGANCIA PER NOME E IMPORTO perche' il foglio non offre altro: la
 * colonna MAIL e' vuota su tutte e 192 le righe, NUMERO su una sola, e la
 * DATA PAGAMENTO e' compilata su 29. Il nome trova la persona, l'importo
 * sceglie quale dei suoi pagamenti e' quello stornato.
 *
 * L'IMPORTO DEVE COINCIDERE AL CENTESIMO (un euro di tolleranza). Con una
 * soglia larga si agganciava di piu' - 128 righe invece di 110 - ma qualche
 * aggancio era un'altra vendita della stessa persona, e marcare come stornato
 * un incasso buono e' un danno peggiore di un recesso non registrato.
 *
 * L'ADVISOR DEL FOGLIO E' LA CONTROPROVA, non la chiave: quei nomi hanno 38
 * grafie diverse per una ventina di persone - "Asma", "Mozumder",
 * "Scivvhitano" - e servono solo a scegliere quando un cliente ha piu'
 * pagamenti dello stesso importo.
 */

const API = "https://api.hubapi.com";
const BOOM = "2-130365112";
/**
 * L'oggetto su misura "Contratto", dove vive la proprieta' "Stato Contratto".
 *
 * Esiste dal 31 gennaio 2026 e porta `id_trattativa`, che e' il ponte con la
 * trattativa. Attenzione a cosa aspettarsi: i recessi piu' vecchi dell'oggetto
 * non hanno nessun record da annullare - al 19 dicembre 2026 sono 40 su 136 -
 * e non c'e' niente da fare, se non saperlo.
 */
const CONTRATTO = "2-197925802";
export const RECESSED = "recessed";
/**
 * LA PAROLA CHE SCRIVIAMO SUI CONTRATTI RECEDUTI.
 *
 * "Recesso" e non "Annullato", scelta di Angelo del 19 dicembre 2026, perche'
 * nel foglio dei contratti "Annullato" e' gia' occupato: lo scrive il flusso
 * da solo quando un contratto viene RIFATTO, e il vecchio muore. Con una
 * parola sola, un contratto sostituito e uno restituito sarebbero
 * indistinguibili proprio nella colonna che serve a filtrarli.
 *
 * NON E' UN'ETICHETTA, E' UN INTERRUTTORE. La ricerca contratti e l'elenco
 * iscritti dei partner scartano tutt'e due gli stati morti - "Annullato" e
 * "Recesso" insieme, dalla lista STATI_MORTI di `_contratti/stati.js` - quindi
 * scrivere questa parola toglie il contratto da quelle due viste. Per un
 * receduto e' l'effetto giusto, ma e' un effetto, non una nota a margine: se
 * un giorno si cambia parola qui, vanno cambiati anche quei due filtri, o i
 * receduti tornano a comparire fra gli iscritti dei partner.
 *
 * Nel campo resta anche qualche "Annullato" scritto il 19 dicembre prima di
 * questa scelta? No: i 96 sono stati riscritti. Ma i filtri tengono tutt'e due
 * i valori apposta, perche' escludere una parola in piu' non costa niente e
 * dimenticarsene costa un receduto che riappare.
 */
const RECESSO = "Recesso";
/**
 * Gli stati che dicono "questo contratto non vale piu'", per qualunque motivo.
 *
 * Gli stessi due di `_contratti/stati.js` nel progetto dei contratti, dove li
 * leggono i filtri della ricerca e degli iscritti dei partner. Qui servono a
 * non scrivere sopra un contratto gia' morto.
 */
const MORTI = ["Annullato", RECESSO];

export type Agganciato = {
  riga: RigaRecesso;
  /** Il primo dei Boom marcati: e' quello che finisce nella memoria del cron. */
  boomId: string;
  /**
   * TUTTI i Boom da marcare, che possono essere piu' d'uno.
   *
   * Agganciando sulla trattativa si marcano tutti i suoi: un recesso annulla
   * la vendita intera, non la rata che per caso aveva l'importo scritto nel
   * foglio. Paola Pediconi, 16 dicembre 2026, e' il caso tipo - foglio 20.770
   * (il contratto), unico Boom un acconto da 1.000.
   */
  boomIds: string[];
  importoBoom: number;
  /**
   * QUANTO RESTITUIRE, BOOM PER BOOM, da scrivere in `importo_rimborsato`.
   *
   * Non e' una ripartizione inventata: ognuno porta il PROPRIO importo,
   * perche' si rimborsa solo quello che e' davvero entrato. Se la riga ha
   * agganciato sull'importo della trattativa - contratto da 6.900 con un
   * acconto da 1.000 incassato - il rimborso e' 1.000, non 6.900: il resto
   * non era mai arrivato in cassa.
   *
   * Per i rimborsi parziali del foglio (Massimo Turina, 12.200 su 24.400) la
   * cifra andrebbe divisa, ma quelle righe oggi non agganciano affatto: quando
   * lo faranno, la ripartizione si decide QUI e non altrove.
   */
  rimborsi: { id: string; importo: number; data: string }[];
  dataPagamento: string;
  faseAttuale: string;
  /**
   * SE SU HUBSPOT NON MANCA PIU' NIENTE per questa riga.
   *
   * Non basta la fase: un Boom a "Richiesta rimborso" senza la cifra e'
   * mezzo scritto, e il vecchio filtro - che guardava solo la fase - lo
   * avrebbe saltato per sempre. Completo vuol dire tutti e tre: fase, cifra
   * e, quando il foglio la porta, anche la data.
   *
   * Una riga a cui manca solo la data perche' il foglio non ce l'ha ancora
   * resta incompleta apposta: e' cosi' che il giro notturno continua a
   * riprovarla finche' Mary non la scrive.
   */
  completo: boolean;
  /**
   * LA TRATTATIVA DA CUI VENGONO QUESTI BOOM, e cosa le spetta.
   *
   * Serve a due cose che il Boom da solo non sa fare: annullare il contratto
   * su HubSpot - la proprieta' "Stato Contratto" dell'oggetto Contratto, che
   * nasce "Completato" e non viene piu' toccata da nessuno - e dire alla
   * trattativa quanto le e' stato reso, perche' la colonna Importo delle
   * viste e dei riepiloghi pipeline somma `amount` e dei recessi non sa
   * niente.
   *
   * Nulla se i Boom non si ricollegano a nessuna trattativa letta: succede
   * quando il Boom non ha `id_trattativa`, ed e' il caso dei 3 su 159 del
   * 19 dicembre 2026.
   */
  trattativa: {
    id: string;
    /**
     * TUTTI i suoi Boom risultano resi: il contratto e' disfatto per intero.
     *
     * Falso per i rimborsi parziali - 10 su 146 al 19 dicembre 2026, come la
     * trattativa 403607512262 che ha reso 4.598 di 5.794 su tre Boom - e
     * quelli il contratto NON lo devono annullare: e' ridotto, non annullato.
     */
    tutta: boolean;
    /** Quanto le risulta reso in tutto, Boom gia' marcati le volte scorse compresi. */
    rimborsato: number;
  } | null;
  /** Per quale strada si e' agganciato: si legge nella risposta di `?prova=si`. */
  come: string;
};

export type Esito = {
  righe: number;
  agganciati: Agganciato[];
  senzaContatto: number;
  senzaBoom: number;
  /** Piu' di un candidato possibile: si lascia a una persona invece di
   *  indovinare. Marcare come stornato un incasso buono e' il danno peggiore. */
  ambigui: number;
};

const dormi = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function hubspot(token: string, url: string, init?: RequestInit, tentativi = 4): Promise<any> {
  for (let i = 0; i < tentativi; i++) {
    const r = await fetch(url, {
      ...init,
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      cache: "no-store"
    });
    // HubSpot conta le richieste a finestre di dieci secondi: quando dice
    // basta si aspetta invece di perdere la riga.
    if (r.status === 429) {
      await dormi(1500 * (i + 1));
      continue;
    }
    if (!r.ok) return null;
    const testo = await r.text();
    return testo ? JSON.parse(testo) : {};
  }
  return null;
}

/** Il nome ridotto all'osso, per confrontare "Mario Rossi" con "ROSSI mario". */
const soloParole = (s: string) =>
  chiaveNome(s)
    .split(" ")
    .filter(Boolean)
    .sort()
    .join(" ");

type BoomLetto = {
  id: string;
  importo: number;
  dataPagamento: string;
  fase: string;
  /** Quanto risulta gia' rimborsato su HubSpot: vuoto se non l'abbiamo mai scritto. */
  rimborso: string;
  /** La data del rimborso gia' scritta su HubSpot, se c'e'. */
  dataRimborso: string;
};
type TrattativaLetta = { id: string; importo: number; boom: BoomLetto[] };

/**
 * Le trattative di un contatto, ognuna coi suoi Boom.
 *
 * PRIMA SI LEGGEVANO I BOOM IN FILA, senza sapere da quale trattativa
 * venissero, e andava bene finche' l'unica regola era "un Boom con questo
 * importo". Le regole nuove hanno bisogno del gruppo: l'importo della
 * trattativa e la somma dei suoi Boom si possono confrontare solo se si sa
 * chi sta con chi.
 *
 * TRE GIRI DI CHIAMATE, non uno per Boom: le trattative si leggono tutte
 * insieme, poi una chiamata per trattativa per sapere quali Boom ha, poi i
 * Boom tutti insieme. Su un contatto normale sono quattro o cinque chiamate.
 */
async function trattativeDelContatto(token: string, idContatto: string): Promise<TrattativaLetta[]> {
  const ass = await hubspot(token, `${API}/crm/v4/objects/contacts/${idContatto}/associations/deals?limit=100`);
  const idTratt: string[] = (ass?.results ?? []).map((x: any) => String(x.toObjectId));
  if (!idTratt.length) return [];

  const importi = new Map<string, number>();
  for (let i = 0; i < idTratt.length; i += 100) {
    const d = await hubspot(token, `${API}/crm/v3/objects/deals/batch/read`, {
      method: "POST",
      body: JSON.stringify({
        properties: ["amount"],
        inputs: idTratt.slice(i, i + 100).map((id) => ({ id }))
      })
    });
    for (const t of d?.results ?? []) importi.set(String(t.id), Number(t.properties?.amount) || 0);
  }

  const diChi = new Map<string, string>();
  for (const idt of idTratt) {
    const a2 = await hubspot(token, `${API}/crm/v4/objects/deals/${idt}/associations/${BOOM}?limit=100`);
    for (const x of a2?.results ?? []) diChi.set(String(x.toObjectId), idt);
  }
  if (!diChi.size) return idTratt.map((id) => ({ id, importo: importi.get(id) ?? 0, boom: [] }));

  const letti = new Map<string, BoomLetto>();
  const tutti = [...diChi.keys()];
  for (let i = 0; i < tutti.length; i += 100) {
    const d = await hubspot(token, `${API}/crm/v3/objects/${BOOM}/batch/read`, {
      method: "POST",
      body: JSON.stringify({
        properties: [
          "importo",
          "data_di_pagamento",
          "boom_stage",
          "hubspot_owner_id",
          // Si leggono per sapere cosa manca: un Boom gia' a "Richiesta
          // rimborso" ma senza la cifra va comunque riscritto, altrimenti il
          // filtro sulla fase lo salterebbe per sempre. Il 17 dicembre 2026
          // erano 125 Boom a quello stato e nessuno con la cifra.
          "importo_rimborsato",
          "data_rimborso"
        ],
        inputs: tutti.slice(i, i + 100).map((id) => ({ id }))
      })
    });
    for (const b of d?.results ?? []) {
      letti.set(String(b.id), {
        id: String(b.id),
        importo: Number(b.properties?.importo) || 0,
        dataPagamento: String(b.properties?.data_di_pagamento ?? "").slice(0, 10),
        fase: String(b.properties?.boom_stage ?? ""),
        rimborso: String(b.properties?.importo_rimborsato ?? "").trim(),
        dataRimborso: String(b.properties?.data_rimborso ?? "").slice(0, 10)
      });
    }
  }

  return idTratt.map((id) => ({
    id,
    importo: importi.get(id) ?? 0,
    boom: [...diChi.entries()].filter(([, t]) => t === id).map(([b]) => letti.get(b)!).filter(Boolean)
  }));
}

/**
 * Due nomi che sono la stessa persona scritta diversamente.
 *
 * SOLO QUANDO IL CANDIDATO E' UNO. Serve per "Deborà bernabè" contro "Debora
 * Bernabei" o "Aurora Baseggio" contro "Aurora De Baseggio": tutte le parole
 * del foglio devono ricomparire nel nome del contatto, con le prime quattro
 * lettere a fare da tolleranza sulle code. Se i candidati sono due, la riga
 * resta ambigua e la guarda una persona.
 */
function somiglia(delFoglio: string, delContatto: string): boolean {
  const a = chiaveNome(delFoglio).split(" ").filter(Boolean);
  const b = chiaveNome(delContatto).split(" ").filter(Boolean);
  if (a.length < 2 || !b.length) return false;
  return a.every((p) =>
    b.some((x) => x === p || (p.length > 3 && x.length > 3 && (x.startsWith(p.slice(0, 4)) || p.startsWith(x.slice(0, 4)))))
  );
}

/**
 * Aggancia le righe passate. Chi chiama decide quali: il cron passa solo
 * quelle nuove, cosi' un giro costa qualche chiamata invece di mille.
 *
 * COME SI TROVA LA PERSONA, in ordine:
 *   1. per EMAIL, se la colonna MAIL del foglio e' compilata. E' l'unico modo
 *      esatto, e il 16 dicembre 2026 non ne esisteva una sola: la colonna c'e'
 *      ma e' vuota su tutte e 195 le righe. Si legge gia' adesso cosi' che,
 *      quando verra' compilata, l'aggancio migliori da solo.
 *   2. per NOME ESATTO, parola per parola, in qualunque ordine.
 *   3. per NOME SOMIGLIANTE, ma solo se il candidato e' uno. Vedi `somiglia`.
 *
 * COME SI SCEGLIE IL PAGAMENTO, in ordine. Dal piu' preciso al piu' largo, e
 * ci si ferma al primo che risponde:
 *   1. UN BOOM con quell'importo: il recesso di una rata singola.
 *   2. L'IMPORTO DELLA TRATTATIVA: il foglio ha segnato il valore del
 *      contratto, non quello che era stato incassato. Allora si marcano TUTTI
 *      i Boom di quella trattativa, perche' il recesso annulla la vendita
 *      intera. Misurato il 16 dicembre 2026: recupera 10 delle 85 righe che
 *      non agganciavano.
 *   3. LA SOMMA DEI BOOM di una trattativa: stesso ragionamento, per quando il
 *      foglio porta il totale incassato invece del contratto. Altre 9 righe.
 *
 * `prezzo_riservato` NON SI GUARDA: provato, e' vuoto su tutte le trattative
 * dei recessi, aggancia zero righe.
 *
 * QUANDO I CANDIDATI SONO PIU' DI UNO SI LASCIA PERDERE. Paolo Guerra ha due
 * trattative da 20.140 e due da 5.000: indovinare vorrebbe dire marcare come
 * stornato un incasso buono, che e' un danno peggiore di un recesso non
 * registrato. La riga resta fra gli `ambigui` e la guarda una persona.
 *
 * IL TETTO E' INTORNO AL 70% DELLE RIGHE, e non dipende da qui: 27 nomi del
 * foglio non esistono proprio su HubSpot, 16 righe portano un rimborso
 * parziale che non corrisponde a niente - Massimo Turina ha 12.200 contro una
 * trattativa da 24.400 - e 11 contatti non hanno nessuna trattativa. Per
 * passare quel tetto serve la colonna MAIL, non un'altra regola.
 */
export async function agganciaRecessi(token: string, righe: RigaRecesso[]): Promise<Esito> {
  const agganciati: Agganciato[] = [];
  let senzaContatto = 0;
  let senzaBoom = 0;
  let ambigui = 0;

  for (const riga of righe) {
    let trovati: any[] = [];
    let comeNome = "";

    if (riga.email) {
      const perMail = await hubspot(token, `${API}/crm/v3/objects/contacts/search`, {
        method: "POST",
        body: JSON.stringify({
          filterGroups: [{ filters: [{ propertyName: "email", operator: "EQ", value: riga.email }] }],
          properties: ["firstname", "lastname", "email"],
          limit: 10
        })
      });
      trovati = perMail?.results ?? [];
      if (trovati.length) comeNome = "email, ";
    }

    if (!trovati.length) {
      const cerca = await hubspot(token, `${API}/crm/v3/objects/contacts/search`, {
        method: "POST",
        body: JSON.stringify({ query: riga.nome, properties: ["firstname", "lastname"], limit: 20 })
      });
      const candidati = cerca?.results ?? [];
      const nomeDi = (c: any) => `${c.properties?.firstname ?? ""} ${c.properties?.lastname ?? ""}`;
      const vuole = soloParole(riga.nome);
      trovati = candidati.filter((c: any) => soloParole(nomeDi(c)) === vuole);
      if (!trovati.length) {
        const vicini = candidati.filter((c: any) => somiglia(riga.nome, nomeDi(c)));
        if (vicini.length === 1) {
          trovati = vicini;
          comeNome = "nome somigliante, ";
        } else if (vicini.length > 1) {
          ambigui++;
          continue;
        }
      }
    }

    if (!trovati.length) {
      senzaContatto++;
      continue;
    }

    let trattative: TrattativaLetta[] = [];
    for (const c of trovati) trattative = trattative.concat(await trattativeDelContatto(token, String(c.id)));
    if (!trattative.some((t) => t.boom.length)) {
      senzaBoom++;
      continue;
    }

    const vicino = (x: number) => Math.abs(x - riga.importo) <= 1;
    const voce = (lista: BoomLetto[], come: string): Agganciato => {
      // DA QUALE TRATTATIVA VENGONO. Si risale dal primo Boom invece di
      // passarla come argomento: cosi' vale per tutte e tre le strade
      // dell'aggancio, anche la prima, che parte da un Boom solo e non sa in
      // che gruppo stia.
      const t = trattative.find((x) => x.boom.some((b) => b.id === lista[0].id));
      const nuovi = new Set(lista.map((b) => b.id));
      return {
      riga,
      boomId: lista[0].id,
      boomIds: lista.map((b) => b.id),
      importoBoom: lista.reduce((somma, b) => somma + b.importo, 0),
      rimborsi: lista.map((b) => ({ id: b.id, importo: b.importo, data: riga.dataRimborso })),
      dataPagamento: lista[0].dataPagamento,
      // SOLO SE SONO GIA' MARCATI TUTTI si considera fatto: basta un Boom
      // ancora da marcare perche' la riga debba essere scritta.
      faseAttuale: lista.every((b) => b.fase === RECESSED) ? RECESSED : "",
      // FINITA QUANDO NON MANCA PIU' NIENTE DI QUELLO CHE SI PUO' SCRIVERE
      // ADESSO: la fase sempre, importo e data solo se il foglio porta la
      // data. Una riga senza data e' finita con la sola fase - non resta
      // appesa a ritentare ogni notte - e tornera' da sola quando la data
      // arriva, perche' la memoria confronta `data_foglio`.
      completo: lista.every(
        (b) =>
          b.fase === RECESSED &&
          (!riga.dataRimborso || (b.rimborso !== "" && b.dataRimborso !== ""))
      ),
      trattativa: t
        ? {
            id: t.id,
            // ANNULLATA SOLO SE NON LE RESTA NIENTE DI BUONO. I Boom gia'
            // marcati le volte scorse contano come resi: senza di loro una
            // trattativa resa in due notti diverse non risulterebbe mai
            // intera.
            tutta: t.boom.every((b) => nuovi.has(b.id) || b.fase === RECESSED),
            // QUANTO LE E' STATO RESO IN TUTTO: quelli di stanotte portano il
            // proprio importo, quelli gia' marcati la cifra che hanno su
            // HubSpot - e se gli manca, come ai 40 vecchi senza data, il loro
            // importo, perche' sono resi per intero.
            rimborsato: t.boom.reduce(
              (somma, b) =>
                nuovi.has(b.id)
                  ? somma + b.importo
                  : b.fase === RECESSED
                    ? somma + (Number(b.rimborso) || b.importo)
                    : somma,
              0
            )
          }
        : null,
      come: comeNome + come
      };
    };

    // 1. un Boom con esattamente quell'importo.
    const perBoom = trattative
      .flatMap((t) => t.boom)
      .filter((b) => vicino(b.importo))
      .sort((a, b) => Math.abs(a.importo - riga.importo) - Math.abs(b.importo - riga.importo));
    if (perBoom.length) {
      agganciati.push(voce([perBoom[0]], "importo del Boom"));
      continue;
    }

    // 2. l'importo della trattativa: si marcano tutti i suoi Boom.
    const perTrattativa = trattative.filter((t) => t.boom.length && vicino(t.importo));
    if (perTrattativa.length === 1) {
      agganciati.push(voce(perTrattativa[0].boom, "importo della trattativa"));
      continue;
    }
    if (perTrattativa.length > 1) {
      ambigui++;
      continue;
    }

    // 3. la somma dei Boom di una trattativa.
    const perSomma = trattative.filter(
      (t) => t.boom.length && vicino(t.boom.reduce((somma, b) => somma + b.importo, 0))
    );
    if (perSomma.length === 1) {
      agganciati.push(voce(perSomma[0].boom, "somma dei Boom"));
      continue;
    }
    if (perSomma.length > 1) {
      ambigui++;
      continue;
    }

    senzaBoom++;
  }

  return { righe: righe.length, agganciati, senzaContatto, senzaBoom, ambigui };
}

/**
 * Marca i Boom come "Richiesta rimborso", scrive quanto e' stato restituito
 * e quando.
 *
 * TRE CAMPI E NON UNO, perche' fanno tre mestieri diversi: `boom_stage` dice
 * CHE la vendita e' stata disfatta - ed e' quello che le pagine squadre gia'
 * leggono per la colonna Storni - mentre `importo_rimborsato` dice QUANTO, che
 * il marchio acceso/spento non sa esprimere, e `data_rimborso` dice QUANDO.
 * Senza la cifra, caricato e fatturato restano per forza lordi: si sa che c'e'
 * stato un recesso, non di quanto ha alleggerito il mese. Senza la data non si
 * sa QUALE mese alleggerire, e non si puo' usare quella in cui lo scopriamo
 * noi: marcando oggi 26 recessi vecchi di due anni, `date_entered_boom_stage_recessed`
 * scriverebbe dicembre 2026 su tutti e scaricherebbe 125.662 euro su un mese
 * solo. La data vera la porta il foglio, colonna I.
 *
 * NON SI CREANO BOOM NEGATIVI al posto di questo. La riga 413 di
 * `lib/squadre/boom.ts` fa `chiusure += 1` per ogni Boom che incontra: un Boom
 * da -20.770 toglierebbe i soldi ma aggiungerebbe una vendita che non esiste,
 * e comparirebbe come riga in piu' in tutte le tabelle per campagna, edizione
 * e advisor. Qui invece la storia resta intatta e il netto e' una sottrazione.
 *
 * Ritorna quanti ne ha scritti davvero.
 */
export async function marcaRecessed(
  token: string,
  rimborsi: { id: string; importo: number; data: string }[]
): Promise<number> {
  let scritti = 0;
  for (let i = 0; i < rimborsi.length; i += 100) {
    const d = await hubspot(token, `${API}/crm/v3/objects/${BOOM}/batch/update`, {
      method: "POST",
      body: JSON.stringify({
        inputs: rimborsi.slice(i, i + 100).map((r) => ({
          id: r.id,
          properties: {
            // LA FASE SEMPRE: basta che la riga compaia sul foglio di Mary
            // perche' quel Boom sia un recesso, e la colonna Storni delle
            // pagine squadre conta proprio questo, senza guardare la cifra.
            boom_stage: RECESSED,
            // IMPORTO E DATA VIAGGIANO INSIEME, mai uno senza l'altra.
            // Scelta di Angelo del 18/12/2026: una cifra senza la sua data
            // entra nei totali ma non sa in che mese pesare, e un recesso che
            // alleggerisce "non si sa quando" sporca ogni mese che tocca.
            // Finche' la data manca si scrive solo la fase, e l'importo
            // entrera' la notte in cui Mary scrive la data.
            //
            // Non vale all'indietro: i 40 Boom scritti prima di questa regola
            // tengono il loro importo (172.802 euro), perche' sono rimborsi
            // veri e vecchi - il piu' recente e' di marzo 2026 - per cui la
            // data non arrivera' mai, e toglierli vorrebbe dire perderli.
            ...(r.data ? { importo_rimborsato: r.importo, data_rimborso: r.data } : {})
          }
        }))
      })
    });
    scritti += (d?.results ?? []).length;
  }
  return scritti;
}

/**
 * ANNULLA IL CONTRATTO E DICE ALLA TRATTATIVA QUANTO LE E' STATO RESO.
 *
 * PERCHE' NON BASTA IL BOOM. Il Boom sa tutto del recesso - fase, cifra, data
 * - ma nessuna vista di HubSpot lo guarda: la colonna Importo delle trattative
 * e i riepiloghi delle pipeline sommano `amount`, e continuano a contare per
 * intero una vendita restituita. I report del fatturato netto poggiano sui
 * Boom e sono gia' a posto; tutto il resto no.
 *
 * DUE SCRITTURE DIVERSE, e vanno distinte. Sulla TRATTATIVA si scrive sempre
 * quanto e' stato reso, anche per un rimborso parziale: li' il numero e' il
 * punto, e "Importo Netto" lo sottrae da solo. Sul CONTRATTO si scrive
 * "Recesso" SOLO se la trattativa non ha piu' niente di buono, perche' quella
 * parola non e' un'etichetta: la ricerca contratti e l'elenco iscritti dei
 * partner scartano i receduti, e un contratto con una rata resa e le altre no
 * sparirebbe da tutt'e due pur essendo vivo.
 *
 * IMPORTO E DATA VIAGGIANO INSIEME anche qui, come sui Boom: una cifra senza
 * la sua data entra nei totali senza sapere in che mese pesare.
 *
 * NON TOCCA LA FASE della trattativa. Resta "Vinta" per scelta di Angelo del
 * 19 dicembre 2026: le consulenze degli advisor telefonici si contano sulla
 * fase attuale, e spostare la trattativa farebbe sparire una consulenza vera
 * dal mese in cui e' stata fatta.
 */
export async function annullaContratti(
  token: string,
  voci: { id: string; tutta: boolean; rimborsato: number; data: string }[]
): Promise<{
  trattative: number;
  contratti: number;
  senzaContratto: number;
  /**
   * Gli id dei record Contratto delle trattative rese per intero, anche quelli
   * che su HubSpot erano gia' a posto: servono al foglio, che puo' essere
   * indietro rispetto a HubSpot.
   */
  idContratti: string[];
}> {
  // UNA SOLA VOCE PER TRATTATIVA: due righe del foglio possono cadere sulla
  // stessa vendita, e due scritture sulla stessa casella nello stesso batch
  // sono un invito a scrivere due cifre diverse. Si tiene la piu' grande, che
  // e' quella che ha contato piu' Boom, e la data piu' recente.
  const per = new Map<string, { tutta: boolean; rimborsato: number; data: string }>();
  for (const v of voci) {
    if (!v.id) continue;
    const prima = per.get(v.id);
    per.set(v.id, {
      tutta: v.tutta || !!prima?.tutta,
      rimborsato: Math.max(v.rimborsato, prima?.rimborsato ?? 0),
      data: [v.data, prima?.data ?? ""].filter(Boolean).sort().pop() ?? ""
    });
  }
  if (!per.size) return { trattative: 0, contratti: 0, senzaContratto: 0, idContratti: [] };

  // 1. La cifra sulla trattativa, dove c'e' la data.
  const conData = [...per].filter(([, v]) => v.data && v.rimborsato > 0);
  let trattative = 0;
  for (let i = 0; i < conData.length; i += 100) {
    const d = await hubspot(token, `${API}/crm/v3/objects/deals/batch/update`, {
      method: "POST",
      body: JSON.stringify({
        inputs: conData.slice(i, i + 100).map(([id, v]) => ({
          id,
          properties: { importo_rimborsato: v.rimborsato, data_rimborso: v.data }
        }))
      })
    });
    trattative += (d?.results ?? []).length;
  }

  // 2. "Recesso" sul contratto, solo per le trattative rese per intero.
  const intere = [...per].filter(([, v]) => v.tutta).map(([id]) => id);
  let contratti = 0;
  let trovati = 0;
  const idContratti: string[] = [];
  for (let i = 0; i < intere.length; i += 100) {
    const fetta = intere.slice(i, i + 100);
    const d = await hubspot(token, `${API}/crm/v3/objects/${CONTRATTO}/search`, {
      method: "POST",
      body: JSON.stringify({
        filterGroups: [{ filters: [{ propertyName: "id_trattativa", operator: "IN", values: fetta }] }],
        properties: ["id_trattativa", "stato_contratto"],
        limit: 100
      })
    });
    /**
     * SOLO I CONTRATTI ANCORA VIVI.
     *
     * Non basta saltare quelli gia' a "Recesso" - riscrivere la stessa parola
     * conta come modifica su HubSpot e sporca la cronologia della proprieta' -
     * perche' c'e' un caso peggiore: una trattativa puo' avere anche un
     * contratto vecchio messo ad "Annullato" dal flusso, cioe' RIFATTO, e
     * riscriverlo "Recesso" cancellerebbe il motivo per cui era morto.
     *
     * Al 19 dicembre 2026 nei dati non succede - 96 contratti su 96 trattative,
     * nessun doppione - ma succedera' il giorno in cui un cliente rifa' il
     * contratto e poi recede, ed e' un dato che non si recupera piu'.
     */
    const daFare = (d?.results ?? []).filter(
      (c: any) => !MORTI.includes(String(c.properties?.stato_contratto ?? ""))
    );
    trovati += (d?.results ?? []).length;
    // TUTTI quelli trovati, non solo quelli scritti adesso: il foglio puo'
    // essere indietro rispetto a HubSpot, e una riga ancora "Completato" va
    // sistemata anche se il contratto era gia' a "Recesso" da ieri.
    for (const c of d?.results ?? []) idContratti.push(String(c.id));
    if (!daFare.length) continue;
    const u = await hubspot(token, `${API}/crm/v3/objects/${CONTRATTO}/batch/update`, {
      method: "POST",
      body: JSON.stringify({
        inputs: daFare.map((c: any) => ({ id: c.id, properties: { stato_contratto: RECESSO } }))
      })
    });
    contratti += (u?.results ?? []).length;
  }

  return { trattative, contratti, senzaContratto: intere.length - trovati, idContratti };
}

export { righeRecessi };
