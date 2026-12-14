import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { bilancioEventi, type BilancioEvento } from "@/lib/eventiBilancio";

/**
 * SPESA E CARICATO DI OGNI EVENTO DAL VIVO, sulla stessa riga.
 *
 * Alimenta le due colonne in piu' della vista "In Person": quanto e' costato
 * portare la gente all'edizione, e quanto si e' caricato al banchetto. Il
 * perche' le due cifre non possano stare nel periodo scelto dal filtro sta in
 * eventiBilancio.ts, che fa il lavoro.
 *
 * NON PRENDE IL PERIODO. Un'edizione e' successa una volta sola: la sua spesa
 * e' tutta quella delle sue campagne, il suo caricato tutto quello dei suoi
 * banchetti, rate comprese, anche quelle che arriveranno il mese prossimo.
 *
 * IN MEMORIA PER DIECI MINUTI. Fra il foglio della spesa su trenta mesi e la
 * ricerca sfogliata dei Boom ci vogliono una decina di secondi, e il risultato
 * di un'edizione chiusa non cambia da un minuto all'altro. La cache e' del
 * processo: su Vercel i processi sono piu' d'uno e ciascuno si fa la sua, che
 * va bene - serve a non rifare il giro a ogni cambio di filtro nella pagina,
 * non a tenere un archivio.
 */
export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

const DURATA_CACHE_MS = 10 * 60 * 1000;
let cache: { quando: number; righe: BilancioEvento[] } | null = null;

export async function GET() {
  const token = process.env.HUBSPOT_PRIVATE_APP_TOKEN;
  if (!token) {
    return NextResponse.json({ error: "HUBSPOT_PRIVATE_APP_TOKEN mancante" }, { status: 500 });
  }

  if (cache && Date.now() - cache.quando < DURATA_CACHE_MS) {
    return NextResponse.json({ righe: cache.righe, daCache: true });
  }

  try {
    // Gli eventi li dice la tabella delle presenze, non un elenco scritto qui:
    // quando nasce un'edizione nuova la riga compare da sola.
    const db = getDb();
    const { rows } = await db.query<{ evento: string }>(
      `SELECT DISTINCT evento FROM presenza_evento WHERE evento IS NOT NULL AND evento <> '' ORDER BY 1`
    );
    const righe = await bilancioEventi(token, rows.map((r) => r.evento));
    cache = { quando: Date.now(), righe };
    return NextResponse.json({ righe, daCache: false });
  } catch (e) {
    console.error("[eventi-bilancio]", e);
    return NextResponse.json({ error: e instanceof Error ? e.message : "errore" }, { status: 500 });
  }
}
