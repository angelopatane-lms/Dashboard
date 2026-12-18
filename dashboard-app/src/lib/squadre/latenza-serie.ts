/**
 * QUANTO SI ASPETTA PRIMA DI CHIAMARE UN LEAD, diviso per serie A e serie B.
 *
 * E' il numero dei due riquadri "Tempo 1a chiamata" delle pagine squadre,
 * chiesto da Angelo il 28 novembre 2026. Prima la latenza arrivava gia' fatta
 * dal foglio Operatori, in una colonna compilata a mano; qui si ricostruisce
 * dal CRM, perche' il foglio non sa di che serie sia un lead - il contatto non
 * c'e' scritto da nessuna parte, il foglio ha una riga per operatore, per
 * giorno e per campagna.
 *
 * I DUE ISTANTI SONO QUESTI:
 *   - l'assegnazione: `hubspot_owner_assigneddate`, che HubSpot scrive da se'
 *   - la prima chiamata: la piu' vecchia chiamata registrata sul contatto
 *     dopo l'assegnazione E FATTA DA CHI E' ASSEGNATO, qualunque sia il suo
 *     stato purche' porti un esito (vedi sotto). Le chiamate
 *     di un collega non misurano la sua attesa: i lead girano, e chi li
 *     riceve non eredita le telefonate di chi li aveva prima.
 *
 * VALE OGNI RIGA CHE PORTA UN ESITO, non solo quelle COMPLETED.
 *
 * Fino al 18 dicembre 2026 contavano solo le COMPLETED, perche' le righe
 * QUEUED sembravano il momento in cui il numero entra in coda - una tappa del
 * dialer, non una telefonata. NON E' COSI': quelle righe hanno
 * `hs_call_disposition` compilato, e spesso l'esito e' "Connesso".
 *
 * IL DIALER NON ESISTE. Nessuna chiamata del CRM viene da un centralino:
 * `hs_call_app_id` e' vuoto su tutte, e le registra a mano la persona stessa -
 * su 2.500 QUEUED di novembre il creatore della riga e' il proprietario del
 * lead nel 100% dei casi, sulle COMPLETED nel 97%. `hs_call_source` dice
 * INTEGRATIONS_PLATFORM su tutte e due, ma e' solo l'etichetta che HubSpot da'
 * a quello che le sue stesse app scrivono via API: l'origine vera sta in
 * `hs_object_source`, che e' MOBILE_IOS, MOBILE_ANDROID o CRM_UI.
 *
 * LO STATO E' UNA FIRMA DELL'APP, NON DELLA TELEFONATA: le QUEUED vengono
 * tutte dall'iPhone, mentre Android e il browser danno sempre COMPLETED (e
 * l'iPhone da' anche quelle, a seconda di come si registra). Si divide per
 * persona: in novembre e dicembre 2026 una setter aveva 1.001 righe in coda e
 * 34 concluse, un'altra 547 e zero; all'opposto un advisor ne aveva 1 e 491.
 *
 * L'ORA DICHIARATA SI PUO' CREDERE: il 90% delle righe, in tutti e due gli
 * stati, viene scritto entro un minuto dall'ora che dichiara. Nessuno
 * registra a fine giornata, quindi il momento della riga e' il momento della
 * telefonata.
 *
 * Il danno era tutto sulla coda delle attese. Un lead assegnato il 22
 * novembre 2026 alle 20:13 aveva due sole chiamate: una QUEUED il mattino
 * dopo, esito Connesso, e una COMPLETED il 15 dicembre, esito Nessuna
 * risposta. Buttando la prima, il riquadro dichiarava DICIANNOVE GIORNATE
 * LAVORATIVE di attesa su un lead servito in un'ora e mezza - e quel caso da
 * solo faceva piu' della meta' della media di serie A di dicembre.
 *
 * Misurato sul 1-18 dicembre 2026: la serie A scende da 4h47 a 2h09 di media
 * e la serie B da quattordici ore a 5h32, mentre LE MEDIANE NON SI MUOVONO
 * (19 e 30 minuti). E' la prova che il lavoro normale era sempre stato
 * raccontato bene e che a sbagliare era solo la coda. Restano lunghe le
 * attese vere, quelle senza nessuna riga in mezzo.
 *
 * UN TENTATIVO SENZA RISPOSTA E' COMUNQUE UNA CHIAMATA FATTA: il riquadro
 * misura quanto si aspetta prima di alzare la cornetta, non se l'altro ha
 * risposto. Restano fuori solo le righe senza stato utile E senza esito, che
 * non dicono che qualcuno abbia chiamato. Scelta di Angelo, 18 dicembre 2026.
 *
 * E QUINDI SI MISURA ANCHE CHI REGISTRA. La chiamata si registra a mano, e il
 * 28 novembre 2026 ce l'aveva solo un terzo dei lead di serie A di REM e un
 * sesto di quelli di serie B. Il numero e' percio' la media DI CHI HA UNA
 * CHIAMATA REGISTRATA, non di tutti i lead assegnati: due persone con
 * abitudini diverse di registrazione non si confrontano fra loro. Deciso da
 * Angelo di accontentarsi, in attesa che il dialer scriva da solo.
 *
 * NIENTE SQUADRE QUI DENTRO: si esce divisi per CATEGORIA PRODOTTO, che e' il
 * codice che le proprieta' di HubSpot gia' usano e che le pagine squadre hanno
 * gia' in `squadre.json`. Cosi' questa funzione non sa chi stia in che
 * squadra - non e' affar suo - e il giorno che qualcuno popola
 * `categoria_mbe_sales` la squadra Sales Skills si accende senza che qui
 * cambi una riga. Un contatto che e' A per REM e B per MBE Marketing conta in
 * tutte e due, ed e' giusto: ogni squadra chiede dei propri lead.
 *
 * IL GIORNO E' QUELLO DELLA CHIAMATA, non dell'assegnazione: "Oggi" deve
 * rispondere a "le chiamate fatte oggi quanto hanno aspettato". Con l'altra
 * scelta il numero di oggi resterebbe vuoto fino a domani.
 *
 * DUE PEZZI, NON UNA MEDIA: minuti sommati e casi contati, come fa gia'
 * `latenzaMinuti`/`latenzaGiorni`. La media si fa alla fine, sul periodo che
 * si guarda, e cosi' la settimana non e' la media delle medie dei giorni - un
 * giorno con due chiamate peserebbe come un giorno con quaranta.
 */

