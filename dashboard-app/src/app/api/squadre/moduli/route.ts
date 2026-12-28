import { NextRequest, NextResponse } from "next/server";
import { guessCategoria } from "@/lib/campaignCategory";
import {
  hs,
  tuttiIModuli,
  scordaLElenco,
  type Campo,
  type Modulo
} from "@/lib/squadre/moduli";

/**
 * I MODULI DI UN PERIMETRO: elenco, creazione, modifica, archiviazione.
 *
 * Serve la sezione Moduli della pagina del fornitore esterno. Senza questa
 * rotta l'unico modo di dargli i moduli sarebbe un'utenza HubSpot, e i
 * permessi dei Moduli si danno sullo strumento, non sul singolo modulo: chi
 * entra li vede tutti e 1.192, compresi quelli degli altri prodotti.
 *
 * IL PERIMETRO E' UN MURO, NON UN FILTRO. Ogni operazione controlla che il
 * modulo si chiami col prefisso del fornitore, e la creazione il prefisso lo
 * IMPONE: non c'e' richiesta che possa toccare un modulo di un altro.
 *
 * IL NOME DEL MODULO E' LA CAMPAGNA. Nei moduli dell'azienda il campo
 * nascosto `id_campagna_refresh` ha come valore predefinito il nome del
 * modulo stesso: e' da li' che il contatto nasce attribuito alla campagna
 * giusta, ed e' la stessa stringa che la tabella Campagne usa come perimetro.
 * Per questo il nome non si cambia dopo: cambiarlo spezzerebbe in due la
 * storia di una campagna, con i contatti vecchi su un'etichetta e i nuovi su
 * un'altra. Si crea un modulo nuovo, semmai.
 */
export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const maxDuration = 60;

const HUBSPOT = "https://api.hubapi.com";

/** Il portale e la regione servono a chi incolla il modulo nella pagina. */
const PORTALE = "140603915";
const REGIONE = "eu1";

/**
 * IL CONSENSO, COPIATO DAI NOSTRI. Misurato il 21 dicembre 2026 sugli ultimi
 * 40 moduli creati: 25 hanno il consenso esplicito e 15 no, e tutti e 25
 * usano queste stesse due caselle, con lo stesso id di sottoscrizione e lo
 * stesso link alla privacy policy. Riscriverlo a mano vorrebbe dire inventare
 * un testo nuovo per i moduli di un fornitore esterno.
 */
const CONSENSO = {
  type: "explicit_consent_to_process",
  communicationConsentText: null,
  communicationsCheckboxes: [
    {
      required: true,
      subscriptionTypeId: 229544092,
      label: "<p>Acconsento al trattamento dei dati personali</p>"
    }
  ],
  consentToProcessText: null,
  consentToProcessCheckboxLabel:
    '<p>Ho letto la <a href="https://www.iubenda.com/privacy-policy/64062432" target="_blank" rel="noopener">Privacy Policy</a></p>',
  consentToProcessFooterText: null,
  privacyText: ""
};

function autorizzato(req: NextRequest): boolean {
  const atteso = process.env.SQUADRE_SECRET;
  return Boolean(atteso) && req.headers.get("authorization") === `Bearer ${atteso}`;
}

/** Il prefisso chiesto, ripulito. Sotto i quattro caratteri non e' un perimetro. */
function perimetroDi(valore: string | null): string | null {
  const p = (valore ?? "").trim().toLowerCase();
  return p.length >= 4 ? p : null;
}

/**
 * Lo slug di una campagna: minuscole, cifre e trattini bassi.
 *
 * Il prefisso si aggiunge sempre e non si puo' aggirare - chi scrive il nome
 * gia' prefissato non se lo ritrova doppio, chi scrive "Gennaio 2027" ottiene
 * "gennaio_2027" col prefisso davanti.
 */
function nomeCompleto(prefisso: string, richiesto: string): string {
  const pulito = richiesto
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  const senzaPrefisso = pulito.startsWith(prefisso) ? pulito.slice(prefisso.length) : pulito;
  return `${prefisso}${senzaPrefisso.replace(/^_+/, "")}`;
}

/**
 * QUANTI SI SONO ISCRITTI CON QUESTO MODULO, da sempre.
 *
 * Una pagina sola da 50: oltre non conta piu' quanti sono, conta che ce ne
 * sono. Il conteggio per periodo, quello che riempie la colonna Volume, sta
 * nella libreria comune ed e' un'altra cosa.
 */
/*
 * QUANTI SI SONO ISCRITTI, DALL'INIZIO.
 *
 * HubSpot risponde cinquanta compilazioni per volta, quindi per avere il
 * numero vero si chiede pagina dopo pagina finche' non finiscono. Un tetto
 * c'e' lo stesso, perche' una pagina non puo' restare appesa a un modulo che
 * ha raccolto decine di migliaia di iscritti: oltre quel punto scriviamo
 * "5.000+" invece di un numero sbagliato.
 *
 * Il conto si tiene da parte per qualche minuto. Non per avarizia di
 * chiamate: senza, ogni apertura della pagina rifarebbe tutte le pagine di
 * tutti i moduli, e l'attesa la vedrebbe chi guarda.
 */
const PAGINE_MAX = 100;            // 100 x 50 = 5.000 compilazioni
const ISCRITTI_MS = 5 * 60 * 1000;
const contati = new Map<string, { quanti: number; troncato: boolean; quando: number }>();

async function iscrittiDi(id: string): Promise<{ quanti: number; troncato: boolean }> {
  const gia = contati.get(id);
  if (gia && Date.now() - gia.quando < ISCRITTI_MS) {
    return { quanti: gia.quanti, troncato: gia.troncato };
  }
  try {
    let quanti = 0;
    let after: string | undefined;
    let pagine = 0;
    let troncato = false;
    for (;;) {
      const d = await hs<{ results?: unknown[]; paging?: { next?: { after?: string } } }>(
        "GET",
        `/form-integrations/v1/submissions/forms/${encodeURIComponent(id)}?limit=50` +
          (after ? `&after=${encodeURIComponent(after)}` : "")
      );
      quanti += (d.results ?? []).length;
      after = d.paging?.next?.after;
      pagine += 1;
      if (!after) break;
      if (pagine >= PAGINE_MAX) { troncato = true; break; }
    }
    contati.set(id, { quanti, troncato, quando: Date.now() });
    return { quanti, troncato };
  } catch (e) {
    console.error("[squadre/moduli] iscritti", e instanceof Error ? e.message : String(e));
    // Un numero vecchio e' meglio di uno zero inventato.
    if (gia) return { quanti: gia.quanti, troncato: gia.troncato };
    return { quanti: 0, troncato: false };
  }
}

