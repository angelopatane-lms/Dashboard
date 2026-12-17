/**
 * LE DISDETTE CHE NON PASSANO DAL CANALE SLACK.
 *
 * QUANDO UN APPUNTAMENTO SALTA, oggi funziona una cosa sola: se il Setter lo
 * scrive nel canale delle segnalazioni, Azimuth elimina l'evento dal
 * calendario dell'Advisor e la trattativa su HubSpot (vedi
 * `Bot Slack/src/appuntamenti.ts`), e lo fa solo nei giorni PRIMA
 * dell'appuntamento: in giornata manda solo l'avviso, perche' quel giorno una
 * consulenza era prevista davvero e toglierla riscriverebbe il passato.
 *
 * MA SE NESSUNO LO SCRIVE non succede niente. Il cliente disdice dal link di
 * prenotazione, oppure l'Advisor cancella l'evento dal proprio Google
 * Calendar - e la sincronizzazione a due vie porta via anche la riunione su
 * HubSpot - e la trattativa resta in "Da Svolgere" per sempre, senza piu'
 * niente a cui agganciarsi. Il report delle 8 la conta ogni mattina come
 * esito non registrato, e l'Advisor non capisce di cosa si parli perche' in
 * agenda non ha mai visto nulla.
 *
 * MISURATO IL 17 DICEMBRE 2026: dal 1 settembre, in tutta l'azienda, le
 * trattative ferme in "Da Svolgere" con l'appuntamento gia' passato erano
 * undici, tutte dello stesso Advisor appena arrivato, e sette non avevano
 * nessuna riunione dietro. Gli altri undici Advisor erano a zero, perche'
 * quando un appuntamento salta spostano la fase.
 *
 * LE REGOLE, decise da Angelo il 17 dicembre 2026. Si guardano SOLO le
 * trattative in "Da Svolgere" il cui giorno NON e' ancora arrivato:
 *
 *   nessuna riunione futura   ->  si CANCELLA la trattativa, con la stessa
 *                                 DELETE che fa Azimuth dal canale. Quella
 *                                 consulenza non si e' svolta e non si
 *                                 svolgera'.
 *   riunione a un'altra ora   ->  si ALLINEA la data della trattativa alla
 *                                 riunione. HubSpot sposta la riunione dentro
 *                                 lo stesso oggetto invece di crearne una
 *                                 nuova, quindi nessun flusso genererebbe una
 *                                 trattativa per la data nuova: cancellando,
 *                                 l'appuntamento vero resterebbe senza niente
 *                                 su HubSpot. Caso misurato: Sofia Mineo,
 *                                 trattativa al 21 dicembre e riunione al 22,
 *                                 stessa riunione creata insieme alla
 *                                 trattativa.
 *
 * DAL GIORNO DELL'APPUNTAMENTO IN POI NON SI TOCCA NIENTE, ed e' il punto di
 * tutta la regola: quello che doveva succedere quel giorno resta scritto
 * com'era. Una trattativa di oggi o di ieri non si cancella e non si sposta
 * nemmeno se la riunione e' sparita, perche' quella e' storia - e il report
 * di quella mattina e' gia' stato mandato.
 *
 * SOLO "DA SVOLGERE". Una trattativa gia' chiusa, persa, ripianificata o
 * archiviata ha gia' un esito dato da una persona, e nessuna automazione
 * deve passarci sopra.
 *
 * NON SERVE MEMORIA. Il criterio non e' "la riunione e' sparita da ieri" ma
 * "adesso c'e' o non c'e'", quindi non c'e' nessuna tabella da tenere e il
 * giro funziona dalla prima sera. Misurato il 17 dicembre: delle 63
 * trattative future in "Da Svolgere", zero erano senza riunione, quindi il
 * criterio non cancella in massa roba legittima.
 */

const API = "https://api.hubapi.com";
export const PIPELINE = "433643709"; // Appuntamenti (High Ticket)
export const DA_SVOLGERE = "665590998";