const HUBSPOT = "https://api.hubapi.com";

/** Categoria prodotto -> la proprieta' del contatto che ne porta la serie. */
export const PROPRIETA_CATEGORIA: Record<string, string> = {
  "REM": "categoria_rem",
  "MBE SALES": "categoria_mbe_sales",
  "MBE MKTG": "categoria_mbe_mktg",
  "MBE MNGT": "categoria_mbe_mngt",
  "DIV COACH": "categoria_div_coach",
  "ICMD": "categoria_icmd",
  "MEP": "categoria_mep"
};

/**
 * Per una categoria: i minuti di attesa, uno per uno, serie per serie.
 *
 * NON DUE SOMME MA L'ELENCO. Con somma e conteggio si fa la media e basta;
 * con i valori si fa anche la MEDIANA, e qui serve: il 28 novembre 2026 la
 * serie A di REM aveva media 14h33 e mediana 1h23, perche' una manciata di
 * lead chiamati dopo giorni tira su la media di dieci volte. Mandare i numeri
 * invece delle somme costa qualche kilobyte e lascia la scelta alla pagina,
 * senza dover rifare la raccolta il giorno che si cambia idea.
 *
 * I minuti sono interi: il secondo non lo guarda nessuno.
 */
export type SerieLatenza = { a: number[]; b: number[] };
/** categoria -> i due pezzi. */
export type LatenzaSerie = Record<string, SerieLatenza>;
/** giorno -> id del proprietario -> categoria -> i due pezzi. */
export type LatenzaPerGiorno = Record<string, Record<string, LatenzaSerie>>;

/**
 * QUANTO INDIETRO SI GUARDA PER L'ASSEGNAZIONE. La finestra chiesta riguarda
 * le CHIAMATE; un lead chiamato oggi puo' essere stato assegnato prima, e
 * senza questo margine la sua attesa non si potrebbe calcolare. Novanta
 * giorni: oltre, l'attesa e' talmente lunga che non descrive piu' come si
 * lavora, e allargare costa solo lettura.
 */
