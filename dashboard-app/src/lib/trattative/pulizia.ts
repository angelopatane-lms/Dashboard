import { getDb } from "@/lib/db";

/**
 * LE TRATTATIVE CANCELLATE A MANO SU HUBSPOT RESTANO NELLA NOSTRA TABELLA.
 *
 * Il sync delle trattative lavora per ricerca: chiede a HubSpot quelle nate o
 * modificate di recente e le riscrive da noi. Una trattativa cancellata non
 * compare in nessuna ricerca - non e' modificata, non esiste - quindi la sua
 * riga resta qui per sempre e continua a contare come appuntamento fissato,
 * come consulenza svolta e come no-show.
 *
 * Successo il 14/12/2026: un doppione su Saverio Conte - due trattative della
 * stessa campagna, nate a un giorno di distanza, segnate svolte e vinte
 * entrambe la sera del 9 dicembre a 48 minuti l'una dall'altra. Tolta su
 * HubSpot insieme al contratto e al Boom, la Dashboard continuava a contarne
 * la consulenza. Misurato quel giorno: dal 1 settembre 300 trattative sparite
 * da HubSpot e ancora nella nostra tabella, 12 delle quali con una consulenza
 * e 3 anche con una vincita.
 *
 * Il rimedio e' l'unico possibile per dati che spariscono senza lasciare
 * traccia: ogni tanto si rileggono gli id che abbiamo e si cancella quello che
 * HubSpot non riconosce piu'.
 */

const HUBSPOT_API = "https://api.hubapi.com";

/** Il massimo che il batch read di HubSpot accetta in una chiamata. */
const LOTTO = 100;

/**
 * Oltre questa quota di sparite su quante ne abbiamo controllate, la pulizia
 * si ferma senza cancellare niente.
 *
 * Non e' un capriccio: la differenza fra "non esiste" e "non me l'hanno detto"
 * qui non si vede. Un token che perde il permesso sulle trattative, una
 * pipeline spostata, un cambio nell'API - e la risposta tornerebbe vuota
 * esattamente come se fossero state cancellate tutte. In un giorno normale le
 * sparite sono una manciata: se diventano una su cinque e' successo altro, e
 * cancellare sarebbe irreversibile.
 */
const QUOTA_SOSPETTA = 0.2;

/** Sotto questo numero di righe controllate la quota non si applica: su dieci
 *  righe, due sparite sono il 20% e non vogliono dire niente. */
const MINIMO_PER_QUOTA = 100;

export type EsitoPulizia = {
  /** Quante righe della nostra tabella sono state verificate su HubSpot. */
  controllate: number;
  /** Quante sono state rimosse. Zero quando la pulizia si e' fermata. */
  rimosse: number;
  /** Gli id rimossi, per poterli ritrovare nei log. */
  dealIds: string[];
  /** Valorizzato solo se la pulizia si e' fermata senza cancellare. */
  fermato?: string;
};

export type OpzioniPulizia = {
  /**
   * Quanti giorni indietro guardare, sulla data di CREAZIONE della trattativa.
   * 0 vuol dire tutte: costa una chiamata ogni cento righe, quindi va bene per
   * una pulizia a mano, non per un giro automatico.
   *
   * IL VALORE PREDEFINITO E' QUARANTACINQUE GIORNI. Un doppione lo si toglie
   * nei giorni che seguono, non l'anno dopo: quello di Saverio Conte e' stato
   * cancellato undici giorni dopo la nascita. Quarantacinque giorni sono circa
   * 1.100 righe, dodici chiamate, pochi secondi - e coprono con abbondanza il
   * tempo in cui qualcuno si accorge di un doppione.
   */
  giorni?: number;
  /** Non cancella: dice soltanto che cosa cancellerebbe. */
  soloProva?: boolean;
};

/**
 * Gli id che HubSpot riconosce ancora, fra quelli passati.
 *
 * Il batch read risponde 207 quando una parte degli id non esiste, e in quel
 * caso `results` contiene solo i vivi: la differenza fra quello che abbiamo
 * chiesto e quello che torna sono le trattative cancellate. Qualsiasi altro
 * stato e' un guasto e deve interrompere tutto, perche' una risposta vuota per
 * un errore non si distingue da una risposta vuota per cancellazione.
 */
