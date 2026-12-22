import { NextResponse, type NextRequest } from "next/server";
import { AUTH_COOKIE, apreLeApiRidotte, livelloDaCookie, paginaDelLivello } from "@/lib/auth";

/**
 * Le rotte che le pagine sotto /pubblico interrogano, e SOLO IN LETTURA.
 *
 * Valgono per entrambi i livelli ridotti: la tabella Advisor e quella Setter
 * sono lo stesso componente e chiedono le stesse cose. Quelle aggiunte dopo
 * - setter-trattative e advisor-telefonici - restituiscono solo conteggi per
 * persona; senza, la tabella Setter perdeva no show e consulenze svolte, e
 * quella Advisor le consulenze fuori CRM e i telefonici.
 *
 * `obiettivi` risponde anche alle scritture: e' la colonna dove si digita
 * l'obiettivo del mese. Sulla pagina ridotta la cella e' gia' di sola lettura,
 * ma l'interfaccia non basta - chi conosce l'indirizzo puo' mandare una POST a
 * mano. Il controllo sul metodo e' quello che tiene davvero.
 */
const API_RIDOTTE = new Set([
  "/api/hubspot-data",
  "/api/hubspot-deals",
  "/api/hubspot-boom-options",
  "/api/obiettivi",
  "/api/setter-trattative",
  "/api/advisor-telefonici",
  // LE TRE AGGIUNTE IL 16 OTTOBRE 2026, dopo che un chatter ha aperto la sua
  // pagina e ha visto tre colonne di trattini. In console c'erano tre 403:
  // queste rotte sono nate dopo l'elenco e nessuno le ha aggiunte.
  //
  // NON SONO SOLO IL GRAFICO. `advisor-andamento` alimenta anche la fusione
  // che mette gli appuntamenti di HubSpot al posto di quelli del foglio: senza,
  // la tabella non mostra un buco, mostra i numeri VECCHI - quelli che la
  // fusione scarta perche' considerati sbagliati - e nessuno se ne accorge.
  // E' la stessa trappola gia' vista sulla pagina pubblica degli Advisor.
  //
  // SONO TUTTE E TRE CONTEGGI PER PERSONA, in sola lettura, della stessa
  // natura di setter-trattative e advisor-telefonici qui sopra: aggiungerle
  // non apre niente che la tabella non mostri gia'.
  "/api/copilot/setter-kpi",
  "/api/advisor-andamento",
  "/api/assegnati-oggi"
]);

// Pagine e dati rispondono solo a chi ha fatto l'accesso. Senza accesso:
// - le pagine mostrano la finestra della password (/accesso), senza caricare nulla;
// - le API rispondono 401.
export async function middleware(request: NextRequest) {
  const livello = await livelloDaCookie(request.cookies.get(AUTH_COOKIE)?.value);
  if (livello === "piena") return NextResponse.next();

  const percorso = request.nextUrl.pathname;

  if (livello) {
    // Ogni password ridotta apre la SUA pagina e basta: quella degli Advisor
    // non porta ai Setter, e viceversa.
    const pagina = paginaDelLivello(livello);
    if (percorso === pagina || percorso === `${pagina}/`) return NextResponse.next();
    // Solo i livelli che hanno una tabella da riempire. Il simulatore no: i
    // suoi numeri sono dentro la pagina.
    if (apreLeApiRidotte(livello) && API_RIDOTTE.has(percorso) && request.method === "GET") {
      return NextResponse.next();
    }
    // Chi ha la password ridotta e chiede altro non e' un estraneo: e' entrato
    // e sta bussando dove non gli spetta. Un 403 lo dice; il 401 farebbe
    // ricomparire la finestra della password a chi l'ha appena inserita.
    if (percorso.startsWith("/api/")) {
      return NextResponse.json({ error: "Non consentito con questo accesso" }, { status: 403 });
    }
    return NextResponse.rewrite(new URL(pagina, request.url));
  }

  if (percorso.startsWith("/api/")) {
    return NextResponse.json({ error: "Accesso richiesto" }, { status: 401 });
  }
  return NextResponse.rewrite(new URL("/accesso", request.url));
}

export const config = {
  // Restano fuori solo i file tecnici e le funzioni che hanno già una protezione propria:
  // cron (CRON_SECRET), webhook (firma di HubSpot/Fireflies/Zoom), trascrizione (indirizzo firmato),
  // lms (il segreto condiviso con l'app di assegnazione, controllato dentro la rotta),
  // squadre (SQUADRE_SECRET, che il progetto delle pagine per squadra porta con se'
  // quando ogni mattina viene a prendersi i numeri: nessun browser la chiama mai).
  //
  // CHI AGGIUNGE QUI DENTRO TOGLIE LA PASSWORD A UN INDIRIZZO. Si fa solo per
  // chiamate fra macchine che portano un segreto loro, mai per una pagina né
  // per una rotta che il browser deve poter chiamare: lì il segreto finirebbe
  // nel codice servito, e chiunque apra gli strumenti per sviluppatori se lo
  // porterebbe via.
  //
  // `icone/` E' L'UNICA ECCEZIONE DI TIPO DIVERSO, e ha una regola sua: ci
  // stanno SOLO immagini che devono essere raggiungibili da fuori senza
  // password, perche' un servizio esterno le scarica dai propri server. La
  // prima e' l'icona del bot Slack delle assegnazioni: Slack va a prendere
  // l'immagine di `icon_url` da casa sua, e un file dietro autenticazione gli
  // risponderebbe con la pagina di login - 9 KB di HTML al posto di un PNG,
  // senza nessun errore visibile. Misurato il 10 ottobre 2026.
  //
  // DENTRO `icone/` NON VA NIENT'ALTRO. Non e' una cartella di file statici:
  // e' un elenco di cose che abbiamo deciso di pubblicare. Un'immagine messa
  // li' resta leggibile da chiunque conosca l'indirizzo, anche dopo che e'
  // stata tolta dalla pagina.
  matcher: [
    "/((?!_next/static|_next/image|favicon\\.ico|icon\\.svg|icone/|accesso|api/login|api/cron/|api/webhook/|api/trascrizione/|api/lms/|api/squadre/).*)"
  ]
};
