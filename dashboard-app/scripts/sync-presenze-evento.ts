// PORTA SU POSTGRES CHI ERA A UN EVENTO DAL VIVO.
//
// Legge la proprieta' contatto `presenza_eventi_dal_vivo` - le caselle "ICMD
// 14", "Donna Leader 1", ... - e rifa' la tabella `presenza_evento`, che e'
// quello che la Dashboard interroga per la vista "In Presenza".
//
// LA FONTE RESTA HUBSPOT. Qui c'e' una copia, rifatta da zero a ogni giro:
// l'elenco dei marcati si ottiene con una ricerca paginata (6.415 contatti
// sono 65 chiamate) e a ogni apertura di pagina non si puo' fare.
//
// PERCHE' NON BASTA IL NOME DELLA CAMPAGNA. `id_campagna_refresh` viene
// riscritto in continuazione: un presente che intanto ha riconvertito su una
// campagna REM finirebbe sotto REM, e la riga dell'evento perderebbe lui e i
// suoi incassi. La casella invece non si sovrascrive.
//
// I CONTATTI FUSI SI SEGUONO. HubSpot restituisce la scheda sopravvissuta con
// il suo id; le tabelle dei fatti - chiamate, trattative, incassi - possono
// pero' puntare ancora alla scheda vecchia, quindi si scrive anche l'id
// precedente, pescandolo da `alias_contatto`.
//
// Uso: npx tsx scripts/sync-presenze-evento.ts

import { richiedi } from "./env";
import { Client } from "pg";

const H = "https://api.hubapi.com";
const PROP = "presenza_eventi_dal_vivo";

async function cerca(token: string, body: object): Promise<any> {
  for (let t = 1; t <= 5; t++) {
    const r = await fetch(`${H}/crm/v3/objects/contacts/search`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });
    if (r.ok) return r.json();
    if (r.status !== 429 && r.status !== 502 && r.status !== 503) {
      throw new Error(`HTTP ${r.status}: ${(await r.text()).slice(0, 300)}`);
    }
    await new Promise((x) => setTimeout(x, 1500 * t));
  }
  throw new Error("troppi tentativi");
}

async function main() {
  const token = richiedi("HUBSPOT_PRIVATE_APP_TOKEN");
  const coppie: Array<[string, string]> = [];
  let after: string | undefined;
  do {
    const d = await cerca(token, {
      filterGroups: [{ filters: [{ propertyName: PROP, operator: "HAS_PROPERTY" }] }],
      properties: [PROP],
      sorts: [{ propertyName: "hs_object_id", direction: "ASCENDING" }],
      limit: 100,
      ...(after ? { after } : {})
    });
    for (const c of d.results ?? []) {
      const valore = String(c.properties?.[PROP] ?? "");
      for (const e of valore.split(";").map((x: string) => x.trim()).filter(Boolean)) {
        coppie.push([String(c.id), e]);
      }
    }
    after = d.paging?.next?.after;
    process.stdout.write(`\r  lette ${coppie.length} marcature`);
  } while (after);
  console.log();

  const db = new Client({ connectionString: richiedi("DATABASE_URL"), ssl: { rejectUnauthorized: false } });
  await db.connect();
  try {
    await db.query("BEGIN");
    // La copia si rifa' intera: e' piccola, e cosi' sparisce anche chi su
    // HubSpot e' stato smarcato.
    await db.query("TRUNCATE presenza_evento");
    for (let i = 0; i < coppie.length; i += 500) {
      const lotto = coppie.slice(i, i + 500);
      const valori = lotto.map((_, k) => `($${k * 2 + 1}::bigint, $${k * 2 + 2})`).join(",");
      await db.query(
        `INSERT INTO presenza_evento (contatto_id, evento) VALUES ${valori} ON CONFLICT DO NOTHING`,
        lotto.flat()
      );
    }
    const alias = await db.query(
      `INSERT INTO presenza_evento (contatto_id, evento)
       SELECT a.vecchio_id, p.evento
         FROM presenza_evento p
         JOIN alias_contatto a ON a.nuovo_id = p.contatto_id
       ON CONFLICT DO NOTHING`
    );
    await db.query("COMMIT");

    const { rows } = await db.query<{ evento: string; n: string }>(
      `SELECT evento, COUNT(*) AS n FROM presenza_evento GROUP BY 1 ORDER BY 1`
    );
    console.log(`Scritte ${coppie.length} marcature, piu' ${alias.rowCount} schede vecchie di contatti fusi.`);
    for (const r of rows) console.log(`  ${r.evento}\t${r.n}`);
  } catch (e) {
    await db.query("ROLLBACK");
    throw e;
  } finally {
    await db.end();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