/**
 * LA CODA DELLE PROVE.
 *
 * Un modulo nasce con `_test` in fondo al nome, e siccome il nome E' la
 * campagna, tutto quello che raccoglie provando finisce su una campagna che
 * si chiama "..._test". Non e' nascosta: alimenta la tabella come le altre,
 * ed e' proprio il punto - si prova il giro intero, dal modulo fino ai
 * numeri, e si vede che funziona.
 *
 * Mettere in produzione vuol dire togliere `_test` dal nome. Quello che la
 * prova ha raccolto non si cancella: gli si svuota la campagna, e sparisce
 * dalle tabelle restando una persona nel CRM. Niente da cancellare, e
 * nessun rischio di buttare via un contatto vero per sbaglio.
 */
const CODA_PROVA = "_test";

const inProva = (m: Modulo): boolean => (m.name ?? "").toLowerCase().endsWith(CODA_PROVA);

/** Il nome senza la coda delle prove. */
const senzaCoda = (nome: string): string =>
  nome.toLowerCase().endsWith(CODA_PROVA) ? nome.slice(0, -CODA_PROVA.length) : nome;

/** Dove quel nome e' scritto, oltre che sul modulo. */
const DOVE_E_SCRITTA: Array<{ oggetto: string; proprieta: string }> = [
  { oggetto: "contacts", proprieta: "id_campagna_refresh" },
  { oggetto: "deals", proprieta: "id_campagna_track" },
  { oggetto: "2-130365112", proprieta: "id_campagna_track" },
  { oggetto: "2-130365112", proprieta: "id_campagna_track_last" }
];

/**
 * Stacca dalla campagna di prova quello che la prova ha raccolto.
 *
 * Non cancella niente: scrive il valore vuoto, che e' quanto basta a far
 * sparire quelle righe da ogni tabella, visto che si raggruppa per nome
 * campagna. Le persone restano, con la loro storia e la cronologia della
 * proprieta', dove quel passaggio si legge ancora.
 */
async function svuotaCampagna(valore: string): Promise<Record<string, number>> {
  const fatti: Record<string, number> = {};
  for (const { oggetto, proprieta } of DOVE_E_SCRITTA) {
    try {
      const trovati = await hs<{ results?: Array<{ id: string }> }>("POST", `/crm/v3/objects/${oggetto}/search`, {
        filterGroups: [{ filters: [{ propertyName: proprieta, operator: "EQ", value: valore }] }],
        properties: ["hs_object_id"],
        limit: 100
      });
      const ids = (trovati.results ?? []).map((r) => r.id);
      if (!ids.length) continue;
      await hs("POST", `/crm/v3/objects/${oggetto}/batch/update`, {
        inputs: ids.map((id) => ({ id, properties: { [proprieta]: "" } }))
      });
      fatti[`${oggetto}.${proprieta}`] = ids.length;
    } catch (e) {
      // Una casella che non si lascia svuotare non deve bloccare il
      // passaggio in produzione: si annota e si va avanti.
      console.error("[squadre/moduli] svuota", oggetto, proprieta, e instanceof Error ? e.message : String(e));
    }
  }
  return fatti;
}

/** I gruppi di campi del modulo, con la campagna riscritta. */
function conCampagna(m: Modulo, valore: string) {
  return (m.fieldGroups ?? []).map((g) => ({
    ...g,
    fields: (g.fields ?? []).map((c) =>
      c.name === "id_campagna_refresh" ? { ...c, defaultValue: valore } : c
    )
  }));
}

/**
 * Stacca anche chi ha compilato in questi ultimi secondi.
 *
 * LA RICERCA DEL CRM E' IN RITARDO DI UNA VENTINA DI SECONDI - misurati il
 * 21 dicembre 2026: una proprieta' appena scritta si trova dopo 16,8 - quindi
 * chi compila il modulo e subito dopo lo manda in produzione resterebbe
 * attaccato alla campagna di prova, che e' esattamente il caso di chi sta
 * finendo di provare.
 *
 * Qui non si cerca: si leggono le compilazioni del modulo, che danno le
 * email, e i contatti si prendono per email con una lettura diretta
 * (`idProperty`), che l'indice non lo tocca. Si svuota solo chi sta davvero
 * sulla campagna di prova: chi nel frattempo e' finito altrove non si tocca.
 */
async function staccaDalleCompilazioni(fid: string, valore: string): Promise<number> {
  try {
    const invii = await hs<{ results?: Array<{ values?: Array<{ name: string; value: string }> }> }>(
      "GET",
      `/form-integrations/v1/submissions/forms/${encodeURIComponent(fid)}?limit=50`
    );
    const email = [
      ...new Set(
        (invii.results ?? [])
          .map((r) => (r.values ?? []).find((v) => v.name === "email")?.value)
          .filter((e): e is string => Boolean(e))
      )
    ];
    if (!email.length) return 0;

    const letti = await hs<{ results?: Array<{ id: string; properties?: Record<string, string> }> }>(
      "POST",
      "/crm/v3/objects/contacts/batch/read",
      { idProperty: "email", properties: ["id_campagna_refresh"], inputs: email.map((id) => ({ id })) }
    );
    const daSvuotare = (letti.results ?? []).filter((c) => (c.properties ?? {}).id_campagna_refresh === valore);
    if (!daSvuotare.length) return 0;

    await hs("POST", "/crm/v3/objects/contacts/batch/update", {
      inputs: daSvuotare.map((c) => ({ id: c.id, properties: { id_campagna_refresh: "" } }))
    });
    return daSvuotare.length;
  } catch (e) {
    console.error("[squadre/moduli] compilazioni", e instanceof Error ? e.message : String(e));
    return 0;
  }
}

/** Il modulo, ma solo se e' del perimetro: altrimenti per questa rotta non esiste. */
async function moduloDelPerimetro(id: string, prefisso: string): Promise<Modulo> {
  const m = await hs<Modulo>("GET", `/marketing/v3/forms/${encodeURIComponent(id)}`);
  if (!(m.name ?? "").toLowerCase().startsWith(prefisso)) {
    throw new Error("FUORI_PERIMETRO");
  }
  return m;
}

/** Un gruppo di campi come li vuole HubSpot. */
function gruppo(fields: Campo[]) {
  return { groupType: "default_group", richTextType: "text", fields };
}

function campo(
  name: string,
  fieldType: string,
  label: string,
  required = true,
  hidden = false,
  defaultValue?: string
): Campo {
  return {
    objectTypeId: "0-1",
    name,
    label,
    required,
    hidden,
    fieldType,
    ...(defaultValue === undefined ? {} : { defaultValue }),
    validation: { blockedEmailDomains: [], useDefaultBlockList: false }
  };
}

