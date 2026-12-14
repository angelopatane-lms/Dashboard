import { NextRequest, NextResponse } from "next/server";
import { eseguiSync } from "@/lib/campaignConversions/sync";
import { sincronizzaTrattative } from "@/lib/trattative/sync";
import { rimuoviTrattativeCancellate } from "@/lib/trattative/pulizia";
import { sincronizzaChiamate } from "@/lib/chiamate/sync";
import { sincronizzaProprietari } from "@/lib/proprietari";

/**
 * NESSUNA RISPOSTA MEMORIZZATA.
 *
 * Next.js conserva le risposte delle chiamate in uscita in .next/cache e le
 * riusa. Su dati di un CRM che cambia in continuazione questo significa
 * mostrare il passato senza dirlo: misurato il 16 settembre, il proprietario di
 * una trattativa cambiato alle 06:24 continuava a risultare quello vecchio
 * venticinque minuti dopo, in locale e in produzione, e la card dell'agenda
 * restava nella colonna della persona sbagliata. La stessa richiesta fatta da
 * uno script fuori da Next dava subito il valore nuovo, e svuotando la cache la
 * rotta si allineava all-istante.
 *
 * Non scade in modo prevedibile e non lascia traccia: l-unico segnale era
 * hs_lastmodifieddate fermo al giorno prima dentro la risposta. Meglio pagare
 * ogni volta la chiamata che servire un dato vecchio senza accorgersene.
 */
export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const maxDuration = 60;

// Giro orario: aggiorna le tre sorgenti che alimentano la pagina Campagne.
//
//   conversioni -> Lead Generati e Lead Unici
//   trattative  -> Consulenze
//   chiamate    -> Chiamate e Connessioni
//   proprietari -> il nome dietro l'id del setter
//
// L'anagrafica dei proprietari cambia una volta al mese, non ogni ora: gira
// qui perche' costa dieci chiamate e sta dentro lo stesso schema di guasto
// delle altre, non perche' serva questa frequenza. Se manca, le tabelle per
// setter mostrano un id invece di un nome - e non ci si accorge del perche'.
//
// Le tre sincronizzazioni sono INDIPENDENTI di proposito: se una fallisce le
// altre devono comunque girare, altrimenti un guasto su HubSpot in un'area
// bloccherebbe tutto il resto. L'esito di ciascuna torna nella risposta, e la
// richiesta e' considerata fallita solo se falliscono tutte.
//
// Tutte ancorano la finestra all'ultima esecuzione RIUSCITA, non a "un'ora fa":
// un giro saltato viene recuperato dal successivo senza lasciare buchi.
export async function GET(req: NextRequest) {
  if (req.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const token = process.env.HUBSPOT_PRIVATE_APP_TOKEN;
  if (!token) return NextResponse.json({ error: "HUBSPOT_PRIVATE_APP_TOKEN not set" }, { status: 500 });

  // LA PULIZIA E' LA QUINTA, E STA QUI PERCHE' NESSUNA RICERCA PUO' FARLA.
  //
  // Le altre quattro chiedono a HubSpot che cosa e' cambiato; una trattativa
  // cancellata non e' cambiata, non esiste, e nessuna ricerca la nomina. Senza
  // questo passaggio la sua riga resta da noi a contare un appuntamento, una
  // consulenza o un no-show che qualcuno ha gia' tolto dal CRM. Vedi
  // src/lib/trattative/pulizia.ts.
  //
  // Gira insieme alle altre senza pestarsi i piedi: il sync riscrive solo le
  // trattative che HubSpot gli restituisce, cioe' quelle vive, e la pulizia
  // tocca solo quelle che HubSpot non riconosce piu'. I due insiemi non si
  // incontrano.
  const nomi = ["conversioni", "trattative", "chiamate", "proprietari", "pulizia"] as const;
  const esiti = await Promise.allSettled([
    eseguiSync("incrementale", token),
    sincronizzaTrattative(token, "incrementale"),
    sincronizzaChiamate(token, "incrementale"),
    sincronizzaProprietari(token).then((n) => ({ proprietari: n })),
    rimuoviTrattativeCancellate(token)
  ]);

  const risposta: Record<string, unknown> = {};
  esiti.forEach((e, i) => {
    const nome = nomi[i];
    if (e.status === "fulfilled") {
      risposta[nome] = e.value;
      if ((e.value as { troncato?: boolean }).troncato) {
        // Non e' piu' una chiamata all'intervento: il giro ha salvato il
        // segnalibro e riprende da solo. Resta un avviso perche' se compare
        // per molti giorni di fila vuol dire che l'arretrato cresce piu' in
        // fretta di quanto i giri riescano a smaltirlo.
        console.warn(`[cron/${nome}] giro fermato a meta': riprende al prossimo passaggio`);
      }
    } else {
      risposta[nome] = { errore: e.reason instanceof Error ? e.reason.message : String(e.reason) };
      console.error(`[cron/${nome}]`, e.reason);
    }
  });

  const tutteFallite = esiti.every((e) => e.status === "rejected");
  return NextResponse.json(risposta, { status: tutteFallite ? 500 : 200 });
}
