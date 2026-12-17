import { NextRequest, NextResponse } from "next/server";
import {
  allinea,
  cancella,
  daGuardare,
  decidi,
  giornoRoma,
  TETTO_CANCELLAZIONI
} from "@/lib/appuntamenti/disdette";

/**
 * OGNI SERA, LE TRATTATIVE RIMASTE SENZA APPUNTAMENTO.
 *
 * La regola sta tutta in `@/lib/appuntamenti/disdette`. Qui c'e' solo
 * l'orchestrazione: si guardano le trattative in "Da Svolgere" con il giorno
 * ancora da venire, chi ha perso la riunione si cancella, chi ce l'ha a
 * un'altra ora si allinea.
 *
 * PERCHE' LA SERA TARDI. La regola distingue "il giorno e' ancora da venire"
 * da "il giorno e' oggi", e di oggi non si tocca niente: piu' il giro e'
 * tardi, meno disdette restano fuori dalla giornata in cui sono avvenute.
 *
 * L'ORARIO E' 21:50 UTC E NON 22:50. I cron di Vercel vanno in UTC e l'ora
 * legale sposta Roma di sessanta minuti: alle 22:50 UTC d'estate a Roma e'
 * gia' mezzanotte e cinquanta del giorno DOPO, e il giro considererebbe
 * "passata" una giornata appena finita, cioe' smetterebbe di proteggerla.
 * Alle 21:50 UTC sono le 22:50 d'inverno e le 23:50 d'estate: sempre dentro
 * la giornata giusta.
 *
 * `?prova=si` dice cosa farebbe senza fare niente.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(req: NextRequest) {
  if (req.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ errore: "non autorizzato" }, { status: 401 });
  }
  const token = process.env.HUBSPOT_PRIVATE_APP_TOKEN;
  if (!token) return NextResponse.json({ errore: "HUBSPOT_PRIVATE_APP_TOKEN non impostata" }, { status: 500 });

  const prova = req.nextUrl.searchParams.get("prova") === "si";

  try {
    const trattative = await daGuardare(token);
    const esito = await decidi(token, trattative);

    const daCancellare = esito.mosse.filter((m) => m.tipo === "cancella");
    const daAllineare = esito.mosse.filter((m) => m.tipo === "allinea");

    const racconto = esito.mosse.map((m) =>
      m.tipo === "cancella"
        ? `cancella · ${m.trattativa.nome} · ${giornoRoma(m.trattativa.appuntamento)}`
        : `allinea · ${m.trattativa.nome} · da ${giornoRoma(m.trattativa.appuntamento)} a ${giornoRoma(m.a)}`
    );

    if (prova) {
      return NextResponse.json({
        prova: true,
        guardate: esito.guardate,
        daCancellare: daCancellare.length,
        daAllineare: daAllineare.length,
        illeggibili: esito.illeggibili,
        tettoSuperato: esito.tettoSuperato,
        mosse: racconto
      });
    }

    // IL TETTO NON SI SFORA NEMMENO DI UNA. Se le cancellazioni proposte sono
    // troppe non e' una serata storta, e' un guasto: si allinea quel che si
    // puo' e le cancellazioni aspettano una persona.
    if (esito.tettoSuperato) {
      console.error(
        `[disdette] ${daCancellare.length} cancellazioni proposte, piu' del tetto di ${TETTO_CANCELLAZIONI}: non ne faccio nessuna`
      );
    }

    let cancellate = 0;
    if (!esito.tettoSuperato) {
      for (const m of daCancellare) {
        if (m.tipo !== "cancella") continue;
        const fatto = await cancella(token, m.trattativa.id);
        if (fatto) {
          cancellate++;
          // SI LASCIA TRACCIA DI OGNI CANCELLAZIONE: una trattativa che
          // sparisce di notte senza che da nessuna parte sia scritto perche'
          // e' il genere di cosa che fra sei mesi nessuno sa spiegare.
          console.info(
            `[disdette] cancellata ${m.trattativa.id} · ${m.trattativa.nome} · appuntamento ${giornoRoma(
              m.trattativa.appuntamento
            )} · advisor ${m.trattativa.advisor}: nessuna riunione futura`
          );
        } else {
          console.error(`[disdette] non sono riuscito a cancellare ${m.trattativa.id} · ${m.trattativa.nome}`);
        }
      }
    }

    let allineate = 0;
    for (const m of daAllineare) {
      if (m.tipo !== "allinea") continue;
      const fatto = await allinea(token, m.trattativa.id, m.a);
      if (fatto) {
        allineate++;
        console.info(
          `[disdette] allineata ${m.trattativa.id} · ${m.trattativa.nome} · da ${giornoRoma(
            m.trattativa.appuntamento
          )} a ${giornoRoma(m.a)}`
        );
      } else {
        console.error(`[disdette] non sono riuscito ad allineare ${m.trattativa.id} · ${m.trattativa.nome}`);
      }
    }

    return NextResponse.json({
      guardate: esito.guardate,
      cancellate,
      allineate,
      illeggibili: esito.illeggibili,
      tettoSuperato: esito.tettoSuperato,
      mosse: racconto
    });
  } catch (e) {
    const messaggio = e instanceof Error ? e.message : String(e);
    console.error("[disdette] giro fallito:", messaggio);
    return NextResponse.json({ errore: messaggio }, { status: 500 });
  }
}