/**
 * LE DOMANDE DI QUALIFICA, E PERCHE' SONO UNA LISTA CHIUSA.
 *
 * Il fornitore sceglie quali chiedere e con che parole, ma non quali esistono:
 * ogni domanda e' una proprieta' del contatto, e le proprieta' hanno un tetto
 * (mille per oggetto, i contatti ci sono arrivati a dicembre 2026). Se da qui
 * si potessero inventare domande nuove, ogni campagna ne brucerebbe sei.
 *
 * COSA SI CAMBIA E COSA NO. Si cambia quali domande il modulo chiede e con che
 * parole le chiede: due cose che vivono dentro il modulo. Le risposte possibili
 * no - quelle stanno sulla proprieta', valgono per tutti i moduli insieme e
 * riguardano anche i contatti gia' raccolti, quindi si cambiano in HubSpot.
 *
 * TOGLIERE UNA DOMANDA NON CANCELLA LE RISPOSTE, esattamente come per il
 * telefono: il campo sparisce dal modulo, chi aveva risposto tiene la sua
 * risposta sulla scheda, e il codice incollato sulla landing resta quello.
 */
const DOMANDE: Array<{
  nome: string;
  tipo: string;
  testo: string;
  obbligatoria?: boolean;
  /** Si chiede solo a chi ha dichiarato di avere un'attivita'. */
  soloConAttivita?: boolean;
}> = [
  // L'ORDINE E' QUELLO IN CUI SI RAGIONA: prima chi sei (il ruolo), poi la
  // tua attivita'. Il tipo di attivita' deve stare PRIMA delle tre che gli
  // sono agganciate, perche' un campo si mostra solo dopo quello che lo
  // comanda, e di seguito, perche' insieme sono un blocco solo.
  { nome: "mmp_ruolo", tipo: "dropdown", testo: "Ruolo" },
  { nome: "mmp_tipo_attivita", tipo: "dropdown", testo: "Che tipo di attività hai?" },
  { nome: "mmp_anni_attivita", tipo: "dropdown", testo: "Da quanto tempo è aperta?", soloConAttivita: true },
  { nome: "mmp_persone", tipo: "dropdown", testo: "Quante persone lavorano con te?", soloConAttivita: true },
  { nome: "mmp_fatturato", tipo: "dropdown", testo: "Quanto fattura la tua attività in un anno?", soloConAttivita: true },
  // UNA SOLA FACOLTATIVA: questa e' a scelta multipla, e obbligatoria
  // costringerebbe a dichiarare almeno un problema per poter mandare il
  // modulo. Resta a tutti, anche a chi un'attivita' non ce l'ha: le sue otto
  // caselle parlano di un'attivita' aperta, ma essendo facoltativa chi non si
  // riconosce in nessuna tira dritto. Mostrarne solo alcune a chi deve ancora
  // aprire non si puo': HubSpot rifiuta lo stesso campo due volte nello
  // stesso modulo (DUPLICATE_FIELD, misurato il 28 dicembre 2026), e le
  // opzioni di una domanda sono una lista sola.
  { nome: "mmp_problemi", tipo: "multiple_checkboxes", testo: "Qual è oggi il problema più grande? (anche più di uno)", obbligatoria: false }
];

/**
 * QUELLO CHE SI CHIEDE SOLO A CHI UN'ATTIVITA' CE L'HA.
 *
 * Fra le risposte al tipo di attivita' c'e' "Non ho ancora un'attivita'", e a
 * chi sceglie quella quattro campi non hanno risposta possibile: il nome
 * dell'azienda, da quanto e' aperta, quante persone ci lavorano, quanto
 * fattura. Obbligatori com'erano, costringevano a inventare: o un dato falso
 * nel CRM, o il modulo abbandonato.
 *
 * Non sono campi come gli altri, ma CAMPI AGGANCIATI alla domanda sul tipo di
 * attivita': HubSpot li mostra solo quando la risposta e' una delle quindici
 * che significano "ce l'ho". La condizione va scritta in positivo - `set_any`
 * con l'elenco dei quindici valori - perche' e' la forma che il portale
 * accetta, la stessa gia' in uso sul modulo
 * lms_mbe_mktg_marketing_artificiale_richiesta_informazioni.
 *
 * DOVE LA DOMANDA PADRE NON C'E' restano campi normali: un modulo che non
 * chiede che attivita' hai non ha niente a cui agganciarli, e perderli in
 * silenzio sarebbe peggio che chiederli a tutti.
 *
 * COME SI LAVORA QUI DENTRO: i campi agganciati vivono dentro il campo padre,
 * non accanto. Per non dover inseguire due livelli in ogni filtro, prima si
 * `spiana` - tutti i campi al primo livello, nell'ordine in cui si leggono -
 * poi si fa quello che c'e' da fare, e alla fine si `annida` di nuovo.
 */
const SENZA_ATTIVITA = "Non ho ancora un\u2019attivit\u00e0";
const PADRE_AZIENDA = "mmp_tipo_attivita";
const AZIENDA = "company";

type Dipendente = { dependentCondition?: unknown; dependentField?: Campo };
type Gruppi = NonNullable<Modulo["fieldGroups"]>;

/** I campi agganciati a questo, se ne ha. */
function dipendentiDi(c: Campo): Campo[] {
  return ((c.dependentFields as Dipendente[] | undefined) ?? [])
    .map((d) => d?.dependentField)
    .filter((f): f is Campo => !!f && typeof f.name === "string");
}

/** Il campo senza i suoi agganciati, e senza la chiave che li teneva. */
function sganciato(c: Campo): Campo {
  if (!(c.dependentFields as unknown[] | undefined)?.length) return c;
  const { dependentFields: _via, ...resto } = c as Campo & { dependentFields?: unknown };
  return resto;
}

/** C'e' il nome dell'azienda, da solo o agganciato? */
function haAzienda(gruppi: Gruppi): boolean {
  return gruppi.some((g) =>
    (g.fields ?? []).some((c) => c.name === AZIENDA || dipendentiDi(c).some((d) => d.name === AZIENDA))
  );
}

/** Tutti i campi al primo livello: ogni agganciato diventa un gruppo suo,
 *  subito dopo il campo che lo comandava. */
function spiana(gruppi: Gruppi): Gruppi {
  const fuori: Gruppi = [];
  for (const g of gruppi) {
    const dentro: Campo[] = [];
    const campi = (g.fields ?? []).map((c) => {
      for (const d of dipendentiDi(c)) if (!dentro.some((x) => x.name === d.name)) dentro.push(d);
      return sganciato(c);
    });
    fuori.push({ ...g, fields: campi });
    for (const d of dentro) fuori.push(gruppo([d]));
  }
  return fuori;
}

/** Il nome dell'azienda al primo livello: dopo la domanda padre dov'e', se no
 *  dopo il telefono. `acceso` false lo toglie e basta. */
function sistemaAzienda(gruppi: Gruppi, acceso: boolean): Gruppi {
  const senza = gruppi
    .map((g) => ({ ...g, fields: (g.fields ?? []).filter((c) => c.name !== AZIENDA) }))
    .filter((g) => (g.fields ?? []).length > 0);
  if (!acceso) return senza;
  const dopoPadre = senza.findIndex((g) => (g.fields ?? []).some((c) => c.name === PADRE_AZIENDA));
  const dopoTel = senza.findIndex((g) => (g.fields ?? []).some((c) => c.name === "phone"));
  const dopoEmail = senza.findIndex((g) => (g.fields ?? []).some((c) => c.name === "email"));
  const dove = dopoPadre >= 0 ? dopoPadre : dopoTel >= 0 ? dopoTel : dopoEmail;
  const nuovi = [...senza];
  nuovi.splice(dove < 0 ? nuovi.length : dove + 1, 0, gruppo([campo(AZIENDA, "single_line_text", "Nome dell\u2019azienda")]));
  return nuovi;
}

