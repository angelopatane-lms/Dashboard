import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { leggiVariante } from "@/lib/campagne";
import { campagnaEffettiva } from "@/lib/campagnaEffettiva";
import { costruisciQuery as costruisciQueryConversioni } from "@/lib/queryConversioni";
import { costruisciQueryChiamate } from "@/lib/queryChiamate";
import { costruisciQueryTrattative } from "@/lib/queryTrattative";
import { leggiSpesaAds } from "@/lib/spesaAds";
import { BOOM } from "@/lib/squadre/boom";
import { estremiRoma, sfoglia } from "@/lib/report/giornaliero";
import { moduliDelPerimetro, compilazioniNelPeriodo } from "@/lib/squadre/moduli";

/**
 * I NUMERI DI UN SOLO GRUPPO DI CAMPAGNE, per chi sta fuori.
 *
 * A chiamarla e' il progetto Squadre, con la stessa chiave delle altre rotte
 * `/api/squadre/` - e da dicembre 2026 serve la pagina del fornitore esterno
 * che manda traffico sul Management. Le metriche sono quelle della tabella
 * Campagne della Dashboard, calcolate dalle stesse funzioni: vedi
 * `@/lib/queryConversioni`, `@/lib/queryChiamate`, `@/lib/queryTrattative`.
 *
 * IL PERIMETRO E' OBBLIGATORIO E SI APPLICA QUI.
 *
 * Senza `prefisso` la rotta risponde 400 invece di rispondere tutto. Non e'
 * pignoleria: e' l'unica cosa che impedisce che un domani un parametro
 * dimenticato dall'altra parte faccia uscire da una pagina esterna i numeri di
 * ogni campagna dell'azienda. Il filtro sta QUI e non nella pagina: al browser
 * del fornitore non arrivano nemmeno le righe che non lo riguardano.
 *
 * SI FILTRA SUL NOME, dopo l'aggregazione, perche' le tre query raggruppano per
 * campagna e il nome e' la loro chiave: cosi' le formule restano quelle della
 * tabella interna, senza una variante "ma solo queste" che potrebbe divergere.
 * Il database legge tutto il periodo come farebbe per la pagina interna - lo
 * stesso costo di sempre - e quello che non appartiene al perimetro non esce di
 * qui.
 */
export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const maxDuration = 60;

export type RigaCampagnaEsterna = {
  campagna: string;
  /**
   * Quante volte il modulo di quella campagna e' stato compilato nel periodo.
   * Non le persone: le compilazioni. `null` quando la campagna non ha un
   * modulo nostro, cosi' "zero compilazioni" non si confonde con "non lo so".
   */
  volume: number | null;
  /** Persone distinte che hanno convertito sulla campagna nel periodo. */
  lead_generati: number;
  /** Persone la cui PRIMA conversione in assoluto cade nel periodo. */
  lead_unici: number;
  chiamate: number;
  connessioni: number;
  /** Trattative nate nel periodo. */
  appuntamenti: number;
  /** Consulenze svolte nel periodo. */
  consulenze: number;
  no_show: number;
  /** Spesa pubblicitaria dal foglio Ads, se il foglio la riporta. */
  spesa: number | null;
  /** Boom pagati nel periodo e attribuiti alla campagna. */
  chiusure: number;
  /** Somma degli importi di quei Boom, al lordo degli storni. */
  importo: number;
  /** Rimborsi con data di rimborso nel periodo, sulle stesse campagne. */
  storni: number;
};

/** Le proprieta' come le restituisce : testo, sempre. */
type PropBoom = Record<string, string>;

const numero = (v: string | null | undefined): number => {
  const n = Number(String(v ?? "").replace(",", "."));
  return Number.isFinite(n) ? n : 0;
};

/**
 * CHIUSURE E INCASSATO PER CAMPAGNA, dai Boom.
 *
 * Non passano dal database ma da HubSpot, come fa la tabella interna: i Boom
 * non sono sincronizzati. La campagna di un Boom la decide `campagnaEffettiva`,
 * che e' la stessa funzione usata dalle pagine squadra - per gli incassi nati
 * prima del 27 agosto 2026 quello buono e' `track_last`, e quella regola sta
 * scritta in un posto solo.
 *
 * GLI STORNI SI CONTANO PER DATA DI RIMBORSO DENTRO LA FINESTRA, e non per mese
 * intero come fa `calcolaBoom` per i compensi: li' lo storno appartiene al mese
 * in cui i soldi escono perche' decide quanto si paga a una persona, qui serve
 * a dire a chi guarda una campagna quanto le e' tornato indietro nel periodo
 * che sta guardando. Sono due domande diverse e due conti diversi, e vale la
 * pena saperlo prima di confrontarli.
 */
