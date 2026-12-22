import { NextRequest, NextResponse } from "next/server";
import { campagnaEffettiva } from "@/lib/campagnaEffettiva";
import { sfoglia } from "@/lib/report/giornaliero";
import { nomiProprietari } from "@/lib/proprietari";

/**
 * LA BACHECA E L'AGENDA DI UN PERIMETRO DI CAMPAGNE.
 *
 * Serve la pagina del fornitore esterno del Management. Due viste sulle stesse
 * trattative, lette con due criteri diversi perche' rispondono a due domande
 * diverse:
 *
 *   - LA BACHECA e' lo stato del lavoro: le trattative NATE nel periodo, una
 *     colonna per fase, come la bacheca di HubSpot.
 *   - L'AGENDA e' il calendario: le trattative il cui APPUNTAMENTO cade nella
 *     settimana chiesta, qualunque giorno siano nate. Un appuntamento fissato
 *     cinque settimane fa per martedi' prossimo sta in agenda e non nella
 *     bacheca del mese: leggerle con lo stesso filtro ne perderebbe una delle
 *     due.
 *
 * TUTTE E DIECI LE FASI, No Show e Persa comprese. Per un advisor quelle due
 * sono pratiche chiuse; per chi compra traffico sono IL risultato - dicono se
 * arrivano persone che si presentano o gente che sparisce - e nasconderle
 * toglierebbe proprio la colonna su cui si aggiusta il targeting. Deciso da
 * Angelo il 21 dicembre 2026.
 *
 * IL PERIMETRO E' OBBLIGATORIO, come in `/api/squadre/campagne`: senza
 * `prefisso` si risponde 400 invece di rispondere tutte le trattative
 * dell'azienda.
 *
 * SI LEGGE DA HUBSPOT, non dal nostro database: la fase corrente, la data
 * dell'appuntamento e l'advisor non sono sincronizzati, e sono esattamente le
 * tre cose che queste due viste mostrano.
 *
 * FUORI DI QUI NON ESCE ALTRO: di ogni persona viaggiano nome e cognome, e
 * nient'altro. Niente email, niente telefono, niente importi per persona.
 */
export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const maxDuration = 60;

/** Appuntamenti (High Ticket). Le fasi nell'ordine in cui le mette HubSpot. */
const PIPELINE = "433643709";
const FASI: Array<{ id: string; nome: string }> = [
  { id: "665590998", nome: "Da Svolgere" },
  { id: "762372819", nome: "Semina" },
  { id: "665590999", nome: "Ripianificata" },
  { id: "666989041", nome: "No Show" },
  { id: "762180829", nome: "Semivinta" },
  { id: "665591003", nome: "Vinta" },
  { id: "762180830", nome: "Richiesta Rimborso" },
  { id: "762180831", nome: "Cliente" },
  { id: "665591004", nome: "Persa" },
  { id: "1449655500", nome: "Archiviata" }
];

/** La fase Ripianificata, l'unica che si scandisce a parte (vedi `ombre`). */
const RIPIANIFICATA = "665590999";

const PROPRIETA = [
  "dealstage",
  "data_e_ora_appuntamento",
  "data_appuntamento",
  "hubspot_owner_id",
  "id_campagna_track",
  "id_campagna_track_last",
  "hs_createdate"
];

export type Scheda = {
  /** L'id della fase: la colonna in cui sta la scheda. */
  fase: string;
  /** Nome e cognome, dal contatto associato. Niente email, niente telefono. */
  persona: string;
  /** Data e ora dell'appuntamento, ISO. `null` quando la trattativa non ce
   *  l'ha: la scheda si mostra lo stesso, con la data dichiarata mancante. */
  quando: string | null;
  /** L'advisor a cui e' intestata la trattativa, per nome. */
  advisor: string;
  campagna: string;
};