/** I campi che vanno chiesti solo a chi ha un'attivita' tornano dentro la
 *  domanda che li comanda. Senza quella domanda non si tocca niente. */
async function annida(gruppi: Gruppi): Promise<Gruppi> {
  const piatti = spiana(gruppi);
  const padre = piatti.flatMap((g) => g.fields ?? []).find((c) => c.name === PADRE_AZIENDA);
  if (!padre) return piatti;

  // L'ordine dei campi agganciati e' quello in cui si leggono: prima il nome
  // dell'azienda, poi le domande nell'ordine della lista.
  const daDentro = [
    AZIENDA,
    ...DOMANDE.filter((d) => d.soloConAttivita).map((d) => d.nome)
  ];
  const presenti = new Map<string, Campo>();
  for (const g of piatti) for (const c of g.fields ?? []) if (daDentro.includes(c.name)) presenti.set(c.name, c);
  if (!presenti.size) return piatti;

  const opzioni = await opzioniDelleDomande([PADRE_AZIENDA]);
  const conAttivita = (opzioni[PADRE_AZIENDA] ?? []).map((o) => o.value).filter((v) => v !== SENZA_ATTIVITA);
  if (!conAttivita.length) {
    throw new Error("la domanda sul tipo di attivita' non ha risposte possibili su HubSpot");
  }

  const agganciati = daDentro
    .filter((n) => presenti.has(n))
    .map((n) => ({
      dependentCondition: { operator: "set_any", values: conAttivita },
      dependentField: presenti.get(n)!
    }));

  return piatti
    .map((g) => ({
      ...g,
      fields: (g.fields ?? [])
        .filter((c) => !presenti.has(c.name))
        .map((c) => (c.name === PADRE_AZIENDA ? { ...sganciato(c), dependentFields: agganciati } : c))
    }))
    .filter((g) => (g.fields ?? []).length > 0);
}

/**
 * LE RISPOSTE POSSIBILI SI COPIANO NEL MODULO, NON SI EREDITANO.
 *
 * Sembra che basti dire a HubSpot "questo campo e' la proprieta' mmp_ruolo" e
 * che il menu si riempia da solo con le opzioni della proprieta'. Non succede:
 * misurato il 25 dicembre 2026, un campo creato senza `options` esce con zero
 * opzioni anche nel JSON che il modulo serve al browser. Con il campo per di
 * piu' obbligatorio, il risultato e' un modulo che NESSUNO puo' mandare: un
 * menu vuoto da cui bisogna per forza scegliere qualcosa.
 *
 * Quindi le opzioni si leggono dalla proprieta' e si copiano dentro il campo.
 * `displayOrder` non e' facoltativo: senza, l'API risponde 400 "Enum type must
 * be one of: [displayOrder]".
 *
 * La copia e' una fotografia: se un domani le opzioni di una proprieta'
 * cambiano in HubSpot, i moduli gia' creati restano con le vecchie finche'
 * non si tocca quella domanda dalla scheda.
 */
type Opzione = { label: string; value: string; displayOrder: number };

async function opzioniDelleDomande(nomi: string[]): Promise<Record<string, Opzione[]>> {
  const mappa: Record<string, Opzione[]> = {};
  await Promise.all(
    nomi.map(async (nome) => {
      const p = await hs<{ options?: Array<{ label: string; value: string }> }>(
        "GET",
        `/crm/v3/properties/contacts/${encodeURIComponent(nome)}`
      );
      mappa[nome] = (p.options ?? []).map((o, i) => ({ label: o.label, value: o.value, displayOrder: i }));
    })
  );
  return mappa;
}

/** Il campo di una domanda, con dentro le sue risposte possibili. */
function campoDomanda(
  d: (typeof DOMANDE)[number],
  testo: string,
  opzioni: Record<string, Opzione[]>
): Campo {
  return {
    ...campo(d.nome, d.tipo, testo, d.obbligatoria !== false),
    options: opzioni[d.nome] ?? [],
    // `validation` di `campo()` riguarda le email: su un menu non ha senso e
    // HubSpot la rimanda indietro con le opzioni svuotate.
    validation: undefined
  };
}

/**
 * IL TESTO DI UNA DOMANDA. Finisce dentro il modulo di HubSpot, quindi di qui
 * non entra markup: niente angolari, una riga sola, e un tetto di lunghezza
 * perche' un'etichetta lunga sfonda il riquadro sulla landing.
 */
function testoDomanda(valore: unknown): string | null {
  if (typeof valore !== "string") return null;
  const pulito = valore.replace(/\s+/g, " ").trim();
  if (!pulito || pulito.length > 120 || /[<>]/.test(pulito)) return null;
  return pulito;
}

/**
 * L'ASPETTO DEL MODULO: i colori che HubSpot lascia cambiare.
 *
 * Il modulo vive dentro la landing del fornitore, e con i colori di serie di
 * HubSpot - pulsante arancione, etichette blu scuro - ci sta come un cerotto.
 * Questi sono i pochi valori che l'API espone sotto `displayOptions.style` e
 * che bastano a farlo somigliare alla pagina che lo ospita.
 *
 * NON SI ACCETTA QUALUNQUE COSA. Il valore finisce dentro il CSS del modulo,
 * quindi un colore e' sei cifre esadecimali e nient'altro, e l'allineamento e
 * il carattere si scelgono da una lista chiusa: cosi' da qui non entra codice.
 */
const COLORE = /^#[0-9a-fA-F]{6}$/;
const ALLINEAMENTI = ["left", "center", "right"] as const;
const CARATTERI: Record<string, string> = {
  arial: "arial, helvetica, sans-serif",
  helvetica: "helvetica, arial, sans-serif",
  georgia: "georgia, times, serif",
  times: "times new roman, times, serif",
  verdana: "verdana, geneva, sans-serif",
  tahoma: "tahoma, verdana, sans-serif",
  "trebuchet ms": "trebuchet ms, helvetica, sans-serif",
  "courier new": "courier new, courier, monospace",
  sistema: "-apple-system, BlinkMacSystemFont, Segoe UI, Roboto, sans-serif"
};

type Aspetto = {
  colore_pulsante?: string;
  colore_testo_pulsante?: string;
  colore_etichette?: string;
  allineamento_pulsante?: string;
  carattere?: string;
};

/**
 * Lo stile da scrivere su HubSpot, preso solo da quello che e' valido.
 *
 * Un valore storto non ferma la richiesta e non ne corregge un altro: viene
 * semplicemente ignorato, e il modulo resta com'era su quella voce. Rifiutare
 * tutto per una sfumatura sbagliata costerebbe al fornitore un giro intero.
 */