async function boomPerCampagna(
  token: string,
  da: string,
  a: string
): Promise<Map<string, { chiusure: number; importo: number; storni: number }>> {
  const estremi = { da: estremiRoma(da).da, a: estremiRoma(a).a };
  const proprieta = [
    "importo",
    "importo_rimborsato",
    "id_campagna_track",
    "id_campagna_track_last",
    "hs_createdate"
  ];

  const [incassi, rimborsi] = await Promise.all([
    sfoglia(
      token,
      BOOM,
      [
        { propertyName: "data_di_pagamento", operator: "GTE", value: String(estremi.da) },
        { propertyName: "data_di_pagamento", operator: "LT", value: String(estremi.a) }
      ],
      proprieta,
      400
    ),
    sfoglia(
      token,
      BOOM,
      [
        { propertyName: "data_rimborso", operator: "GTE", value: String(estremi.da) },
        { propertyName: "data_rimborso", operator: "LT", value: String(estremi.a) }
      ],
      proprieta,
      400
    )
  ]);

  const per = new Map<string, { chiusure: number; importo: number; storni: number }>();
  const riga = (nome: string) => {
    const g = per.get(nome) ?? { chiusure: 0, importo: 0, storni: 0 };
    per.set(nome, g);
    return g;
  };
  const quale = (p: PropBoom) =>
    campagnaEffettiva(p["id_campagna_track"], p["id_campagna_track_last"], Number(p["hs_createdate"]));

  for (const b of incassi) {
    const nome = quale(b.properties);
    if (!nome) continue;
    const g = riga(nome);
    g.chiusure += 1;
    g.importo += numero(b.properties["importo"]);
  }
  for (const b of rimborsi) {
    const nome = quale(b.properties);
    if (!nome) continue;
    riga(nome).storni += numero(b.properties["importo_rimborsato"]);
  }
  return per;
}