/** Quanto in la' si guarda: oltre non ci sono appuntamenti veri. */
const GIORNI_AVANTI = 120;

/**
 * IL TETTO DI CANCELLAZIONI PER GIRO.
 *
 * Azimuth ne cancella circa novanta al mese, tre al giorno, e quelle passano
 * tutte dal canale: qui restano le poche che il canale non vede. Un giro che
 * ne propone piu' di dieci non ha trovato dieci disdette, ha trovato un
 * guasto - HubSpot che risponde "nessuna associazione" a tutti, per esempio.
 * Meglio fermarsi e dirlo che svuotare la pipeline di una notte.
 */
export const TETTO_CANCELLAZIONI = 10;

export type Trattativa = {
  id: string;
  nome: string;
  contatto: string;
  appuntamento: string;
  advisor: string;
};

export type Mossa =
  | { tipo: "cancella"; trattativa: Trattativa }
  | { tipo: "allinea"; trattativa: Trattativa; a: string };

export type Esito = {
  guardate: number;
  mosse: Mossa[];
  /** Contatti su cui HubSpot non ha risposto: si saltano, non si cancellano. */
  illeggibili: number;
  tettoSuperato: boolean;
};

const dormi = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function hubspot(token: string, url: string, init?: RequestInit, tentativi = 4): Promise<any> {
  for (let i = 0; i < tentativi; i++) {
    const r = await fetch(url, {
      ...init,
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      cache: "no-store"
    });
    // HubSpot conta le richieste a finestre di dieci secondi: quando dice
    // basta si aspetta invece di perdere la trattativa.
    if (r.status === 429) {
      await dormi(1500 * (i + 1));
      continue;
    }
    if (!r.ok) return null;
    const testo = await r.text();
    return testo ? JSON.parse(testo) : {};
  }
  return null;
}

/** Il giorno a Roma, non in UTC: la nostra giornata non comincia a mezzanotte di Londra. */
export const giornoRoma = (iso: string | number | Date) =>
  new Date(iso).toLocaleString("sv-SE", { timeZone: "Europe/Rome" }).slice(0, 10);

/** Due istanti sono lo stesso appuntamento se coincidono al minuto. */
const stessoIstante = (a: string, b: string) => {
  const x = Date.parse(a);
  const y = Date.parse(b);
  return Number.isFinite(x) && Number.isFinite(y) && Math.abs(x - y) < 60_000;
};

/** La mezzanotte di Roma di un giorno, in UTC: il confine vero delle giornate. */
function mezzanotteRoma(giorno: string): string {
  // Si prova prima +01:00 e poi +02:00 e si tiene quella che, riletta a Roma,
  // torna davvero a quel giorno: cosi' l'ora legale non va dichiarata a mano.
  for (const fuso of ["+01:00", "+02:00"]) {
    const t = new Date(`${giorno}T00:00:00${fuso}`);
    if (giornoRoma(t) === giorno) return t.toISOString();
  }
  return new Date(`${giorno}T00:00:00Z`).toISOString();
}

/**
 * Le trattative da guardare: in "Da Svolgere", nella pipeline degli
 * appuntamenti, con il giorno dell'appuntamento ancora da venire.
 *
 * IL CONFINE E' LA MEZZANOTTE DI ROMA DI DOMANI, non "fra ventiquattro ore":
 * un appuntamento di stasera e' di oggi anche se mancano due ore, e di oggi
 * non si tocca niente.
 */
