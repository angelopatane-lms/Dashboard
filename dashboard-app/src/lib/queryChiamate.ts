import {
  SQL_JOIN_BASE,
  sqlFiltroCampagna,
  sqlNomeCampagna,
  varianteUnificaNomi,
  type Variante
} from "@/lib/campagne";

/**
 * Chiamate e connessioni per campagna.
 *
 * PERCHE' STA IN lib E NON NELLA ROTTA. Fino al 19 dicembre 2026 questa query
 * viveva dentro `/api/campaign-chiamate`, perche' a leggerla era solo la
 * tabella Campagne. Da adesso la legge anche la pagina del fornitore esterno
 * del Management, che passa da `/api/squadre/campagne`: due rotte, una
 * formula. Ricopiarla avrebbe voluto dire ritrovarsi fra sei mesi con due
 * definizioni di "connessione" che non coincidono - ed e' lo stesso motivo per
 * cui la lettura della spesa Ads sta in `@/lib/spesaAds` invece che nella sua
 * rotta.
 *
 * La funzione e' arrivata qui com'era: nessuna riga di SQL e' cambiata, quindi
 * i numeri della tabella Campagne sono identici per costruzione.
 */
export type CampaignChiamateRow = {
  campagna: string;
  /** Telefonate fatte nel periodo a contatti di questa campagna. */
  chiamate: number;
  /** Di quelle, quelle con esito "Connesso": la persona ha risposto. */
  connessioni: number;
};

// La campagna e' gia' risolta in `chiamata.campagna_id` dal sync: e' quella che
// il contatto aveva AL MOMENTO della telefonata, non l'ultima in assoluto.
// Vedi src/lib/chiamate/sync.ts.
//
// Restano fuori le chiamate senza campagna (contatti chiamati da lista e
// convertiti dopo): circa lo 0,3%.
//
// NOME E VARIANTE: vedi src/lib/campagne.ts. Il valore memorizzato porta con se'
// il marcatore di assegnazione che il contatto aveva al momento della
// telefonata, quindi la vista unificata lo toglie e le altre due lo conservano.
export function costruisciQueryChiamate(variante: Variante): string {
  const nome = sqlNomeCampagna(variante);
  const filtro = sqlFiltroCampagna(variante);
  const joinBase = varianteUnificaNomi(variante) ? SQL_JOIN_BASE : "";
  return `
  SELECT ${nome} AS campagna,
         COUNT(*)::int                              AS chiamate,
         COUNT(*) FILTER (WHERE ch.connessa)::int   AS connessioni
  FROM chiamata ch
  JOIN campagna c ON c.id = ch.campagna_id
  ${joinBase}
  WHERE ch.ts >= $1::date AND ch.ts < ($2::date + INTERVAL '1 day')
    AND ${filtro}
  GROUP BY 1
  ORDER BY connessioni DESC
`;
}