function stileDa(corpo: Aspetto): Record<string, string> {
  const stile: Record<string, string> = {};
  if (COLORE.test(String(corpo.colore_pulsante ?? ""))) stile.submitColor = corpo.colore_pulsante!;
  if (COLORE.test(String(corpo.colore_testo_pulsante ?? ""))) stile.submitFontColor = corpo.colore_testo_pulsante!;
  if (COLORE.test(String(corpo.colore_etichette ?? ""))) {
    // Le etichette, i testi di aiuto e quello della privacy sono tre colori
    // distinti su HubSpot, ma per chi compila sono "il testo del modulo":
    // tenerli insieme evita tre scelte per ottenere una cosa sola.
    stile.labelTextColor = corpo.colore_etichette!;
    stile.helpTextColor = corpo.colore_etichette!;
    stile.legalConsentTextColor = corpo.colore_etichette!;
  }
  const all = String(corpo.allineamento_pulsante ?? "").trim().toLowerCase();
  if ((ALLINEAMENTI as readonly string[]).includes(all)) stile.submitAlignment = all;
  const car = String(corpo.carattere ?? "").trim().toLowerCase();
  if (CARATTERI[car]) stile.fontFamily = CARATTERI[car];
  return stile;
}

/** Dal valore di HubSpot al nome corto che la pagina mostra. */
function carattereCorto(valore: string | null | undefined): string | null {
  const v = String(valore ?? "").trim().toLowerCase();
  for (const [corto, lungo] of Object.entries(CARATTERI)) if (lungo === v) return corto;
  return v ? v.split(",")[0]!.trim() : null;
}

/** Quello che il fornitore vede di un modulo: niente id interni di HubSpot. */
function inChiaro(m: Modulo, iscritti?: { quanti: number; troncato: boolean }) {
  // SPIANATI: un campo agganciato e' un campo che il modulo chiede, anche se
  // vive dentro un altro. Senza spianare, "Nome dell'azienda" risulterebbe
  // assente e la pagina mostrerebbe la casella vuota.
  const campi = spiana(m.fieldGroups ?? []).flatMap((g) => g.fields ?? []);
  const soloConAttivita = new Set(
    (m.fieldGroups ?? []).flatMap((g) => (g.fields ?? []).flatMap((c) => dipendentiDi(c).map((d) => d.name)))
  );
  const refresh = campi.find((c) => c.name === "id_campagna_refresh");
  return {
    id: m.id,
    nome: m.name,
    creato: m.createdAt ?? null,
    aggiornato: m.updatedAt ?? null,
    campagna: refresh?.defaultValue ?? null,
    // TRE STATI, NON DUE. In prova la campagna e' il nome piu' la coda; in
    // produzione e' il nome esatto. Qualsiasi altra cosa e' un guasto, e
    // vuol dire che le conversioni stanno finendo su un'etichetta che
    // nessuno guarda: la pagina lo dice in rosso.
    in_prova: inProva(m),
    campagna_allineata: (refresh?.defaultValue ?? "") === m.name,
    // Finche' porta `_test` il nome si cambia liberamente: quello che ha
    // raccolto va staccato comunque, al passaggio in produzione.
    rinominabile: inProva(m),
    dopo_invio: m.configuration?.postSubmitAction?.value ?? null,
    tipo_dopo_invio: m.configuration?.postSubmitAction?.type ?? null,
    bottone: m.displayOptions?.submitButtonText ?? null,
    colore_pulsante: m.displayOptions?.style?.submitColor ?? null,
    colore_testo_pulsante: m.displayOptions?.style?.submitFontColor ?? null,
    colore_etichette: m.displayOptions?.style?.labelTextColor ?? null,
    allineamento_pulsante: m.displayOptions?.style?.submitAlignment ?? null,
    carattere: carattereCorto(m.displayOptions?.style?.fontFamily),
    domande: campi.filter((c) => !c.hidden).map((c) => ({
      nome: c.name,
      etichetta: c.label,
      obbligatoria: c.required,
      // La pagina lo dice a chi guarda: questa non la vedono tutti.
      condizionata: soloConAttivita.has(c.name)
    })),
    // Le scelte che si fanno alla nascita e che ora si possono rifare.
    telefono: campi.some((c) => c.name === "phone"),
    azienda: haAzienda(m.fieldGroups ?? []),
    privacy: (m.legalConsentOptions?.type ?? "") !== "none",
    iscritti: iscritti ? iscritti.quanti : null,
    iscritti_almeno: iscritti ? iscritti.troncato : false,
    incorpora:
      `<script src="https://js-${REGIONE}.hsforms.net/forms/embed/v2.js"></script>\n` +
      `<script>\n  hbspt.forms.create({ region: "${REGIONE}", portalId: "${PORTALE}", formId: "${m.id}" });\n</script>`
  };
}

function errore(e: unknown) {
  const perche = e instanceof Error ? e.message : String(e);
  if (perche === "FUORI_PERIMETRO") {
    return NextResponse.json({ errore: "modulo fuori dal perimetro" }, { status: 403 });
  }
  console.error("[squadre/moduli]", perche);
  return NextResponse.json({ errore: perche }, { status: 502 });
}

/** ELENCO. */
export async function GET(req: NextRequest) {
  if (!autorizzato(req)) return NextResponse.json({ errore: "non autorizzato" }, { status: 401 });
  const prefisso = perimetroDi(req.nextUrl.searchParams.get("prefisso"));
  if (!prefisso) return NextResponse.json({ errore: "serve prefisso, almeno 4 caratteri" }, { status: 400 });
  try {
    const miei = (await tuttiIModuli())
      .filter((m) => (m.name ?? "").toLowerCase().startsWith(prefisso))
      .sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));
    // I moduli si leggono tutti insieme: la lista li da' gia' completi di
    // campi e configurazione, quindi non serve una chiamata per ciascuno.
    // Gli iscritti si chiedono solo per i moduli del fornitore, che sono una
    // manciata: una chiamata ciascuno, non una per ognuno dei 1.192.
    const conIscritti = await Promise.all(
      miei.map(async (m) => inChiaro(m, await iscrittiDi(m.id)))
    );
    return NextResponse.json(
      { prefisso, moduli: conIscritti, portale: PORTALE, regione: REGIONE },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (e) {
    return errore(e);
  }
}