const MARGINE_GIORNI = 90;

/**
 * SOLO I LEAD CONVERTITI, NON QUELLI PASSATI DI MANO.
 *
 * `hubspot_owner_assigneddate` si riscrive ogni volta che un contatto cambia
 * proprietario, anche quando il contatto e' vecchio di due anni e nessuno ha
 * fatto niente di nuovo. Senza distinguere, il riquadro misurava soprattutto
 * ricicli: il 30 novembre 2026, su 218 attese di una settimana, 86 erano
 * passaggi di mano - ed erano loro a fare le code assurde, perche' l'orologio
 * riparte da zero su un contatto che aveva gia' una storia. Il peggiore era
 * un lead a 43 giorni; tolti i ricicli, il peggiore di quella squadra scende
 * a 1 giorno e 5 ore.
 *
 * LA REGOLA, decisa da Angelo il 1 dicembre 2026: entra solo il contatto la
 * cui assegnazione cade entro un giorno dalla sua ultima conversione. Vicine
 * vuol dire che il lead e' stato assegnato PERCHE' si e' convertito - e allora
 * contare quanto ci si mette a chiamarlo ha senso - anche se il contatto
 * esisteva da prima. Lontane vuol dire che e' stato solo spostato.
 *
 * SI GUARDA LA CONVERSIONE E NON LA NASCITA DEL CONTATTO. Un contatto di due
 * anni fa che oggi compila un modulo e' un lead fresco: tagliando sulla data
 * di creazione sarebbero rimasti 20 casi su 218, un riquadro vuoto. Tagliando
 * sulla conversione ne restano 132.
 *
 * IL VALORE ASSOLUTO E' VOLUTO: ci sono contatti assegnati poco PRIMA che la
 * conversione venga registrata, e sono lead freschi come gli altri.
 */
const VICINO_ALLA_CONVERSIONE_MIN = 24 * 60;

/**
 * L'ATTESA SI CONTA IN ORE DI LAVORO, NON A OROLOGIO.
 *
 * Un lead assegnato alle 19:40 e chiamato alle 9:10 del mattino dopo ha
 * aspettato tredici ore e mezza a orologio, ma nessuno e' stato lento: in
 * mezzo non c'era nessuno da chiamare. Contando solo le ore aperte quella
 * stessa attesa diventa venti minuti, che e' quello che e' successo davvero.
 *
 * LE ORE VENGONO DAI DATI, non da un contratto: nella settimana del 24-30
 * novembre 2026 la prima chiamata della giornata e' delle 9 e dopo le 19 ne
 * restano poche. Si lavora anche di sabato (16 chiamate) e un po' di domenica
 * (7), quindi la finestra vale tutti i giorni: togliere la domenica farebbe
 * sparire attese vere invece di scontarle.
 *
 * COSA CAMBIA, misurato sulla stessa settimana: la media scende da 13h29 a
 * 6h55 e la mediana non si muove (1h27 -> 1h22). E' la prova che il lavoro
 * normale sta gia' dentro l'orario, e che a cambiare sono solo i casi che
 * attraversano una notte - quelli che gonfiavano la media senza che nessuno
 * avesse sbagliato niente.
 *
 * Scelta di Angelo, 1 dicembre 2026.
 */
const APRE = 9;
const CHIUDE = 20;