export async function GET(req: NextRequest) {
  const atteso = process.env.SQUADRE_SECRET;
  if (!atteso) {
    return NextResponse.json({ errore: "SQUADRE_SECRET non impostata" }, { status: 500 });
  }
  if (req.headers.get("authorization") !== `Bearer ${atteso}`) {
    return NextResponse.json({ errore: "non autorizzato" }, { status: 401 });
  }

  const q = req.nextUrl.searchParams;
  const da = q.get("da");
  const a = q.get("a");
  const prefisso = (q.get("prefisso") ?? "").trim().toLowerCase();
  if (!da || !a) return NextResponse.json({ errore: "servono da e a" }, { status: 400 });
  // Vedi il commento in testa: senza perimetro non si risponde.
  if (prefisso.length < 4) {
    return NextResponse.json({ errore: "serve prefisso, almeno 4 caratteri" }, { status: 400 });
  }

  const token = process.env.HUBSPOT_PRIVATE_APP_TOKEN;
  if (!token) {
    return NextResponse.json({ errore: "HUBSPOT_PRIVATE_APP_TOKEN non impostata" }, { status: 500 });
  }

  try {
    const variante = leggiVariante("unificate");
    const db = getDb();
    const [conv, chia, tratt, ads, boom, ultimo] = await Promise.all([
      db.query<{ campagna: string; lead_generati: number; lead_unici: number }>(
        costruisciQueryConversioni(variante),
        [da, a]
      ),
      db.query<{ campagna: string; chiamate: number; connessioni: number }>(
        costruisciQueryChiamate(variante),
        [da, a]
      ),
      db.query<{ campagna: string; consulenze: number; no_show: number; appuntamenti: number }>(
        costruisciQueryTrattative(variante),
        [da, a]
      ),
      leggiSpesaAds(da, a).catch((e) => {
        // Il foglio Ads sta fuori dal nostro perimetro: se non risponde, la
        // pagina deve comunque aprirsi senza la colonna, non restare bianca.
        console.log("[squadre/campagne] spesa Ads:", e instanceof Error ? e.message : String(e));
        return [] as Awaited<ReturnType<typeof leggiSpesaAds>>;
      }),
      boomPerCampagna(token, da, a),
      db.query<{ finito_at: string | null }>(
        `SELECT finito_at FROM sync_log WHERE esito = 'ok' ORDER BY finito_at DESC LIMIT 1`
      )
    ]);

    const nostre = (nome: string) => nome.toLowerCase().startsWith(prefisso);
    const righe = new Map<string, RigaCampagnaEsterna>();
    const riga = (campagna: string) => {
      const g =
        righe.get(campagna) ??
        ({
          campagna,
          volume: null,
          lead_generati: 0,
          lead_unici: 0,
          chiamate: 0,
          connessioni: 0,
          appuntamenti: 0,
          consulenze: 0,
          no_show: 0,
          spesa: null,
          chiusure: 0,
          importo: 0,
          storni: 0
        } as RigaCampagnaEsterna);
      righe.set(campagna, g);
      return g;
    };

    for (const r of conv.rows) {
      if (!nostre(r.campagna)) continue;
      const g = riga(r.campagna);
      g.lead_generati = r.lead_generati;
      g.lead_unici = r.lead_unici;
    }
    for (const r of chia.rows) {
      if (!nostre(r.campagna)) continue;
      const g = riga(r.campagna);
      g.chiamate = r.chiamate;
      g.connessioni = r.connessioni;
    }
    for (const r of tratt.rows) {
      if (!nostre(r.campagna)) continue;
      const g = riga(r.campagna);
      g.appuntamenti = r.appuntamenti;
      g.consulenze = r.consulenze;
      g.no_show = r.no_show;
    }
    for (const r of ads) {
      const nome = String((r as { campagna?: string; campaign?: string }).campagna ?? (r as { campaign?: string }).campaign ?? "");
      if (!nome || !nostre(nome)) continue;
      const valore = Number((r as { spesa?: number; spend?: number }).spesa ?? (r as { spend?: number }).spend ?? 0);
      const g = riga(nome);
      g.spesa = (g.spesa ?? 0) + (Number.isFinite(valore) ? valore : 0);
    }
    for (const [nome, v] of boom) {
      if (!nostre(nome)) continue;
      const g = riga(nome);
      g.chiusure = v.chiusure;
      g.importo = v.importo;
      g.storni = v.storni;
    }

    /*
     * IL VOLUME: LE COMPILAZIONI DEI MODULI.
     *
     * Il nome del modulo e' il nome della campagna - e' tutta l'attribuzione
     * che abbiamo - quindi ogni modulo del perimetro riempie la riga che si
     * chiama come lui. Dal 22 dicembre 2026 questa e' l'unica fonte: il
     * fornitore raccoglie solo con i nostri moduli, non con quelli di Meta,
     * quindi non manca niente all'appello.
     *
     * Si contano anche i moduli che non hanno ancora portato un lead: una
     * campagna con dieci compilazioni e zero contatti nuovi e' un'
     * informazione, non una riga da nascondere.
     */
    try {
      const finestra = { da: estremiRoma(da).da, a: estremiRoma(a).a };
      const moduli = await moduliDelPerimetro(prefisso);
      const conti = await Promise.all(
        moduli.map(async (m) => ({
          nome: (m.name ?? "").toLowerCase(),
          ...(await compilazioniNelPeriodo(m.id, finestra.da, finestra.a))
        }))
      );
      for (const c of conti) {
        if (!c.nome) continue;
        const g = riga(c.nome);
        g.volume = (g.volume ?? 0) + c.quante;
      }
    } catch (e) {
      // Il Volume e' un di piu': se HubSpot non risponde, la tabella esce
      // lo stesso e quella colonna resta un trattino.
      console.error("[squadre/campagne] volume", e instanceof Error ? e.message : String(e));
    }

    return NextResponse.json(
      {
        da,
        a,
        prefisso,
        righe: [...righe.values()].sort((x, y) => y.lead_generati - x.lead_generati),
        aggiornato_al: ultimo.rows[0]?.finito_at ?? null
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (e) {
    const perche = e instanceof Error ? e.message : String(e);
    console.error("[squadre/campagne]", perche);
    return NextResponse.json({ errore: perche }, { status: 502 });
  }
}