export async function daGuardare(token: string, adesso = new Date()): Promise<Trattativa[]> {
  const domani = giornoRoma(new Date(new Date(giornoRoma(adesso) + "T12:00:00Z").getTime() + 86_400_000));
  const da = mezzanotteRoma(domani);
  const a = new Date(adesso.getTime() + GIORNI_AVANTI * 86_400_000).toISOString();

  const fuori: Trattativa[] = [];
  let after: string | undefined;
  do {
    const d = await hubspot(token, `${API}/crm/v3/objects/deals/search`, {
      method: "POST",
      body: JSON.stringify({
        filterGroups: [
          {
            filters: [
              { propertyName: "pipeline", operator: "EQ", value: PIPELINE },
              { propertyName: "dealstage", operator: "EQ", value: DA_SVOLGERE },
              { propertyName: "data_e_ora_appuntamento", operator: "GTE", value: da },
              { propertyName: "data_e_ora_appuntamento", operator: "LT", value: a }
            ]
          }
        ],
        properties: ["dealname", "data_e_ora_appuntamento", "hubspot_owner_id"],
        limit: 100,
        after
      })
    });
    if (!d?.results) break;
    for (const t of d.results) {
      const quando = t.properties?.data_e_ora_appuntamento;
      if (!quando) continue;
      fuori.push({
        id: String(t.id),
        nome: String(t.properties?.dealname ?? "").replace(/^Appuntamento fissato con\s*/i, "").trim(),
        contatto: "",
        appuntamento: String(quando),
        advisor: String(t.properties?.hubspot_owner_id ?? "")
      });
    }
    after = d.paging?.next?.after;
  } while (after);
  return fuori;
}

/**
 * Le riunioni future del contatto di una trattativa.
 *
 * SI PASSA DAL CONTATTO E NON DALLA TRATTATIVA perche' le riunioni alla
 * trattativa non sono associate: misurato su quattordici trattative, zero
 * riunioni dal lato trattativa e quattro dal lato contatto.
 *
 * Torna `null` - non una lista vuota - quando HubSpot non risponde: chi
 * chiama deve poter distinguere "non ha riunioni" da "non lo so", perche'
 * sulla prima si cancella e sulla seconda no.
 */
async function riunioniFuture(
  token: string,
  idTrattativa: string,
  daQuando: string
): Promise<{ id: string; inizio: string }[] | null> {
  const ac = await hubspot(token, `${API}/crm/v4/objects/deals/${idTrattativa}/associations/contacts?limit=5`);
  if (!ac) return null;
  const idc = (ac.results ?? [])[0]?.toObjectId;
  if (!idc) return [];
  const am = await hubspot(token, `${API}/crm/v4/objects/contacts/${idc}/associations/meetings?limit=100`);
  if (!am) return null;
  const ids: string[] = (am.results ?? []).map((x: any) => String(x.toObjectId));
  if (!ids.length) return [];

  const fuori: { id: string; inizio: string }[] = [];
  for (let i = 0; i < ids.length; i += 100) {
    const b = await hubspot(token, `${API}/crm/v3/objects/meetings/batch/read`, {
      method: "POST",
      body: JSON.stringify({
        properties: ["hs_meeting_start_time"],
        inputs: ids.slice(i, i + 100).map((id) => ({ id }))
      })
    });
    if (!b) return null;
    for (const m of b.results ?? []) {
      const inizio = m.properties?.hs_meeting_start_time;
      if (inizio && String(inizio) >= daQuando) fuori.push({ id: String(m.id), inizio: String(inizio) });
    }
  }
  return fuori;
}

/**
 * Cosa fare, trattativa per trattativa, senza scrivere niente.
 *
 * L'ABBINAMENTO E' PER CONTATTO E NON PER ORA. Prima si tolgono di mezzo le
 * coppie perfette - trattativa e riunione alla stessa ora, che e' il caso
 * normale e non ha bisogno di niente - e solo quello che avanza si guarda:
 * una trattativa rimasta senza riunione e' una disdetta, una trattativa e una
 * riunione rimaste da sole sono lo stesso appuntamento spostato.
 *
 * QUANDO AVANZANO PIU' TRATTATIVE E PIU' RIUNIONI non si indovina: abbinare a
 * caso vorrebbe dire scrivere a una consulenza l'ora di un'altra. Si lascia
 * stare e si segnala nell'esito, perche' e' un caso che una persona deve
 * guardare.
 */