/**
 * LA DOMENICA NON CONTA, A MENO CHE NON SI SIA LAVORATO.
 *
 * Di domenica non si lavora, e un lead che arriva il sabato sera e viene
 * chiamato il lunedi' mattina non e' stato trascurato: in mezzo non c'era
 * nessuno. Contare quelle ore gonfiava le attese di chi riceve lead nel fine
 * settimana.
 *
 * MA TOGLIERE LA DOMENICA SEMPRE CREAVA IL DANNO OPPOSTO: nella settimana
 * del 24-30 novembre 2026 sette chiamate sono state fatte di domenica, e
 * quattro di quei lead erano anche stati assegnati quel giorno. Con la
 * domenica esclusa risultavano attesi ZERO MINUTI - un premio a chi ha
 * lavorato, che faceva sembrare istantaneo un lead chiamato dopo tre ore e
 * mezza. Le attese a zero passavano da 11 a 15.
 *
 * LA REGOLA TIENE LE DUE COSE: la domenica si salta, tranne quella in cui la
 * chiamata e' arrivata. Chi aspetta il lunedi' non paga il fine settimana;
 * chi chiama di domenica viene contato per quello che ha fatto. Sulla stessa
 * settimana la media scende da 6h55 a 6h15, la mediana non si muove e gli
 * zeri restano 11.
 *
 * IL SABATO INVECE CONTA: sedici chiamate su centotrentadue, e' una giornata
 * di lavoro come le altre.
 *
 * Scelta di Angelo, 1 dicembre 2026.
 */
const domenica = (giorno: string): boolean =>
  new Date(giorno + "T12:00:00Z").getUTCDay() === 0;

/** Quanto Roma e' avanti su UTC in quell'istante, in millisecondi. */
function scartoRoma(t: number): number {
  const d = new Date(t);
  return new Date(d.toLocaleString("en-US", { timeZone: "Europe/Rome" })).getTime()
    - new Date(d.toLocaleString("en-US", { timeZone: "UTC" })).getTime();
}

/**
 * Apertura e chiusura di un giorno, come istanti.
 *
 * LO SCARTO SI PRENDE A MEZZOGIORNO, non alle 9: i cambi di ora legale
 * avvengono di notte, e un'ora presa a cavallo del cambio darebbe una
 * finestra spostata di sessanta minuti due volte l'anno.
 */
function finestraDiLavoro(giorno: string): [number, number] {
  const scarto = scartoRoma(Date.parse(`${giorno}T12:00:00Z`));
  const alle = (h: number) => Date.parse(`${giorno}T${String(h).padStart(2, "0")}:00:00Z`) - scarto;
  return [alle(APRE), alle(CHIUDE)];
}