async function vivi(token: string, ids: string[]): Promise<Set<string>> {
  const r = await fetch(`${HUBSPOT_API}/crm/v3/objects/deals/batch/read`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ properties: ["hs_object_id"], inputs: ids.map((id) => ({ id })) })
  });

  if (r.status !== 200 && r.status !== 207) {
    const testo = await r.text().catch(() => "");
    throw new Error(`batch read trattative: HTTP ${r.status} ${testo.slice(0, 200)}`);
  }

  const j = (await r.json().catch(() => ({}))) as { results?: Array<{ id: string }> };
  return new Set((j.results ?? []).map((x) => String(x.id)));
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * Cancella dalla nostra tabella le trattative che HubSpot non ha piu'.
 *
 * Si portano via anche i no-show e la cronologia delle fasi: appartengono alla
 * trattativa e senza di lei contano eventi di una pratica che non esiste.
 *
 * NON si tocca `setter_corretto`: quelle righe sono correzioni scritte da una
 * persona, e una riga orfana li' non conta niente da nessuna parte.
 */
export async function rimuoviTrattativeCancellate(
  token: string,
  opzioni: OpzioniPulizia = {}
): Promise<EsitoPulizia> {
  const giorni = opzioni.giorni ?? 45;
  const db = getDb();

  const { rows } = await db.query<{ deal_id: string }>(
    giorni > 0
      ? `SELECT deal_id FROM trattativa
          WHERE creata_ts >= now() - ($1 || ' days')::interval
          ORDER BY creata_ts`
      : `SELECT deal_id FROM trattativa ORDER BY creata_ts`,
    giorni > 0 ? [String(giorni)] : []
  );

  const esito: EsitoPulizia = { controllate: rows.length, rimosse: 0, dealIds: [] };
  if (!rows.length) return esito;

  const spariti: string[] = [];
  for (let i = 0; i < rows.length; i += LOTTO) {
    const lotto = rows.slice(i, i + LOTTO).map((x) => String(x.deal_id));
    const presenti = await vivi(token, lotto);
    for (const id of lotto) if (!presenti.has(id)) spariti.push(id);
    await sleep(120);
  }

  if (!spariti.length) return esito;

  if (rows.length >= MINIMO_PER_QUOTA && spariti.length / rows.length > QUOTA_SOSPETTA) {
    esito.fermato =
      `${spariti.length} trattative su ${rows.length} risultano cancellate: troppe per essere vere. ` +
      `Niente e' stato rimosso - controllare il token e i permessi sulle trattative.`;
    console.warn("[pulizia-trattative]", esito.fermato);
    return esito;
  }

  esito.dealIds = spariti;
  if (opzioni.soloProva) return esito;

  // TUTTO IN UNA TRANSAZIONE: o spariscono trattativa, no-show e cronologia, o
  // non sparisce niente. Una cancellazione a meta' lascerebbe no-show senza la
  // loro trattativa, che e' peggio del problema di partenza.
  //
  // Sulla stessa connessione presa dal pool, non su `db`: BEGIN e COMMIT
  // mandati come query sciolte possono finire su due connessioni diverse, e
  // allora la transazione non c'e'.
  const ids = spariti.map((x) => Number(x));
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    await client.query(`DELETE FROM no_show WHERE deal_id = ANY($1::bigint[])`, [ids]);
    await client.query(`DELETE FROM fase_storia WHERE deal_id = ANY($1::bigint[])`, [ids]);
    const { rowCount } = await client.query(`DELETE FROM trattativa WHERE deal_id = ANY($1::bigint[])`, [ids]);
    await client.query("COMMIT");
    esito.rimosse = rowCount ?? 0;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }

  // Una riga di diario: serve a capire, mesi dopo, perche' un numero e' calato.
  // Il tipo e' diverso da 'trattative' di proposito - quella riga la legge
  // /api/campagne-trattative per dire quando i dati sono stati aggiornati.
  await db.query(
    `INSERT INTO sync_log (tipo, finito_at, contatti, eventi, esito, messaggio)
     VALUES ('trattative-pulizia', now(), $1, $2, 'ok', $3)`,
    [
      esito.controllate,
      esito.rimosse,
      `Rimosse ${esito.rimosse} trattative cancellate su HubSpot (finestra ${giorni || "tutta"}): ${spariti
        .slice(0, 50)
        .join(", ")}`
    ]
  );

  console.log(`[pulizia-trattative] rimosse ${esito.rimosse} su ${esito.controllate} controllate`);
  return esito;
}
