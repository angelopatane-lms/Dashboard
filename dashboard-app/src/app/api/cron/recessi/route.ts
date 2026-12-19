import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { chiaveNome } from "@/lib/nomi";
import { agganciaRecessi, annullaContratti, marcaRecessed, righeRecessi } from "@/lib/recessi/aggancia";
import { segnaRecessoSulFoglio } from "@/lib/recessi/foglioContratti";

/**
 * I RECESSI DEL FOGLIO DI MARY, PORTATI SU HUBSPOT OGNI NOTTE.
 *
 * PERCHE' ESISTE. La colonna Storni delle pagine squadre conta i Boom con
 * `boom_stage = recessed`, e quella casella la deve mettere una persona a
 * mano: fino all'11 novembre 2026 risultava messa su tre casi in tutta la
 * storia, mentre nel foglio di Mary i recessi erano 192 per 767.193 euro. La
 * colonna diceva zero e nessuno sapeva che fosse una bugia.
 *
 * QUELLA VOLTA LI HO SCRITTI A MANO - 110 Boom, 482.250 euro - ma una
 * passata sola non e' un flusso: il mese dopo il foglio ha righe nuove e la
 * colonna ricomincia a mentire. Questo giro li prende tutte le notti.
 *
 * SI FA MEMORIA DI QUELLO CHE SI E' GIA' GUARDATO, in `recessi_marcati`. Non
 * e' un vezzo: agganciare una riga costa una ricerca contatto piu' una
 * lettura per ogni sua trattativa, e rifare tutte e 192 le righe ogni notte
 * vorrebbe dire un migliaio di chiamate a HubSpot per scoprire che non e'
 * cambiato niente. Con la memoria, un giro normale guarda le poche righe
 * nuove e finisce in pochi secondi.
 *
 * LA CHIAVE E' NOME + IMPORTO, perche' il foglio non ha un numero di riga
 * stabile: si possono inserire righe in mezzo, e l'indice slitterebbe. Nome e
 * importo insieme identificano il recesso meglio della sua posizione.
 *
 * SI SEGNANO ANCHE LE RIGHE CHE NON SI AGGANCIANO, con `boom_id` vuoto: sono
 * 82 su 192, e senza memoria verrebbero ritentate ogni notte per sempre. Chi
 * vuole riprovarle - dopo aver corretto un nome nel foglio - lancia la rotta
 * con `?tutto=si`.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 300;

async function tabella() {
  await getDb().query(`
    CREATE TABLE IF NOT EXISTS recessi_marcati (
      chiave   text PRIMARY KEY,
      boom_id  text,
      importo  numeric,
      quando   timestamptz NOT NULL DEFAULT now()
    )
  `);
  // LE DUE COLONNE NUOVE, aggiunte il 17 dicembre 2026 insieme alla data del
  // rimborso. `completa` dice se su HubSpot non manca piu' niente per quella
  // riga; `data_foglio` ricorda la data che il foglio portava quando l'abbiamo
  // scritta, ed e' quella che fa riprovare una riga quando Mary la aggiunge o
  // la corregge - senza, una riga gia' vista non verrebbe mai piu' guardata e
  // la data arriverebbe troppo tardi per sempre.
  await getDb().query(`ALTER TABLE recessi_marcati ADD COLUMN IF NOT EXISTS completa boolean NOT NULL DEFAULT false`);
  await getDb().query(`ALTER TABLE recessi_marcati ADD COLUMN IF NOT EXISTS data_foglio text`);
}

const chiaveRiga = (nome: string, importo: number) => `${chiaveNome(nome)}|${Math.round(importo)}`;

export async function GET(req: NextRequest) {
  if (req.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ errore: "non autorizzato" }, { status: 401 });
  }
  const token = process.env.HUBSPOT_PRIVATE_APP_TOKEN;
  if (!token) return NextResponse.json({ errore: "HUBSPOT_PRIVATE_APP_TOKEN non impostata" }, { status: 500 });

  const tutto = req.nextUrl.searchParams.get("tutto") === "si";
  const prova = req.nextUrl.searchParams.get("prova") === "si";

  try {
    await tabella();
    const righe = await righeRecessi();

    const { rows } = await getDb().query<{ chiave: string; completa: boolean; data_foglio: string | null }>(
      `SELECT chiave, completa, data_foglio FROM recessi_marcati`
    );
    const viste = new Map(rows.map((r) => [r.chiave, r]));

    /**
     * Quali righe vale la pena guardare stanotte.
     *
     * Mai vista, oppure vista ma rimasta a meta', oppure - ed e' il caso che
     * questa rotta aspetta ogni notte - il foglio adesso porta una data di
     * rimborso diversa da quella che aveva quando l'abbiamo scritta. Mary sta
     * compilando quella colonna adesso: il 17 dicembre 2026 le date sono
     * passate da 91 a 146 nel giro di poche ore, e 60 righe sono ancora senza.
     */
    const daRifare = (r: { nome: string; importo: number; dataRimborso: string }) => {
      const m = viste.get(chiaveRiga(r.nome, r.importo));
      if (!m) return true;
      if (!m.completa) return true;
      return !!r.dataRimborso && r.dataRimborso !== (m.data_foglio ?? "");
    };
    const nuove = tutto ? righe : righe.filter(daRifare);

    if (!nuove.length) {
      return NextResponse.json({
        righeNelFoglio: righe.length,
        nuove: 0,
        messaggio: "niente di nuovo nel foglio"
      });
    }

    const esito = await agganciaRecessi(token, nuove);
    // NON PIU' SOLO LA FASE. Il filtro vecchio - "salta chi e' gia' a
    // recessed" - lasciava fuori per sempre i Boom marcati prima che
    // esistesse `importo_rimborsato`: il 17 dicembre 2026 erano 125, tutti
    // senza la cifra. Adesso si guarda se manca qualcosa davvero.
    const daMarcare = esito.agganciati.filter((a) => !a.completo);

    if (prova) {
      return NextResponse.json({
        prova: true,
        righeNelFoglio: righe.length,
        guardate: nuove.length,
        agganciate: esito.agganciati.length,
        daMarcare: daMarcare.length,
        euro: Math.round(daMarcare.reduce((s, a) => s + a.importoBoom, 0)),
        // Quanto finirebbe DAVVERO in `importo_rimborsato`: solo le righe a
        // cui il foglio da' una data. Coincide con `euro` finche'
        // si rimborsa per intero: quando il foglio portera' rimborsi parziali
        // agganciabili, le due cifre si separeranno ed e' giusto vederle
        // entrambe prima di scrivere.
        daRimborsare: Math.round(
          daMarcare
            .filter((a) => a.riga.dataRimborso)
            .reduce((s, a) => s + a.rimborsi.reduce((x, r) => x + r.importo, 0), 0)
        ),
        // Righe che prendono solo la fase e aspettano la data per l'importo.
        senzaData: daMarcare.filter((a) => !a.riga.dataRimborso).length,
        // Quante trattative verrebbero toccate, e quanti contratti annullati:
        // i parziali restano fuori dal secondo numero apposta.
        trattativeDaScrivere: new Set(
          esito.agganciati.filter((a) => a.trattativa && a.riga.dataRimborso).map((a) => a.trattativa!.id)
        ).size,
        contrattiDaAnnullare: new Set(
          esito.agganciati.filter((a) => a.trattativa?.tutta).map((a) => a.trattativa!.id)
        ).size,
        parzialiLasciatiStare: new Set(
          esito.agganciati.filter((a) => a.trattativa && !a.trattativa.tutta).map((a) => a.trattativa!.id)
        ).size,
        senzaContatto: esito.senzaContatto,
        senzaBoom: esito.senzaBoom,
        ambigui: esito.ambigui,
        come: esito.agganciati.map((a) => `${a.riga.nome}: ${a.come}`)
      });
    }

    // TUTTI I BOOM DI OGNI AGGANCIO, non il primo: quando la riga ha agganciato
    // sull'importo della trattativa, i Boom da marcare sono tutti i suoi.
    //
    // La mappa serve a non scrivere due volte lo stesso Boom: due righe del
    // foglio possono finire sulla stessa vendita, e un batch con l'id ripetuto
    // e' un invito a scrivere due cifre diverse sulla stessa casella.
    const perId = new Map<string, { importo: number; data: string }>();
    for (const a of daMarcare) for (const r of a.rimborsi) perId.set(r.id, { importo: r.importo, data: r.data });
    const idDaMarcare = [...perId.keys()];
    const scritti = idDaMarcare.length
      ? await marcaRecessed(token, [...perId].map(([id, v]) => ({ id, importo: v.importo, data: v.data })))
      : 0;

    /**
     * POI IL CONTRATTO E LA TRATTATIVA.
     *
     * Si parte da TUTTI gli agganci guardati stanotte, non solo da quelli a
     * cui mancava qualcosa sui Boom: la memoria del cron dice se i Boom sono a
     * posto, non se il contratto lo e'. Una riga gia' completa sui Boom puo'
     * avere il contratto ancora "Completato", ed e' esattamente il caso di
     * tutte quelle marcate prima del 19 dicembre 2026.
     *
     * Costa una ricerca ogni cento trattative, quindi la rete larga non pesa.
     */
    const fuoriDaiBoom = await annullaContratti(
      token,
      esito.agganciati
        .filter((a) => a.trattativa)
        .map((a) => ({
          id: a.trattativa!.id,
          tutta: a.trattativa!.tutta,
          rimborsato: a.trattativa!.rimborsato,
          data: a.riga.dataRimborso
        }))
    );

    /**
     * E INFINE LA COLONNA STATO DEL FOGLIO DEI CONTRATTI.
     *
     * E' il foglio che guardano le persone: un receduto che li' dentro resta
     * "Completato" e' verde come i contratti buoni. Si scrive dopo HubSpot,
     * non prima, perche' HubSpot e' la fonte e il foglio la copia.
     *
     * Se il foglio non ci lascia entrare la funzione torna `saltato` e il giro
     * prosegue: il recesso su HubSpot resta scritto, e la riga si recupera la
     * notte dopo. Non si fa morire un giro notturno per una copia.
     */
    const foglio = await segnaRecessoSulFoglio(fuoriDaiBoom.idContratti);
    if (foglio.saltato) console.warn("[cron/recessi] foglio contratti saltato:", foglio.saltato);

    // La memoria si scrive DOPO: se la scrittura su HubSpot fallisce, la
    // riga resta nuova e la notte dopo si riprova.
    const db = getDb();
    for (const a of esito.agganciati) {
      // SCRITTI ADESSO, quindi completi: fase e cifra ci sono di sicuro, e la
      // data c'e' se il foglio la portava. `data_foglio` registra proprio
      // quella, cosi' domani si riconosce se e' cambiata.
      // Solo se il batch e' andato PER INTERO: se anche un Boom non si e'
      // scritto, nessuna riga si dichiara completa e domani si rifa' tutto.
      // Dire "fatto" quando non e' fatto e' il modo di non accorgersene mai.
      const completa = a.completo || scritti === idDaMarcare.length;
      await db.query(
        `INSERT INTO recessi_marcati (chiave, boom_id, importo, completa, data_foglio) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (chiave) DO UPDATE SET boom_id = EXCLUDED.boom_id, completa = EXCLUDED.completa,
           data_foglio = EXCLUDED.data_foglio, quando = now()`,
        [
          chiaveRiga(a.riga.nome, a.riga.importo),
          a.boomId,
          a.importoBoom,
          completa,
          a.riga.dataRimborso || null
        ]
      );
    }
    // Anche quelle che non si agganciano: senza, si ritentano ogni notte.
    for (const r of nuove) {
      const k = chiaveRiga(r.nome, r.importo);
      if (esito.agganciati.some((a) => chiaveRiga(a.riga.nome, a.riga.importo) === k)) continue;
      // Si segnano come complete: su una riga che non aggancia non c'e'
      // niente da scrivere, e ritentarla ogni notte costerebbe una ricerca
      // contatto a vuoto per sempre. Chi corregge un nome nel foglio rilancia
      // la rotta con `?tutto=si`.
      await db.query(
        `INSERT INTO recessi_marcati (chiave, boom_id, importo, completa, data_foglio) VALUES ($1, NULL, $2, true, $3)
         ON CONFLICT (chiave) DO UPDATE SET completa = true, data_foglio = EXCLUDED.data_foglio, quando = now()`,
        [k, Math.round(r.importo), r.dataRimborso || null]
      );
    }

    return NextResponse.json({
      righeNelFoglio: righe.length,
      guardate: nuove.length,
      agganciate: esito.agganciati.length,
      marcate: scritti,
      boomToccati: idDaMarcare.length,
      trattativeScritte: fuoriDaiBoom.trattative,
      contrattiAnnullati: fuoriDaiBoom.contratti,
      // Trattative rese per intero che su HubSpot non hanno nessun record
      // Contratto: sono i recessi piu' vecchi dell'oggetto, e non c'e' niente
      // da annullare.
      senzaContratto: fuoriDaiBoom.senzaContratto,
      foglioContratti: foglio,
      euro: Math.round(daMarcare.reduce((s, a) => s + a.importoBoom, 0)),
      senzaContatto: esito.senzaContatto,
      senzaBoom: esito.senzaBoom,
      ambigui: esito.ambigui
    });
  } catch (e) {
    const perche = e instanceof Error ? e.message : String(e);
    console.error("[cron/recessi]", perche);
    return NextResponse.json({ errore: perche }, { status: 500 });
  }
}