/**
 * UN APPUNTAMENTO CHE QUEL GIORNO NON C'E' PIU'.
 *
 * Una trattativa tiene un solo valore in `data_e_ora_appuntamento`: quando si
 * ripianifica, il giorno vecchio sparisce senza lasciare niente in agenda, e
 * chi guarda quel giorno lo trova vuoto come se non ci fosse mai stato nessuno.
 * L'ombra e' quella traccia: si legge dalla cronologia della proprieta' e dice
 * che li' c'era un appuntamento e dov'e' finito.
 */
export type Ombra = Scheda & {
  /** La data a cui l'appuntamento e' stato spostato: il valore di oggi. */
  spostato_a: string | null;
  /** "Trattativa" o "Mancata Presenza": il Motivo in vigore quel giorno. */
  motivo: string | null;
};

/** Una versione di una proprieta': il valore e il momento in cui e' entrato. */
type Versione = { valore: string; quando: number };
type Storia = { date: Versione[]; motivi: Versione[] };

type Grezza = { id: string; properties: Record<string, string> };

/** Il lunedi' della settimana in cui cade `giorno`, e la domenica dopo. */
function settimanaDi(giorno: string): { da: string; a: string } {
  const d = new Date(`${giorno}T12:00:00Z`);
  const dow = (d.getUTCDay() + 6) % 7; // lunedi' = 0
  const lun = new Date(d);
  lun.setUTCDate(d.getUTCDate() - dow);
  const dom = new Date(lun);
  dom.setUTCDate(lun.getUTCDate() + 6);
  return { da: lun.toISOString().slice(0, 10), a: dom.toISOString().slice(0, 10) };
}

/**
 * RIPROVA QUANDO HUBSPOT DICE 429.
 *
 * Questa rotta scandisce la pipeline due volte e poi chiede associazioni e
 * contatti a lotti, mentre la rotta delle campagne sta leggendo i Boom: tutto
 * insieme supera il tetto di chiamate al secondo, e il primo tentativo e'
 * tornato "429 su deals" con la bacheca vuota in pagina. Due attese crescenti
 * bastano, perche' il tetto si libera in pochi secondi.
 */
async function conPazienza<T>(cosa: () => Promise<T>): Promise<T> {
  const attese = [2000, 5000];
  for (let i = 0; ; i++) {
    try {
      return await cosa();
    } catch (e) {
      const messaggio = e instanceof Error ? e.message : String(e);
      if (i >= attese.length || !messaggio.includes("429")) throw e;
      await new Promise((r) => setTimeout(r, attese[i]));
    }
  }
}

async function nomiContatti(token: string, ids: string[]): Promise<Map<string, string>> {
  const nomi = new Map<string, string>();
  for (let i = 0; i < ids.length; i += 100) {
    const r = await fetch("https://api.hubapi.com/crm/v3/objects/contacts/batch/read", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({
        properties: ["firstname", "lastname"],
        inputs: ids.slice(i, i + 100).map((id) => ({ id }))
      })
    });
    if (!r.ok) continue;
    const d = (await r.json()) as { results?: Array<{ id: string; properties: Record<string, string> }> };
    for (const c of d.results ?? []) {
      const nome = [c.properties.firstname, c.properties.lastname].filter(Boolean).join(" ").trim();
      if (nome) nomi.set(c.id, nome);
    }
  }
  return nomi;
}

/**
 * TUTTE LE DATE CHE UN APPUNTAMENTO HA AVUTO, dalla piu' recente in giu',
 * e insieme a loro le versioni del Motivo.
 *
 * La ricerca restituisce solo il valore di oggi: la cronologia si chiede al
 * batch read, che per ogni trattativa torna la lista delle versioni gia'
 * ordinata (la prima e' quella in vigore).
 *
 * IL MOTIVO HA MENO VERSIONI DELLE DATE. E' un radio: HubSpot scrive una
 * versione solo quando il valore cambia davvero, quindi una trattativa
 * rimandata quattro volte sempre per "Trattativa" ha quattro date e un solo
 * motivo. Per questo i due elenchi non si leggono in parallelo ma si
 * incrociano sul tempo (vedi `motivoDi`).
 */