/** CREAZIONE: un modulo nuovo, col prefisso imposto e la campagna gia' dentro. */
export async function POST(req: NextRequest) {
  if (!autorizzato(req)) return NextResponse.json({ errore: "non autorizzato" }, { status: 401 });
  let corpo: {
    prefisso?: string;
    nome?: string;
    dopo_invio?: string;
    bottone?: string;
    colore_pulsante?: string;
    colore_testo_pulsante?: string;
    colore_etichette?: string;
    allineamento_pulsante?: string;
    carattere?: string;
    telefono?: boolean;
    azienda?: boolean;
    privacy?: boolean;
    domande?: string[];
    testi?: Record<string, string>;
  };
  try {
    corpo = await req.json();
  } catch {
    return NextResponse.json({ errore: "corpo non valido" }, { status: 400 });
  }
  const prefisso = perimetroDi(corpo.prefisso ?? null);
  if (!prefisso) return NextResponse.json({ errore: "serve prefisso, almeno 4 caratteri" }, { status: 400 });
  const scelto = nomeCompleto(prefisso, corpo.nome ?? "");
  // Nasce sempre in prova: il nome porta la coda, e la campagna e' il nome.
  const nome = `${senzaCoda(scelto)}${CODA_PROVA}`;
  if (senzaCoda(scelto).length <= prefisso.length) {
    return NextResponse.json({ errore: "serve un nome per la campagna" }, { status: 400 });
  }

  // IL NOME DECIDE LA SQUADRA, E NON SOLO IL PERIMETRO. La categoria si legge
  // per sottostringa e vince la prima riga dell'elenco: siccome "div_coach_",
  // "imprenditoria_" e "mbe_mktg_" stanno PRIMA di "mbe_mngt_", una campagna
  // chiamata "lms_mbe_mngt_mmp_imprenditoria_2027" finisce in Imprenditoria -
  // provato il 21 dicembre 2026 - e i suoi lead escono dalla squadra
  // Management pur stando nel perimetro del fornitore. Qui si ferma prima che
  // nasca, perche' dopo si correggerebbe solo creando un modulo nuovo.
  const attesa = guessCategoria(prefisso);
  const avrebbe = guessCategoria(senzaCoda(nome));
  if (avrebbe !== attesa) {
    return NextResponse.json(
      {
        errore: `questo nome porterebbe la campagna in "${avrebbe}" invece che in "${attesa}": ` +
          `cambia la parola che la dirotta`,
        categoria_attesa: attesa,
        categoria_ottenuta: avrebbe
      },
      { status: 400 }
    );
  }

  const dopoInvio = (corpo.dopo_invio ?? "").trim();
  if (dopoInvio && !/^https:\/\//i.test(dopoInvio)) {
    return NextResponse.json({ errore: "l'indirizzo dopo l'invio deve cominciare con https://" }, { status: 400 });
  }

  // LE DOMANDE DI QUALIFICA SI SCELGONO GIA' ALLA NASCITA, e si cambiano
  // anche dopo dalla scheda: qui si controlla solo che siano di quelle che
  // esistono e che il testo sia presentabile, perche' un modulo nato storto
  // si raddrizza solo rifacendolo.
  const scelte = Array.isArray(corpo.domande) ? corpo.domande : [];
  for (const n of [...scelte, ...Object.keys(corpo.testi ?? {})]) {
    if (!DOMANDE.some((d) => d.nome === n)) {
      return NextResponse.json({ errore: `la domanda "${n}" non esiste` }, { status: 400 });
    }
  }
  for (const v of Object.values(corpo.testi ?? {})) {
    if (!testoDomanda(v)) {
      return NextResponse.json(
        { errore: "il testo di una domanda e' una riga sola, senza < >, al massimo 120 caratteri" },
        { status: 400 }
      );
    }
  }
  const daCreare = DOMANDE.filter((d) => scelte.includes(d.nome));
  let opzioni: Record<string, Opzione[]> = {};
  if (daCreare.length) {
    try {
      opzioni = await opzioniDelleDomande(daCreare.map((d) => d.nome));
    } catch (e) {
      return errore(e);
    }
    const vuote = daCreare.filter((d) => !(opzioni[d.nome] ?? []).length);
    if (vuote.length) {
      return NextResponse.json(
        { errore: `queste domande non hanno risposte possibili su HubSpot: ${vuote.map((d) => d.nome).join(", ")}` },
        { status: 409 }
      );
    }
  }
  const gruppiDomande = daCreare.map((d) =>
    gruppo([campoDomanda(d, testoDomanda(corpo.testi?.[d.nome]) ?? d.testo, opzioni)])
  );

  const ora = new Date().toISOString();
  const nuovo: Record<string, unknown> & { fieldGroups: Gruppi } = {
    name: nome,
    formType: "hubspot",
    // HubSpot vuole queste due anche in creazione: senza, risponde 400
    // "Some required fields were not set: [createdAt]". Le riscrive da se'.
    createdAt: ora,
    updatedAt: ora,
    archived: false,
    fieldGroups: [
      gruppo([campo("firstname", "single_line_text", "Nome"), campo("lastname", "single_line_text", "Cognome")]),
      gruppo([campo("email", "email", "Email")]),
      ...(corpo.telefono === false ? [] : [gruppo([campo("phone", "phone", "Telefono")])]),
      // IL NOME DELL'AZIENDA e' l'unico dato di sempre che non si chiede
      // sempre: `company` e' una proprieta' di serie di HubSpot, non costa un
      // posto nel tetto delle mille, ma ha senso solo dove si parla a chi
      // un'attivita' ce l'ha gia'. Quindi spento se nessuno lo chiede.
      ...gruppiDomande,
      gruppo([
        // I TRE NASCOSTI DEI NOSTRI MODULI. Sugli ultimi 40 creati:
        // `referral` 28 volte, `id_campagna_refresh` 27, `id_campagna` 16.
        // Il primo e' l'attribuzione vera - da li' la Dashboard capisce di
        // quale campagna e' il contatto - e vale il nome del modulo.
        campo("id_campagna_refresh", "single_line_text", "Campagna", false, true, nome),
        campo("referral", "single_line_text", "Referral", false, true),
        { ...campo("id_campagna", "multiple_checkboxes", "Campagne", false, true), validation: undefined }
      ])
    ],
    configuration: {
      language: "it",
      cloneable: true,
      editable: true,
      archivable: true,
      recaptchaEnabled: false,
      notifyContactOwner: false,
      createNewContactForNewEmail: false,
      prePopulateKnownValues: true,
      allowLinkToResetKnownValues: false,
      postSubmitAction: dopoInvio
        ? { type: "redirect_url", value: dopoInvio }
        : { type: "thank_you", value: "Grazie, ti ricontattiamo a breve." }
    },
    displayOptions: {
      renderRawHtml: false,
      theme: "default_style",
      submitButtonText: (corpo.bottone ?? "").trim() || "Invia",
      style: stileDa(corpo),
      cssClass: ""
    },
    legalConsentOptions: corpo.privacy === false ? { type: "none" } : CONSENSO
  };

  // I CAMPI CHE SI CHIEDONO SOLO A CHI HA UN'ATTIVITA' entrano dentro la loro
  // domanda adesso, che il modulo e' completo: prima non c'era niente a cui
  // agganciarli.
  try {
    nuovo.fieldGroups = await annida(sistemaAzienda(nuovo.fieldGroups, corpo.azienda === true));
  } catch (e) {
    return errore(e);
  }

  try {
    const creato = await hs<Modulo>("POST", "/marketing/v3/forms", nuovo);
    scordaLElenco();
    return NextResponse.json({ modulo: inChiaro(creato) }, { status: 201 });
  } catch (e) {
    return errore(e);
  }
}