export async function decidi(token: string, trattative: Trattativa[], adesso = new Date()): Promise<Esito> {
  const oggi = mezzanotteRoma(giornoRoma(adesso));
  const mosse: Mossa[] = [];
  let illeggibili = 0;

  // Le trattative dello stesso contatto vanno guardate insieme, altrimenti
  // due appuntamenti della stessa persona si rubano la riunione a vicenda.
  const perContatto = new Map<string, Trattativa[]>();
  for (const t of trattative) {
    const ac = await hubspot(token, `${API}/crm/v4/objects/deals/${t.id}/associations/contacts?limit=5`);
    await dormi(60);
    if (!ac) {
      illeggibili++;
      continue;
    }
    const idc = (ac.results ?? [])[0]?.toObjectId;
    if (!idc) {
      // Una trattativa senza contatto non si puo' verificare: non e' una
      // disdetta accertata, quindi non si cancella.
      illeggibili++;
      continue;
    }
    t.contatto = String(idc);
    if (!perContatto.has(t.contatto)) perContatto.set(t.contatto, []);
    perContatto.get(t.contatto)!.push(t);
  }

  for (const [idc, sue] of perContatto) {
    const riunioni = await riunioniFuture(token, sue[0].id, oggi);
    await dormi(60);
    if (riunioni === null) {
      illeggibili += sue.length;
      continue;
    }

    const libere = [...riunioni];
    const orfane: Trattativa[] = [];

    // 1. le coppie perfette: stessa ora, niente da fare.
    for (const t of sue) {
      const i = libere.findIndex((m) => stessoIstante(m.inizio, t.appuntamento));
      if (i >= 0) libere.splice(i, 1);
      else orfane.push(t);
    }

    if (!orfane.length) continue;

    // 2. una sola trattativa e una sola riunione avanzate: e' uno spostamento.
    if (orfane.length === 1 && libere.length === 1) {
      mosse.push({ tipo: "allinea", trattativa: orfane[0], a: libere[0].inizio });
      continue;
    }

    // 3. nessuna riunione avanzata: sono tutte disdette.
    if (!libere.length) {
      for (const t of orfane) mosse.push({ tipo: "cancella", trattativa: t });
      continue;
    }

    // 4. piu' di una da abbinare: non si indovina, lo guarda una persona.
    console.info(
      `[disdette] contatto ${idc}: ${orfane.length} trattative e ${libere.length} riunioni da abbinare, lasciate stare`
    );
  }

  const cancellazioni = mosse.filter((m) => m.tipo === "cancella").length;
  return {
    guardate: trattative.length,
    mosse,
    illeggibili,
    tettoSuperato: cancellazioni > TETTO_CANCELLAZIONI
  };
}

/** La cancellazione e' quella di Azimuth: una DELETE vera sulla trattativa. */
export async function cancella(token: string, id: string): Promise<boolean> {
  const r = await fetch(`${API}/crm/v3/objects/deals/${id}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` }
  });
  return r.ok;
}

/**
 * L'allineamento e' quello di Azimuth, campo per campo: la data
 * dell'appuntamento, la data di chiusura (che porta l'orario finche' la
 * trattativa e' aperta) e la "nuova data e ora di chiusura" SOLO se era gia'
 * compilata - vuota deve restare vuota. La fase non si tocca: quella e'
 * dell'Advisor.
 */
export async function allinea(token: string, id: string, quando: string): Promise<boolean> {
  const d = await hubspot(token, `${API}/crm/v3/objects/deals/${id}?properties=nuova_data_e_ora_di_chiusura`);
  const nuovaCompilata = !!d?.properties?.nuova_data_e_ora_di_chiusura;
  const r = await hubspot(token, `${API}/crm/v3/objects/deals/${id}`, {
    method: "PATCH",
    body: JSON.stringify({
      properties: {
        data_e_ora_appuntamento: quando,
        closedate: quando,
        ...(nuovaCompilata ? { nuova_data_e_ora_di_chiusura: quando } : {})
      }
    })
  });
  return !!r;
}