async function cronologiaAppuntamenti(token: string, ids: string[]): Promise<Map<string, Storia>> {
  const storia = new Map<string, Storia>();
  // CINQUANTA PER VOLTA, non cento: sulle cronologie il batch read ha un tetto
  // suo, e con cento risponde 400 "maximum number of inputs ... is 50".
  for (let i = 0; i < ids.length; i += 50) {
    const r = await fetch("https://api.hubapi.com/crm/v3/objects/deals/batch/read", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({
        properties: ["dealstage"],
        propertiesWithHistory: ["data_e_ora_appuntamento", "motivo"],
        inputs: ids.slice(i, i + 50).map((id) => ({ id }))
      })
    });
    if (!r.ok) {
      console.error("[trattative/cronologia]", r.status, (await r.text()).slice(0, 300));
      continue;
    }
    const d = (await r.json()) as {
      results?: Array<{
        id: string;
        propertiesWithHistory?: Record<string, Array<{ value: string; timestamp: string }>>;
      }>;
    };
    const versioniDi = (grezze: Array<{ value: string; timestamp: string }> = []): Versione[] =>
      grezze
        .filter((v) => v.value)
        .map((v) => ({ valore: v.value, quando: Date.parse(v.timestamp) }));
    for (const t of d.results ?? []) {
      const date = versioniDi(t.propertiesWithHistory?.["data_e_ora_appuntamento"]);
      if (date.length > 1) {
        storia.set(t.id, { date, motivi: versioniDi(t.propertiesWithHistory?.["motivo"]) });
      }
    }
  }
  return storia;
}

/**
 * IL MOTIVO IN VIGORE QUANDO L'APPUNTAMENTO E' STATO SPOSTATO.
 *
 * L'ultima versione scritta prima di quel momento: se da allora nessuno l'ha
 * cambiata, vale ancora quella. La tolleranza di due minuti serve perche' chi
 * ripianifica compila il Motivo pochi secondi prima o dopo di spostare la data,
 * e senza di essa uno spostamento su due si prenderebbe il motivo precedente.
 * Prima che il Motivo esistesse non c'e' niente da mostrare: `null`.
 */
const TOLLERANZA = 2 * 60 * 1000;
function motivoDi(motivi: Versione[], spostatoIl: number): string | null {
  let valso: string | null = null;
  // Le versioni arrivano dalla piu' recente: si scorre a ritroso.
  for (let i = motivi.length - 1; i >= 0; i--) {
    if (motivi[i].quando <= spostatoIl + TOLLERANZA) valso = motivi[i].valore;
    else break;
  }
  return valso;
}

/** Il contatto di ogni trattativa: la ricerca non restituisce le associazioni. */
async function contattoDi(token: string, ids: string[]): Promise<Map<string, string>> {
  const per = new Map<string, string>();
  for (let i = 0; i < ids.length; i += 100) {
    const r = await fetch("https://api.hubapi.com/crm/v4/associations/deals/contacts/batch/read", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ inputs: ids.slice(i, i + 100).map((id) => ({ id })) })
    });
    if (!r.ok) continue;
    const d = (await r.json()) as {
      results?: Array<{ from: { id: string }; to: Array<{ toObjectId: string }> }>;
    };
    for (const v of d.results ?? []) {
      const primo = v.to?.[0]?.toObjectId;
      if (primo) per.set(v.from.id, String(primo));
    }
  }
  return per;
}

