import { NextRequest, NextResponse } from "next/server";
import { GIORNI_AUDIO, gettoneAudio, scadenzaAudio } from "@/lib/gettoneTrascrizione";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const maxDuration = 300;

/**
 * Una volta sola: rimette a posto i collegamenti audio gia' scritti.
 *
 * PERCHE' SERVE UN GIRO A PARTE. Dal 29 dicembre 2026 l'audio sul contatto e'
 * un indirizzo nostro che non scade (vedi /api/audio/[id]), ma il giro notturno
 * guarda solo gli ultimi cinque giorni: tutto quello che e' stato scritto prima
 * resta com'e', cioe' con l'indirizzo firmato dal CDN di Fireflies, scaduto da
 * un pezzo. Erano oltre duemila contatti con un collegamento che sembrava buono
 * e non apriva piu' niente.
 *
 * NON SI RICHIAMA FIREFLIES. Tutto quello che serve e' gia' dentro il valore
 * salvato: l'identificativo della registrazione sta nell'indirizzo vecchio
 * (cdn.fireflies.ai/<ID>/audio.mp3) e l'istante della consulenza sta fra le
 * parentesi quadre in coda. Quindi non si rilegge niente e non si riabbina
 * niente: si riscrive solo quel campo, lasciando la data esattamente com'era.
 *
 * SI PUO' RILANCIARE. Chi ha gia' l'indirizzo nuovo viene saltato, quindi un
 * secondo giro non fa danni e non scrive due volte.
 *
 * ?prova=1 mostra cosa farebbe senza scrivere. ?max=N si ferma dopo N contatti.
 */

const API = "https://api.hubapi.com";
const PROP = "link_audio_fireflies";

export async function GET(req: NextRequest) {
  if (req.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const token = process.env.HUBSPOT_PRIVATE_APP_TOKEN;
  const segreto = process.env.FIREFLIES_WEBHOOK_SECRET;
  if (!token) return NextResponse.json({ error: "HUBSPOT_PRIVATE_APP_TOKEN non impostato" }, { status: 500 });
  if (!segreto) return NextResponse.json({ error: "FIREFLIES_WEBHOOK_SECRET non impostato" }, { status: 500 });

  const scrivi = req.nextUrl.searchParams.get("prova") !== "1";
  const max = Number(req.nextUrl.searchParams.get("max")) || 100000;

  const conta = { visti: 0, gia: 0, riscritti: 0, scadute: 0, senzaId: 0, senzaData: 0, falliti: 0 };
  const esempi: string[] = [];
  const daScrivere: Array<{ id: string; properties: Record<string, string> }> = [];

  let dopo: string | undefined;
  let pagine = 0;
  while (conta.visti < max && pagine < 120) {
    const res = await fetch(`${API}/crm/v3/objects/contacts/search`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        filterGroups: [{ filters: [{ propertyName: PROP, operator: "HAS_PROPERTY" }] }],
        properties: [PROP],
        sorts: [{ propertyName: "hs_object_id", direction: "ASCENDING" }],
        limit: 100,
        ...(dopo ? { after: dopo } : {})
      })
    });
    if (!res.ok) {
      return NextResponse.json({ error: `ricerca fallita: ${res.status}`, conta }, { status: 502 });
    }
    const corpo = (await res.json()) as {
      results?: Array<{ id: string; properties: Record<string, string | null> }>;
      paging?: { next?: { after?: string } };
    };
    const righe = corpo.results ?? [];
    if (!righe.length) break;
    pagine++;

    for (const r of righe) {
      if (conta.visti >= max) break;
      conta.visti++;
      const valore = String(r.properties?.[PROP] ?? "");

      // Gia' nostro: non si tocca, cosi' il giro si puo' rilanciare.
      if (/\/api\/audio\/[0-9A-Z]+\.mp3/i.test(valore)) {
        conta.gia++;
        continue;
      }

      // L'IDENTIFICATIVO STA NELL'INDIRIZZO VECCHIO. E' l'unica cosa che ci
      // serve di quella stringa: il resto e' la firma del CDN, che buttiamo.
      const id = (valore.match(/fireflies\.ai\/([0-9A-Z]{20,32})\//i) ?? [])[1];
      if (!id) {
        conta.senzaId++;
        continue;
      }

      // LA DATA RESTA QUELLA SCRITTA. Non la ricalcoliamo: e' la data della
      // consulenza, ed e' quello che la nostra agenda legge per sapere a quale
      // appuntamento appartiene la registrazione.
      const data = (valore.match(/\[([^\]]+)\]\s*$/) ?? [])[1];
      const istante = data ? Date.parse(data) : NaN;
      if (!Number.isFinite(istante)) {
        conta.senzaData++;
        continue;
      }

      // OLTRE I NOVANTA GIORNI NON SI RISCRIVE. La registrazione non si
      // recupera comunque: l'indirizzo nuovo nascerebbe gia' scaduto, e
      // l'unica differenza sarebbe un messaggio piu' chiaro al posto
      // dell'errore del CDN. Non vale una scrittura su millecinquecento
      // contatti, che tocca la data di ultima modifica di tutti e fa reagire
      // qualunque automazione guardi questo campo. La trascrizione resta
      // comunque, quindi di quella consulenza non si perde niente.
      if (Date.now() - istante > GIORNI_AUDIO * 86400000) {
        conta.scadute++;
        continue;
      }

      const base = process.env.APP_URL ?? "https://dashboard-smoky-eight-94.vercel.app";
      const fino = scadenzaAudio(istante);
      const nuovo = `${base}/api/audio/${id}.mp3?f=${fino}&t=${gettoneAudio(id, fino, segreto)} [${data}]`;
      daScrivere.push({ id: r.id, properties: { [PROP]: nuovo } });
      if (esempi.length < 3) esempi.push(`${r.id}: scade il ${fino} (consulenza del ${data.slice(0, 10)})`);
    }

    dopo = corpo.paging?.next?.after;
    if (!dopo) break;
    await new Promise((r) => setTimeout(r, 120));
  }

  if (scrivi) {
    // A LOTTI DA CENTO: e' il massimo che accetta batch/update, e su duemila
    // contatti fa una ventina di chiamate invece di duemila.
    for (let i = 0; i < daScrivere.length; i += 100) {
      const lotto = daScrivere.slice(i, i + 100);
      const res = await fetch(`${API}/crm/v3/objects/contacts/batch/update`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ inputs: lotto })
      });
      if (res.ok) conta.riscritti += lotto.length;
      else {
        conta.falliti += lotto.length;
        console.error("[audio-pregresso] lotto fallito:", res.status, (await res.text()).slice(0, 300));
      }
      await new Promise((r) => setTimeout(r, 200));
    }
  }

  return NextResponse.json({
    scrittura: scrivi,
    daRiscrivere: daScrivere.length,
    ...conta,
    esempi
  });
}