const giornoDopo = (g: string): string => {
  const d = new Date(g + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
};

/** I minuti aperti fra due istanti. */
function minutiDiLavoro(da: number, a: number): number {
  if (a <= da) return 0;
  let tot = 0;
  let g = giornoRoma(da);
  const ultimo = giornoRoma(a);
  // Il tetto e' il margine piu' la finestra: oltre non si va per costruzione,
  // e un giro senza fine su una data storta e' peggio di un numero mancante.
  for (let giro = 0; giro < 400 && g <= ultimo; giro++) {
    // `g !== ultimo` e' la domenica non lavorata: quella della chiamata resta.
    if (domenica(g) && g !== ultimo) {
      g = giornoDopo(g);
      continue;
    }
    const [apre, chiude] = finestraDiLavoro(g);
    const inizio = Math.max(da, apre);
    const fine = Math.min(a, chiude);
    if (fine > inizio) tot += (fine - inizio) / 60000;
    g = giornoDopo(g);
  }
  return Math.round(tot);
}

const giorniPrima = (g: string, n: number): string => {
  const d = new Date(g + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
};

/** Il giorno italiano di un istante, che e' come la pagina conta i giorni. */
const giornoRoma = (t: number): string =>
  new Date(t).toLocaleDateString("en-CA", { timeZone: "Europe/Rome" });

const attesa = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * QUANTE RICHIESTE INSIEME. HubSpot conta in finestre di dieci secondi e
 * accetta una decina di richieste al secondo: quattro alla volta stanno
 * larghe, e `aHubSpot` sa comunque rimediare a un 429.
 *
 * Perche' non di piu': il guadagno si appiattisce (il passo lungo diventa la
 * ricerca piu' grossa, che resta in fila per forza) e il rischio di prendersi
 * un muro di 429 cresce. Quattro e' il punto dove il giro smette di essere il
 * collo di bottiglia senza dare fastidio al resto della Dashboard, che usa
 * lo stesso token.
 */
const INSIEME = 4;

/** Una lista a fette da `quante`. */
function aFette<T>(roba: T[], quante: number): T[][] {
  const fuori: T[][] = [];
  for (let i = 0; i < roba.length; i += quante) fuori.push(roba.slice(i, i + quante));
  return fuori;
}

/** Le fette, quattro alla volta invece che una per volta. */
async function aGruppi<T>(fette: T[][], fai: (fetta: T[]) => Promise<void>): Promise<void> {
  for (let i = 0; i < fette.length; i += INSIEME) {
    await Promise.all(fette.slice(i, i + INSIEME).map(fai));
  }
}

async function aHubSpot<T>(token: string, percorso: string, corpo: unknown): Promise<T> {
  for (let tentativo = 0; ; tentativo++) {
    const r = await fetch(`${HUBSPOT}${percorso}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(corpo)
    });
    if (r.status === 429 && tentativo < 4) {
      // HubSpot conta le richieste in finestre di dieci secondi: si aspetta e
      // si riprova, invece di perdere tutta la finestra per una raffica.
      await attesa(1000 * (tentativo + 1));
      continue;
    }
    const d = (await r.json().catch(() => ({}))) as Record<string, unknown>;
    if (!r.ok) throw new Error(`HTTP ${r.status} ${JSON.stringify(d).slice(0, 200)}`);
    return d as T;
  }
}

type Contatto = { id: string; properties: Record<string, string | null> };

export async function latenzaPerSerie(
  token: string,
  da: string,
  a: string,
  racconta: (riga: string) => void = () => {}
): Promise<LatenzaPerGiorno> {
  const campi = Object.values(PROPRIETA_CATEGORIA);
  const dalla = giorniPrima(da, MARGINE_GIORNI);

  // 1. I CONTATTI CHE HANNO UNA SERIE. Sono pochi - qualche migliaio - e
  //    partire da loro invece che dalle chiamate (venticinquemila in un mese)
  //    e' quello che rende il conto sostenibile.
  //    LE SETTE RICERCHE PARTONO INSIEME. Una per proprieta': in fila erano
  //    una ottantina di pagine una dopo l'altra, e il giro ci metteva un
  //    minuto e mezzo ANCHE QUANDO LA FINESTRA ERA DI DUE GIORNI - il costo
  //    non sta nei giorni chiesti ma nei novanta giorni di margine, che sono
  //    sempre quelli. Le pagine dentro una stessa proprieta' restano in fila,
  //    perche' il cursore della pagina dopo lo da' quella prima: il passo
  //    lungo diventa quindi la categoria piu' grossa, non la somma di tutte.
  const mucchi = await Promise.all(campi.map(async (prop) => {
    const trovati: Contatto[] = [];
    let dopo: string | undefined;
    for (let giro = 0; giro < 60; giro++) {
      const d = await aHubSpot<{ results?: Contatto[]; paging?: { next?: { after: string } } }>(
        token,
        "/crm/v3/objects/contacts/search",
        {
          filterGroups: [
            {
              filters: [
                { propertyName: prop, operator: "IN", values: ["A", "B"] },
                { propertyName: "hubspot_owner_assigneddate", operator: "GTE", value: dalla }
              ]
            }
          ],
          properties: [...campi, "hubspot_owner_assigneddate", "hubspot_owner_id",
            "recent_conversion_date"],
          limit: 100,
          ...(dopo ? { after: dopo } : {})
        }
      );
      trovati.push(...(d.results ?? []));
      dopo = d.paging?.next?.after;
      if (!dopo) break;
    }
    return trovati;
  }));
  // Lo stesso contatto puo' avere una serie in piu' categorie: si tiene una
  // volta sola, e poi conta in tutte quelle dove ha una A o una B.
  const unaVolta = new Map<string, Contatto>();
  for (const mucchio of mucchi) for (const c of mucchio) unaVolta.set(c.id, c);
  const elenco = [...unaVolta.values()];
  racconta(`[latenza serie] contatti con una serie, assegnati dal ${dalla}: ${elenco.length}`);
  if (!elenco.length) return {};

  // 2. LE CHIAMATE ATTACCATE A QUEI CONTATTI.
  const chiamateDi = new Map<string, string[]>();
  const tutte = new Set<string>();
  await aGruppi(aFette(elenco, 100), async (fetta) => {
    const d = await aHubSpot<{
      results?: { from: { id: string }; to?: { toObjectId: number }[] }[];
    }>(token, "/crm/v4/associations/contacts/calls/batch/read", {
      inputs: fetta.map((c) => ({ id: c.id }))
    });
    for (const r of d.results ?? []) {
      const ids = (r.to ?? []).map((x) => String(x.toObjectId));
      chiamateDi.set(String(r.from.id), ids);
      for (const x of ids) tutte.add(x);
    }
  });

  // 3. QUANDO SONO STATE, E SE SONO STATE DAVVERO.
  const quando = new Map<string, { t: number; vale: boolean; chi: string | null }>();
  const elencoChiamate = [...tutte];
  await aGruppi(aFette(elencoChiamate, 100), async (fetta) => {
    const d = await aHubSpot<{
      results?: { id: string; properties: Record<string, string | null> }[];
    }>(token, "/crm/v3/objects/calls/batch/read", {
      inputs: fetta.map((id) => ({ id })),
      properties: ["hs_timestamp", "hs_call_status", "hubspot_owner_id",
        "hs_call_disposition"]
    });
    for (const c of d.results ?? []) {
      const q = c.properties?.hs_timestamp;
      if (!q) continue;
      quando.set(String(c.id), {
        t: new Date(q).getTime(),
        // Vedi il commento in testa: conta anche una QUEUED con un esito.
        vale: c.properties?.hs_call_status === "COMPLETED"
          || Boolean(c.properties?.hs_call_disposition),
        chi: c.properties?.hubspot_owner_id ? String(c.properties.hubspot_owner_id) : null
      });
    }
  });
  racconta(`[latenza serie] chiamate lette: ${quando.size}`);

  // 4. LA PRIMA CHIAMATA DOPO L'ASSEGNAZIONE, messa sul giorno in cui e'
  //    avvenuta e sul proprietario del contatto.
  const fuori: LatenzaPerGiorno = {};
  let contate = 0;
  let scartati = 0;
  for (const c of elenco) {
    const assegnato = c.properties.hubspot_owner_assigneddate;
    const proprietario = c.properties.hubspot_owner_id;
    if (!assegnato || !proprietario) continue;
    const ass = new Date(assegnato).getTime();

    // PASSAGGIO DI MANO: fuori. Vedi `VICINO_ALLA_CONVERSIONE_MIN`.
    const convertito = c.properties.recent_conversion_date;
    if (!convertito) { scartati += 1; continue; }
    if (Math.abs(ass - new Date(convertito).getTime()) / 60000 > VICINO_ALLA_CONVERSIONE_MIN) {
      scartati += 1;
      continue;
    }

    let prima: number | null = null;
    for (const id of chiamateDi.get(c.id) ?? []) {
      const ch = quando.get(id);
      if (!ch || !ch.vale || ch.t < ass) continue;
      // E DEVE AVERLA FATTA LUI. Un lead che cambia mano porta con se' le
      // chiamate di chi l'aveva prima: senza questo controllo l'attesa del
      // proprietario nuovo si misurava sulla telefonata di un collega. Il 28
      // novembre 2026 capitava a 14 lead su 132, e l'autore c'e' sempre - su
      // 14.541 chiamate lette, due sole non l'avevano.
      if (ch.chi !== proprietario) continue;
      if (prima === null || ch.t < prima) prima = ch.t;
    }
    if (prima === null) continue;

    const giorno = giornoRoma(prima);
    if (giorno < da || giorno > a) continue;
    const minuti = minutiDiLavoro(ass, prima);

    for (const [categoria, prop] of Object.entries(PROPRIETA_CATEGORIA)) {
      const serie = c.properties[prop];
      if (serie !== "A" && serie !== "B") continue;
      const perGiorno = fuori[giorno] ?? (fuori[giorno] = {});
      const perPersona = perGiorno[proprietario] ?? (perGiorno[proprietario] = {});
      const v = perPersona[categoria] ?? (perPersona[categoria] = { a: [], b: [] });
      if (serie === "A") v.a.push(minuti);
      else v.b.push(minuti);
      contate += 1;
    }
  }
  racconta(`[latenza serie] prime chiamate dentro la finestra: ${contate}`
    + `, contatti scartati perche' passati di mano: ${scartati}`);
  return fuori;
}
