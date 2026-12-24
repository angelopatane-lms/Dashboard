/**
 * I MODULI DI HUBSPOT, LETTI UNA VOLTA SOLA PER TUTTI.
 *
 * Due rotte hanno bisogno degli stessi moduli: quella che li fa gestire al
 * fornitore e quella che riempie la colonna Volume della tabella campagne.
 * Leggerli due volte vorrebbe dire scorrere due volte i 1.192 moduli del
 * portale - l'API non filtra per nome - e sono tredici secondi a giro,
 * misurati. Qui stanno in un posto solo, con una cache sola.
 */
const HUBSPOT = "https://api.hubapi.com";

export type Campo = {
  name: string;
  label?: string;
  fieldType?: string;
  objectTypeId?: string;
  required?: boolean;
  hidden?: boolean;
  defaultValue?: string;
  [k: string]: unknown;
};

export type Modulo = {
  id: string;
  name: string;
  createdAt?: string;
  updatedAt?: string;
  fieldGroups?: Array<{ fields?: Campo[] } & Record<string, unknown>>;
  legalConsentOptions?: { type?: string } & Record<string, unknown>;
  configuration?: Record<string, unknown> & {
    postSubmitAction?: { type: string; value?: string };
  };
  displayOptions?: Record<string, unknown> & {
    submitButtonText?: string;
    style?: Record<string, string>;
  };
};

export async function hs<T>(metodo: string, percorso: string, corpo?: unknown): Promise<T> {
  const token = process.env.HUBSPOT_PRIVATE_APP_TOKEN;
  if (!token) throw new Error("HUBSPOT_PRIVATE_APP_TOKEN non impostata");
  // UN 403 SUBITO DOPO UN AMBITO NUOVO NON E' UN NO. HubSpot impiega un minuto
  // a propagarlo e nel frattempo risponde a macchia: misurato il 21 dicembre
  // 2026, un giro su due. Si riprova due volte prima di arrendersi.
  for (let tentativo = 0; ; tentativo++) {
    const r = await fetch(`${HUBSPOT}${percorso}`, {
      method: metodo,
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      cache: "no-store",
      body: corpo === undefined ? undefined : JSON.stringify(corpo)
    });
    if (r.ok) {
      const testo = await r.text();
      return (testo ? JSON.parse(testo) : {}) as T;
    }
    if ((r.status === 403 || r.status === 429) && tentativo < 2) {
      await new Promise((ok) => setTimeout(ok, 2000 * (tentativo + 1)));
      continue;
    }
    const dettaglio = await r.text();
    let messaggio = dettaglio.slice(0, 200);
    try {
      messaggio = (JSON.parse(dettaglio) as { message?: string }).message ?? messaggio;
    } catch {
      /* il corpo non era JSON: tiene il testo */
    }
    throw new Error(`HubSpot ${r.status}: ${messaggio}`);
  }
}

let CACHE: { quando: number; moduli: Modulo[] } | null = null;
const CACHE_MS = 5 * 60 * 1000;

/** Da chiamare dopo ogni scrittura: il giro dopo torna a leggere HubSpot. */
export function scordaLElenco() {
  CACHE = null;
}

export async function leggiTuttiIModuli(): Promise<Modulo[]> {
  const out: Modulo[] = [];
  let after: string | undefined;
  for (let pagina = 0; pagina < 30; pagina++) {
    const d = await hs<{ results?: Modulo[]; paging?: { next?: { after?: string } } }>(
      "GET",
      `/marketing/v3/forms?limit=100${after ? `&after=${encodeURIComponent(after)}` : ""}`
    );
    out.push(...(d.results ?? []));
    after = d.paging?.next?.after;
    if (!after) break;
  }
  return out;
}

export async function tuttiIModuli(): Promise<Modulo[]> {
  if (CACHE && Date.now() - CACHE.quando < CACHE_MS) return CACHE.moduli;
  const freschi = await leggiTuttiIModuli();
  CACHE = { quando: Date.now(), moduli: freschi };
  return freschi;
}

/** Quelli di un perimetro, archiviati esclusi perche' l'elenco non li porta. */
export async function moduliDelPerimetro(prefisso: string): Promise<Modulo[]> {
  const p = prefisso.toLowerCase();
  return (await tuttiIModuli()).filter((m) => (m.name ?? "").toLowerCase().startsWith(p));
}

type Invio = { submittedAt?: number };

/**
 * QUANTE VOLTE QUEL MODULO E' STATO COMPILATO, DENTRO IL PERIODO.
 *
 * E' il Volume della tabella: non le persone, ma le compilazioni - la stessa
 * persona che si iscrive a due webinar vale due. Gli invii arrivano dal piu'
 * recente al piu' vecchio, quindi si scende finche' non si esce dal periodo
 * e li' ci si ferma: per una campagna di ieri bastano una o due pagine.
 *
 * IL TETTO. Venti pagine da cinquanta, cioe' mille compilazioni per modulo e
 * per periodo. Oltre, il numero esce con `troncato` e la pagina lo dira': un
 * conteggio che si ferma e lo dichiara e' piu' onesto di una rotta che va in
 * timeout e non mostra niente.
 */
export async function compilazioniNelPeriodo(
  id: string,
  daMs: number,
  aMs: number
): Promise<{ quante: number; troncato: boolean }> {
  let quante = 0;
  let after: string | undefined;
  try {
    for (let pagina = 0; pagina < 20; pagina++) {
      const d = await hs<{ results?: Invio[]; paging?: { next?: { after?: string } } }>(
        "GET",
        `/form-integrations/v1/submissions/forms/${encodeURIComponent(id)}?limit=50${
          after ? `&after=${encodeURIComponent(after)}` : ""
        }`
      );
      const invii = d.results ?? [];
      let uscito = false;
      for (const i of invii) {
        const q = Number(i.submittedAt ?? 0);
        if (!q) continue;
        if (q < daMs) {
          uscito = true;
          break;
        }
        if (q <= aMs) quante += 1;
      }
      after = d.paging?.next?.after;
      if (uscito || !after || !invii.length) return { quante, troncato: false };
    }
    return { quante, troncato: true };
  } catch (e) {
    // Un modulo appena nato puo' non avere ancora la sua casella degli invii.
    console.error("[squadre/moduli] compilazioni", e instanceof Error ? e.message : String(e));
    return { quante, troncato: false };
  }
}