export async function GET(req: NextRequest) {
  const atteso = process.env.SQUADRE_SECRET;
  if (!atteso) return NextResponse.json({ errore: "SQUADRE_SECRET non impostata" }, { status: 500 });
  if (req.headers.get("authorization") !== `Bearer ${atteso}`) {
    return NextResponse.json({ errore: "non autorizzato" }, { status: 401 });
  }

  const q = req.nextUrl.searchParams;
  const da = q.get("da");
  const a = q.get("a");
  const prefisso = (q.get("prefisso") ?? "").trim().toLowerCase();
  if (!da || !a) return NextResponse.json({ errore: "servono da e a" }, { status: 400 });
  if (prefisso.length < 4) {
    return NextResponse.json({ errore: "serve prefisso, almeno 4 caratteri" }, { status: 400 });
  }
  const sett = settimanaDi(q.get("settimana") || a);

  const token = process.env.HUBSPOT_PRIVATE_APP_TOKEN;
  if (!token) {
    return NextResponse.json({ errore: "HUBSPOT_PRIVATE_APP_TOKEN non impostata" }, { status: 500 });
  }

  try {
    // Il perimetro si applica in casa: su `id_campagna_track` i filtri di
    // testo di HubSpot non tengono - una ricerca CONTAINS_TOKEN su quella
    // proprieta' torna zero risultati - quindi si scarica la finestra e si
    // sceglie qui.
    const mio = (t: Grezza) =>
      campagnaEffettiva(
        t.properties["id_campagna_track"],
        t.properties["id_campagna_track_last"],
        Number(t.properties["hs_createdate"])
      )
        .toLowerCase()
        .startsWith(prefisso);

    // UNA SCANSIONE PER VOLTA, non in parallelo: due scansioni insieme, con la
    // rotta delle campagne che gira nello stesso momento, fanno scattare il
    // tetto di chiamate di HubSpot.
    const proprietari = await nomiProprietari();
    const nate = await conPazienza(() =>
      sfoglia(
        token,
        "deals",
        [
          { propertyName: "pipeline", operator: "EQ", value: PIPELINE },
          { propertyName: "createdate", operator: "GTE", value: da },
          { propertyName: "createdate", operator: "LTE", value: a }
        ],
        PROPRIETA,
        400
      )
    );
    const inSettimana = await conPazienza(() =>
      sfoglia(
        token,
        "deals",
        [
          { propertyName: "pipeline", operator: "EQ", value: PIPELINE },
          { propertyName: "data_e_ora_appuntamento", operator: "GTE", value: sett.da },
          { propertyName: "data_e_ora_appuntamento", operator: "LTE", value: `${sett.a}T23:59:59Z` }
        ],
        PROPRIETA,
        400
      )
    );

    // LE RIPIANIFICATE, per le ombre. Vanno cercate a parte perche' la loro
    // data di oggi e' altrove - spesso mesi avanti - quindi non cadono ne'
    // nella finestra della bacheca ne' in quella dell'agenda: l'unica cosa che
    // le lega alla settimana e' un valore vecchio, che nessun filtro di
    // HubSpot sa cercare. Si guarda un anno indietro: una ripianificata piu'
    // vecchia di cosi' non ha lasciato buchi in questa settimana.
    const unAnnoPrima = new Date(`${sett.da}T12:00:00Z`);
    unAnnoPrima.setUTCFullYear(unAnnoPrima.getUTCFullYear() - 1);
    const ripianificate = await conPazienza(() =>
      sfoglia(
        token,
        "deals",
        [
          { propertyName: "pipeline", operator: "EQ", value: PIPELINE },
          { propertyName: "dealstage", operator: "EQ", value: RIPIANIFICATA },
          { propertyName: "createdate", operator: "GTE", value: unAnnoPrima.toISOString().slice(0, 10) }
        ],
        PROPRIETA,
        400
      )
    );

    const mieNate = (nate as Grezza[]).filter(mio);
    const mieSett = (inSettimana as Grezza[]).filter(mio);
    const mieRip = (ripianificate as Grezza[]).filter(mio);

    // Contatti e nomi si risolvono una volta sola per tutte e tre le viste:
    // le stesse trattative compaiono spesso in piu' di una.
    const tutte = [...mieNate, ...mieSett, ...mieRip];
    const unici = [...new Map(tutte.map((t) => [t.id, t])).values()];
    const perContatto = await conPazienza(() => contattoDi(token, unici.map((t) => t.id)));
    const nomi = await conPazienza(() => nomiContatti(token, [...new Set(perContatto.values())]));

    const scheda = (t: Grezza): Scheda => {
      const idContatto = perContatto.get(t.id);
      const idOwner = Number(t.properties["hubspot_owner_id"]);
      return {
        fase: t.properties["dealstage"],
        persona: (idContatto && nomi.get(idContatto)) || "nome non disponibile",
        quando: t.properties["data_e_ora_appuntamento"] || t.properties["data_appuntamento"] || null,
        advisor: proprietari.get(idOwner) || "senza advisor",
        campagna: campagnaEffettiva(
          t.properties["id_campagna_track"],
          t.properties["id_campagna_track_last"],
          Number(t.properties["hs_createdate"])
        )
      };
    };

    // Le schede escono ordinate per data, le piu' vicine in cima; quelle senza
    // data in fondo, non nascoste.
    const perData = (x: Scheda, y: Scheda) => {
      if (!x.quando) return 1;
      if (!y.quando) return -1;
      return x.quando.localeCompare(y.quando);
    };
    const schede = mieNate.map(scheda).sort(perData);
    const agenda = mieSett.map(scheda).filter((s) => s.quando).sort(perData);

    // LE OMBRE: dove c'era un appuntamento che poi e' stato spostato.
    //
    // Della cronologia conta ogni versione tranne quella in vigore: se il suo
    // giorno cade nella settimana che si guarda, quel giorno aveva un
    // appuntamento e oggi non ce l'ha piu'. Due versioni dello stesso giorno
    // (un'ora cambiata la mattina per il pomeriggio) lasciano una sola ombra,
    // e un giorno che e' ancora quello buono non ne lascia nessuna.
    const storia = await conPazienza(() =>
      cronologiaAppuntamenti(token, [...new Map([...mieSett, ...mieRip].map((t) => [t.id, t])).keys()])
    );
    const ombre: Ombra[] = [];
    for (const t of unici) {
      const sua = storia.get(t.id);
      if (!sua || sua.date.length < 2) continue;
      const corrente = sua.date[0].valore;
      const visti = new Set<string>([corrente.slice(0, 10)]);
      for (let i = 1; i < sua.date.length; i++) {
        const giorno = sua.date[i].valore.slice(0, 10);
        if (giorno < sett.da || giorno > sett.a) continue;
        if (visti.has(giorno)) continue;
        visti.add(giorno);
        // Quel giorno si e' svuotato quando e' stato scritto il valore DOPO:
        // e' quello il momento su cui si cerca il Motivo.
        ombre.push({
          ...scheda(t),
          quando: sua.date[i].valore,
          spostato_a: corrente,
          motivo: motivoDi(sua.motivi, sua.date[i - 1].quando)
        });
      }
    }
    ombre.sort(perData);

    // Quanti appuntamenti ha in mano ogni advisor, per la sua scheda.
    const perAdvisor: Record<string, number> = {};
    for (const s of schede) perAdvisor[s.advisor] = (perAdvisor[s.advisor] ?? 0) + 1;

    return NextResponse.json(
      {
        da,
        a,
        prefisso,
        fasi: FASI,
        schede,
        agenda,
        ombre,
        settimana: sett,
        per_advisor: perAdvisor,
        lette: (nate as Grezza[]).length,
        lette_ripianificate: (ripianificate as Grezza[]).length,
        mie_ripianificate: mieRip.length,
        con_cronologia: storia.size,
        senza_data: schede.filter((s) => !s.quando).length
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (e) {
    const perche = e instanceof Error ? e.message : String(e);
    console.error("[squadre/trattative]", perche);
    return NextResponse.json({ errore: perche }, { status: 502 });
  }
}