/** MODIFICA: quello che cambia da una campagna all'altra, non il nome. */
export async function PATCH(req: NextRequest) {
  if (!autorizzato(req)) return NextResponse.json({ errore: "non autorizzato" }, { status: 401 });
  let corpo: {
    prefisso?: string;
    id?: string;
    dopo_invio?: string;
    bottone?: string;
    colore_pulsante?: string;
    colore_testo_pulsante?: string;
    colore_etichette?: string;
    allineamento_pulsante?: string;
    carattere?: string;
    nome?: string;
    produzione?: boolean;
    telefono?: boolean;
    azienda?: boolean;
    privacy?: boolean;
    domande?: string[];
    testi?: Record<string, string>;
  };
  try {
    corpo = await req.json();
  } catch {
    return NextResponse.json({ errore: "corpo non valido" }, { status: 400 });
  }
  const prefisso = perimetroDi(corpo.prefisso ?? null);
  if (!prefisso) return NextResponse.json({ errore: "serve prefisso, almeno 4 caratteri" }, { status: 400 });
  if (!corpo.id) return NextResponse.json({ errore: "serve l'id del modulo" }, { status: 400 });

  const dopoInvio = (corpo.dopo_invio ?? "").trim();
  if (dopoInvio && !/^https:\/\//i.test(dopoInvio)) {
    return NextResponse.json({ errore: "l'indirizzo dopo l'invio deve cominciare con https://" }, { status: 400 });
  }

  try {
    const m = await moduloDelPerimetro(corpo.id, prefisso);
    const patch: Record<string, unknown> = {};

    // IL NOME si cambia solo finche' il modulo e' in prova: dopo, quel nome
    // e' gia' scritto sui contatti raccolti e nel foglio della spesa.
    const nomeNuovo = (corpo.nome ?? "").trim() ? nomeCompleto(prefisso, corpo.nome ?? "") : "";
    if (nomeNuovo && nomeNuovo !== m.name) {
      if (!inProva(m)) {
        return NextResponse.json(
          {
            errore:
              "questo modulo e' gia' in produzione: il suo nome e' la campagna, ed e' scritto sui contatti " +
              "che ha raccolto e nel foglio della spesa. Per cambiarlo, scrivi a chi segue la Dashboard."
          },
          { status: 409 }
        );
      }
      if (nomeNuovo.length <= prefisso.length) {
        return NextResponse.json({ errore: "serve un nome per la campagna" }, { status: 400 });
      }
      const attesa = guessCategoria(prefisso);
      const avrebbe = guessCategoria(senzaCoda(nomeNuovo));
      if (avrebbe !== attesa) {
        return NextResponse.json(
          { errore: `questo nome porterebbe la campagna in "${avrebbe}" invece che in "${attesa}": cambia la parola che la dirotta` },
          { status: 400 }
        );
      }
      const conCoda = `${senzaCoda(nomeNuovo)}${CODA_PROVA}`;
      patch.name = conCoda;
      patch.fieldGroups = conCampagna(m, conCoda);
    }

    // IL PASSAGGIO IN PRODUZIONE: da qui in poi quello che il modulo raccoglie
    // entra nella campagna vera. Dalla pagina non si torna indietro, perche'
    // rimettere in prova vorrebbe dire staccare dalla campagna gente che ci e'
    // gia' entrata.
    let staccati: Record<string, number> | null = null;
    if (corpo.produzione === true) {
      if (!inProva(m)) {
        return NextResponse.json({ errore: "questo modulo e' gia' in produzione" }, { status: 409 });
      }
      const inPiedi = (patch.name as string) ?? m.name;
      const nomeFinale = senzaCoda(inPiedi);
      patch.name = nomeFinale;
      patch.fieldGroups = conCampagna(m, nomeFinale);
      // Prima si stacca cio' che la prova ha raccolto, poi si rinomina: se
      // qualcosa andasse storto a meta', meglio un modulo ancora in prova con
      // le sue righe gia' staccate che una campagna vera piena di finti.
      staccati = await svuotaCampagna(inPiedi);
      // ...e poi chi la ricerca non ha ancora visto.
      const freschi = await staccaDalleCompilazioni(corpo.id, inPiedi);
      if (freschi) {
        staccati["contacts.id_campagna_refresh"] = Math.max(
          staccati["contacts.id_campagna_refresh"] ?? 0,
          freschi
        );
      }
    }

    // I DATI RICHIESTI SI CAMBIANO ANCHE DOPO. Il campo si aggiunge o si
    // toglie dai gruppi che il modulo ha gia': il codice incollato sulla
    // landing non cambia, e chi ha gia' compilato resta dov'e'. Togliere il
    // telefono non cancella i numeri raccolti: smette solo di chiederlo.
    if (typeof corpo.telefono === "boolean") {
      const base = spiana((patch.fieldGroups as Modulo["fieldGroups"]) ?? m.fieldGroups ?? []);
      const gia = base.some((g) => (g.fields ?? []).some((c) => c.name === "phone"));
      if (corpo.telefono && !gia) {
        const dopoEmail = base.findIndex((g) => (g.fields ?? []).some((c) => c.name === "email"));
        const nuovi = [...base];
        nuovi.splice(dopoEmail < 0 ? nuovi.length : dopoEmail + 1, 0, gruppo([campo("phone", "phone", "Telefono")]));
        patch.fieldGroups = nuovi;
      } else if (!corpo.telefono && gia) {
        patch.fieldGroups = base
          .map((g) => ({ ...g, fields: (g.fields ?? []).filter((c) => c.name !== "phone") }))
          .filter((g) => (g.fields ?? []).length > 0);
      }
    }

    // LE DOMANDE DI QUALIFICA: quali chiedere, e con che parole.
    if (Array.isArray(corpo.domande) || corpo.testi) {
      const base = spiana((patch.fieldGroups as Modulo["fieldGroups"]) ?? m.fieldGroups ?? []);
      let gruppi = base.map((g) => ({ ...g, fields: [...(g.fields ?? [])] }));

      // IL TESTO si riscrive dove la domanda c'e' gia'.
      if (corpo.testi) {
        for (const [nome, valore] of Object.entries(corpo.testi)) {
          if (!DOMANDE.some((d) => d.nome === nome)) {
            return NextResponse.json({ errore: `la domanda "${nome}" non esiste` }, { status: 400 });
          }
          const testo = testoDomanda(valore);
          if (!testo) {
            return NextResponse.json(
              { errore: "il testo di una domanda e' una riga sola, senza < >, al massimo 120 caratteri" },
              { status: 400 }
            );
          }
          gruppi = gruppi.map((g) => ({
            ...g,
            fields: (g.fields ?? []).map((c) => (c.name === nome ? { ...c, label: testo } : c))
          }));
        }
      }

      // QUALI CHIEDERE: l'elenco che arriva e' quello che resta.
      if (Array.isArray(corpo.domande)) {
        const volute = corpo.domande;
        for (const n of volute) {
          if (!DOMANDE.some((d) => d.nome === n)) {
            return NextResponse.json({ errore: `la domanda "${n}" non esiste` }, { status: 400 });
          }
        }
        gruppi = gruppi
          .map((g) => ({
            ...g,
            fields: (g.fields ?? []).filter(
              (c) => !DOMANDE.some((d) => d.nome === c.name) || volute.includes(c.name)
            )
          }))
          .filter((g) => (g.fields ?? []).length > 0);
        const presenti = gruppi.flatMap((g) => g.fields ?? []).map((c) => c.name);
        const daMettere = DOMANDE.filter((d) => volute.includes(d.nome) && !presenti.includes(d.nome));
        if (daMettere.length) {
          const opzioni = await opzioniDelleDomande(daMettere.map((d) => d.nome));
          const vuote = daMettere.filter((d) => !(opzioni[d.nome] ?? []).length);
          if (vuote.length) {
            return NextResponse.json(
              { errore: `queste domande non hanno risposte possibili su HubSpot: ${vuote.map((d) => d.nome).join(", ")}` },
              { status: 409 }
            );
          }
          gruppi.push(
            ...daMettere.map((d) =>
              gruppo([campoDomanda(d, testoDomanda(corpo.testi?.[d.nome]) ?? d.testo, opzioni)])
            )
          );
        }

        // L'ORDINE E' SEMPRE QUELLO DELLA LISTA. Senza questo, una domanda
        // tolta e rimessa finirebbe in fondo, dopo le altre: il modulo
        // chiederebbe il fatturato dopo i problemi solo perche' qualcuno ha
        // tolto la spunta e l'ha rimessa. I dati di sempre restano in testa e
        // i campi nascosti in coda, dove il modulo li vuole.
        const nascosti = gruppi.filter((g) => (g.fields ?? []).length > 0 && (g.fields ?? []).every((c) => c.hidden));
        const quale = (g: (typeof gruppi)[number]) =>
          DOMANDE.findIndex((d) => (g.fields ?? []).some((c) => c.name === d.nome));
        const diQualifica = gruppi.filter((g) => !nascosti.includes(g) && quale(g) >= 0);
        const sempre = gruppi.filter((g) => !nascosti.includes(g) && !diQualifica.includes(g));
        diQualifica.sort((x, y) => quale(x) - quale(y));
        gruppi = [...sempre, ...diQualifica, ...nascosti];
      }
      patch.fieldGroups = gruppi;
    }

    /*
     * L'ULTIMO PASSO SUI CAMPI, E DEV'ESSERE L'ULTIMO.
     *
     * Qui si decide dove sta il nome dell'azienda e si rimettono dentro la
     * loro domanda i campi che si chiedono solo a chi un'attivita' ce l'ha.
     * Va fatto dopo le domande, non prima: togliere o rimettere la domanda
     * sul tipo di attivita' cambia se quei campi hanno ancora un padre, e
     * chi l'ha toccata per ultimo decide.
     *
     * Si entra qui solo se i campi sono stati toccati: un PATCH di soli
     * colori non deve riscrivere i campi del modulo.
     */
    if (patch.fieldGroups) {
      const vuoleAzienda =
        typeof corpo.azienda === "boolean" ? corpo.azienda : haAzienda(m.fieldGroups ?? []);
      patch.fieldGroups = await annida(
        sistemaAzienda(patch.fieldGroups as Gruppi, vuoleAzienda)
      );
    } else if (typeof corpo.azienda === "boolean") {
      patch.fieldGroups = await annida(
        sistemaAzienda(spiana(m.fieldGroups ?? []), corpo.azienda)
      );
    }

    // LE CASELLE DEL CONSENSO sono un blocco solo: o c'e' quello nostro, con
    // il link alla Privacy Policy, o non c'e' niente.
    if (typeof corpo.privacy === "boolean") {
      const gia = (m.legalConsentOptions?.type ?? "") !== "none";
      if (corpo.privacy !== gia) {
        patch.legalConsentOptions = corpo.privacy ? CONSENSO : { type: "none" };
      }
    }

    if (dopoInvio) {
      patch.configuration = { ...m.configuration, postSubmitAction: { type: "redirect_url", value: dopoInvio } };
    }
    if ((corpo.bottone ?? "").trim()) {
      patch.displayOptions = { ...m.displayOptions, submitButtonText: (corpo.bottone ?? "").trim() };
    }
    // L'ASPETTO SI SOVRAPPONE, NON SI SOSTITUISCE. HubSpot riscrive tutto il
    // blocco `style` con quello che gli arriva: mandare solo il colore nuovo
    // cancellerebbe gli altri, che nessuno ha chiesto di cambiare.
    const stile = stileDa(corpo);
    if (Object.keys(stile).length) {
      const gia = (patch.displayOptions ?? m.displayOptions ?? {}) as Record<string, unknown>;
      patch.displayOptions = {
        ...gia,
        style: { ...((m.displayOptions?.style ?? {}) as Record<string, string>), ...stile }
      };
    }
    if (!Object.keys(patch).length) {
      return NextResponse.json({ errore: "niente da cambiare" }, { status: 400 });
    }
    const aggiornato = await hs<Modulo>("PATCH", `/marketing/v3/forms/${encodeURIComponent(corpo.id)}`, patch);
    scordaLElenco();
    return NextResponse.json({
      modulo: inChiaro(aggiornato, await iscrittiDi(corpo.id)),
      ...(staccati ? { staccati } : {})
    });
  } catch (e) {
    return errore(e);
  }
}

/**
 * ARCHIVIAZIONE. Da HubSpot il modulo sparisce dall'elenco e dall'API: resta
 * negli eliminati di recente, da dove lo si ripesca solo dall'interfaccia.
 * Un modulo gia' incollato in una pagina smette di funzionare, quindi la
 * conferma la chiede la pagina prima di arrivare qui.
 */
export async function DELETE(req: NextRequest) {
  if (!autorizzato(req)) return NextResponse.json({ errore: "non autorizzato" }, { status: 401 });
  const q = req.nextUrl.searchParams;
  const prefisso = perimetroDi(q.get("prefisso"));
  const id = q.get("id");
  if (!prefisso) return NextResponse.json({ errore: "serve prefisso, almeno 4 caratteri" }, { status: 400 });
  if (!id) return NextResponse.json({ errore: "serve l'id del modulo" }, { status: 400 });
  try {
    const m = await moduloDelPerimetro(id, prefisso);
    await hs("DELETE", `/marketing/v3/forms/${encodeURIComponent(id)}`);
    scordaLElenco();
    return NextResponse.json({ archiviato: m.name });
  } catch (e) {
    return errore(e);
  }
}
