import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";

/**
 * I NUMERI DI CHI ERA A UN EVENTO DAL VIVO, una riga per edizione.
 *
 * Alimenta la vista "In Presenza" della tabella Campagne: le righe non sono
 * campagne ma etichette - "ICMD 14", "ICMD 13", "Donna Leader 1" - e sotto
 * ciascuna ci sono le persone che quell'evento l'hanno fatto davvero.
 *
 * PERCHE' NON BASTA LA CAMPAGNA. Il gruppo lo si potrebbe costruire sul nome
 * "icmd_14_presenti", che pero' vive in `id_campagna_refresh` e viene
 * riscritto ogni volta che la persona riconverte: a nove giorni dall'evento il
 * 15% l'aveva gia' perso, e guardando le edizioni vecchie ne resta meno della
 * meta'. Chi nel frattempo ha riconvertito su una campagna REM finirebbe sotto
 * REM, con i suoi incassi. La presenza invece sta su una casella che non si
 * sovrascrive, copiata su Postgres da scripts/sync-presenze-evento.ts.
 *
 * LE PERSONE NON DIPENDONO DAL PERIODO. "Presenti" e' quanta gente c'era in
 * sala: l'evento e' successo una volta, e restringerlo al mese scelto farebbe
 * sparire la riga appena si guarda indietro. Tutto il resto - telefonate,
 * appuntamenti, consulenze - e' invece dentro il periodo, come nelle altre
 * righe della tabella.
 *
 * I CONTATTI FUSI SI CONTANO UNA VOLTA SOLA: la tabella porta sia l'id
 * sopravvissuto sia quelli vecchi, perche' i fatti possono puntare ancora li',
 * ma le persone si contano risolvendo l'alias.
 */
export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

export type CampagnaPresenzaRow = {
  /** L'etichetta dell'evento: "ICMD 14", "Donna Leader 1". */
  evento: string;
  /** Quante persone c'erano, in tutto. Non dipende dal periodo. */
  presenti: number;
  chiamate: number;
  connessioni: number;
  appuntamenti: number;
  consulenze: number;
  no_show: number;
};

const QUERY = `
WITH persona AS (
  SELECT p.evento,
         COALESCE(a.nuovo_id, p.contatto_id) AS persona_id,
         p.contatto_id
    FROM presenza_evento p
    LEFT JOIN alias_contatto a ON a.vecchio_id = p.contatto_id
),
presenti AS (
  SELECT evento, COUNT(DISTINCT persona_id)::int AS n FROM persona GROUP BY 1
),
telefonate AS (
  SELECT pe.evento,
         COUNT(*)::int                             AS chiamate,
         COUNT(*) FILTER (WHERE ch.connessa)::int  AS connessioni
    FROM chiamata ch
    JOIN presenza_evento pe ON pe.contatto_id = ch.contact_id
   WHERE ch.ts >= $1::date AND ch.ts < ($2::date + INTERVAL '1 day')
   GROUP BY 1
),
svolte AS (
  SELECT pe.evento,
         COUNT(*) FILTER (
           WHERE t.svolta_ts >= $1::date AND t.svolta_ts < ($2::date + INTERVAL '1 day')
         )::int AS consulenze,
         COUNT(*) FILTER (
           WHERE t.creata_ts >= $1::date AND t.creata_ts < ($2::date + INTERVAL '1 day')
         )::int AS appuntamenti
    FROM trattativa t
    JOIN presenza_evento pe ON pe.contatto_id = t.contact_id
   WHERE (t.svolta_ts  >= $1::date AND t.svolta_ts  < ($2::date + INTERVAL '1 day'))
      OR (t.creata_ts  >= $1::date AND t.creata_ts  < ($2::date + INTERVAL '1 day'))
   GROUP BY 1
),
disertati AS (
  SELECT pe.evento, COUNT(*)::int AS n
    FROM no_show n
    JOIN trattativa td ON td.deal_id = n.deal_id
    JOIN presenza_evento pe ON pe.contatto_id = td.contact_id
   WHERE n.ts >= $1::date AND n.ts < ($2::date + INTERVAL '1 day')
   GROUP BY 1
)
SELECT pr.evento,
       pr.n                     AS presenti,
       COALESCE(te.chiamate, 0)     AS chiamate,
       COALESCE(te.connessioni, 0)  AS connessioni,
       COALESCE(sv.appuntamenti, 0) AS appuntamenti,
       COALESCE(sv.consulenze, 0)   AS consulenze,
       COALESCE(di.n, 0)            AS no_show
  FROM presenti pr
  LEFT JOIN telefonate te ON te.evento = pr.evento
  LEFT JOIN svolte     sv ON sv.evento = pr.evento
  LEFT JOIN disertati  di ON di.evento = pr.evento
 ORDER BY pr.evento
`;

export async function GET(req: NextRequest) {
  const { searchParams } = req.nextUrl;
  const from = searchParams.get("from");
  const to = searchParams.get("to");
  if (!from || !to) return NextResponse.json({ error: "Missing from or to" }, { status: 400 });

  try {
    const { rows } = await getDb().query<CampagnaPresenzaRow>(QUERY, [from, to]);
    return NextResponse.json({ rows });
  } catch (err) {
    console.error("[campagne-presenze]", err);
    return NextResponse.json({ error: "Errore nel calcolo delle presenze" }, { status: 500 });
  }
}
