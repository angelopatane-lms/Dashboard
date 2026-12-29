import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "crypto";
import { leggiAudio } from "@/lib/fireflies";
import { gettoneAudio } from "@/lib/gettoneTrascrizione";

/**
 * NESSUNA RISPOSTA MEMORIZZATA. Qui conta il doppio: la risposta e' un rimando
 * a un indirizzo firmato che scade in pochi giorni, e servirne una copia vecchia
 * vorrebbe dire mandare la persona su un indirizzo gia' morto.
 */
export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const maxDuration = 60;

/**
 * La registrazione di una consulenza, chiesta nel momento in cui si clicca.
 *
 * IL PROBLEMA CHE CHIUDE. Sul contatto finiva l'indirizzo che Fireflies firma
 * per il suo CDN, con dentro una scadenza sua. Misurato il 29 dicembre 2026: i
 * tre collegamenti piu' recenti erano scaduti l'8 e il 13 novembre e il 18
 * dicembre, e quello che Fireflies dava in quel momento scadeva il 1 gennaio,
 * tre giorni dopo. Su piu' di duemila contatti c'era quindi un collegamento che
 * sembrava buono e non apriva piu' niente.
 *
 * COME FUNZIONA ADESSO. Sul contatto va un indirizzo nostro, che non contiene
 * nessuna firma di Fireflies: l'indirizzo vero lo chiediamo qui, quando
 * qualcuno clicca, e rispondiamo con un rimando. Chi clicca sta dicendo che
 * vuole ascoltare adesso, ed e' l'unico momento in cui serve un indirizzo
 * valido - per questo non c'e' nessun giro notturno che rinfresca niente: il
 * valore sul contatto e' sempre lo stesso, quindi si scrive una volta sola e
 * poi nessuno lo tocca piu'.
 *
 * E LE ANALISI RESTANO. Il riassunto e la trascrizione vengono prodotti quando
 * la consulenza finisce, con l'audio ancora fresco, e si conservano da soli:
 * restano consultabili anche dopo, quando la registrazione non c'e' piu'.
 *
 * LA SCADENZA LA DECIDIAMO NOI. Viaggia dentro l'indirizzo ed e' firmata
 * insieme all'identificativo, quindi non si puo' spostare in avanti a mano.
 * Novanta giorni dalla consulenza, come l'impostazione ascolto_giorni del
 * software di Net2scale: scaduti quelli rispondiamo che non e' piu'
 * disponibile, invece di mandare la persona su un errore del CDN che non dice
 * niente.
 */
export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  const segreto = process.env.FIREFLIES_WEBHOOK_SECRET;
  const chiave = process.env.FIREFLIES_API_KEY;
  if (!segreto || !chiave) {
    return NextResponse.json({ error: "non configurato" }, { status: 500 });
  }

  const id = String(params.id ?? "").replace(/\.(mp3|m4a)$/i, "");
  // La forma dell'identificativo si controlla prima di usarlo: un percorso
  // qualunque diventerebbe una chiamata a Fireflies fatta per conto di chi
  // bussa.
  if (!/^[0-9A-Z]{20,32}$/.test(id)) {
    return NextResponse.json({ error: "identificativo non valido" }, { status: 400 });
  }

  const fino = String(req.nextUrl.searchParams.get("f") ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fino)) {
    return NextResponse.json({ error: "scadenza non valida" }, { status: 400 });
  }

  const atteso = gettoneAudio(id, fino, segreto);
  const dato = req.nextUrl.searchParams.get("t") ?? "";
  const a = Buffer.from(dato);
  const b = Buffer.from(atteso);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return NextResponse.json({ error: "non autorizzato" }, { status: 401 });
  }

  // SI CONFRONTANO I GIORNI, NON GLI ISTANTI: la scadenza e' un giorno, e il
  // giorno in cui scade va ancora bene fino a sera.
  if (new Date().toISOString().slice(0, 10) > fino) {
    return new NextResponse(
      `La registrazione di questa consulenza non e' piu' disponibile: restava ascoltabile fino al ${fino.split("-").reverse().join("/")}. ` +
        "La trascrizione e il riassunto restano consultabili sulla scheda del contatto.",
      { status: 410, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } }
    );
  }

  try {
    const indirizzo = await leggiAudio(chiave, id);
    if (!indirizzo) {
      return NextResponse.json({ error: "registrazione non trovata" }, { status: 404 });
    }
    // UN RIMANDO, NON IL FILE. Una consulenza da un'ora pesa decine di
    // megabyte: farla passare di qui vorrebbe dire scaricarla e rimandarla, con
    // il tempo massimo della funzione addosso. Il rimando la fa prendere
    // direttamente dal CDN, che e' il mestiere suo.
    return NextResponse.redirect(indirizzo, {
      status: 302,
      headers: { "Cache-Control": "no-store" }
    });
  } catch (e) {
    console.error("[audio]", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "registrazione non raggiungibile" }, { status: 502 });
  }
}
