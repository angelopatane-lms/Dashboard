/**
 * Toglie dalla nostra tabella le trattative che su HubSpot non esistono piu'.
 *
 * Il giro notturno lo fa da solo sugli ultimi 45 giorni (vedi la rotta
 * /api/cron/campaign-conversions-incremental). Questo script serve per la
 * pulizia dell'arretrato, che la finestra del cron non raggiunge.
 *
 *   npx tsx scripts/pulisci-trattative-cancellate.ts            # prova, 45 giorni
 *   npx tsx scripts/pulisci-trattative-cancellate.ts 0          # prova, tutto lo storico
 *   npx tsx scripts/pulisci-trattative-cancellate.ts 0 --applica
 *
 * SENZA --applica NON CANCELLA NIENTE: stampa soltanto che cosa toglierebbe.
 */
import "./env";
import { rimuoviTrattativeCancellate } from "../src/lib/trattative/pulizia";
import { getDb } from "../src/lib/db";

async function main() {
  const token = process.env.HUBSPOT_PRIVATE_APP_TOKEN;
  if (!token) throw new Error("HUBSPOT_PRIVATE_APP_TOKEN non impostato");

  const giorni = Number(process.argv[2] ?? 45);
  const applica = process.argv.includes("--applica");

  console.log(
    `Controllo le trattative ${giorni > 0 ? `create negli ultimi ${giorni} giorni` : "di tutto lo storico"}` +
      `${applica ? " - CANCELLO quelle sparite" : " - prova, non cancello"}`
  );

  const esito = await rimuoviTrattativeCancellate(token, { giorni, soloProva: !applica });

  console.log(`controllate: ${esito.controllate}`);
  console.log(`sparite da HubSpot: ${esito.dealIds.length}`);
  if (esito.fermato) console.log(`FERMATO: ${esito.fermato}`);
  if (!applica && esito.dealIds.length) {
    // Che cosa portano via: serve a sapere prima se si perdono numeri che
    // qualcuno ha gia' visto in una pagina.
    const db = getDb();
    const { rows } = await db.query(
      `SELECT COUNT(*)::int AS trattative,
              COUNT(*) FILTER (WHERE svolta_ts IS NOT NULL)::int AS con_consulenza,
              COUNT(*) FILTER (WHERE vinta_ts IS NOT NULL)::int AS vinte,
              MIN(creata_ts)::date AS dalla, MAX(creata_ts)::date AS alla,
              (SELECT COUNT(*)::int FROM no_show n WHERE n.deal_id = ANY($1::bigint[])) AS no_show
         FROM trattativa WHERE deal_id = ANY($1::bigint[])`,
      [esito.dealIds.map(Number)]
    );
    console.log(rows[0]);
  }
  if (applica) console.log(`rimosse: ${esito.rimosse}`);

  await getDb().end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
