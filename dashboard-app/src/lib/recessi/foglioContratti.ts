import crypto from "crypto";

/**
 * "RECESSO" NELLA COLONNA STATO DEL FOGLIO DEI CONTRATTI.
 *
 * PERCHE' NON BASTA HUBSPOT. Il foglio "Contratti da Iframe" e' quello che
 * guardano le persone: la colonna C si colora da sola - verde Completato,
 * rosso Annullato, grigio Bozza e Aperto - ed e' li' che si vede a colpo
 * d'occhio quali contratti valgono. Un receduto che resta "Completato" li'
 * dentro e' verde come gli altri.
 *
 * "RECESSO" E NON "ANNULLATO", scelta di Angelo del 19 dicembre 2026. In
 * quella colonna "Annullato" e' gia' occupato: lo scrive il flusso dei
 * contratti quando un contratto viene RIFATTO. Con una parola sola, un
 * contratto sostituito e uno restituito sarebbero indistinguibili proprio
 * nella colonna che serve a filtrarli. E dal 19 dicembre 2026 hanno anche due
 * colori: "Recesso" rosso e "Annullato" un verde smorzato, perche' gli Annullato
 * nel foglio sono 539 piu' 68 e un receduto in mezzo a quelli si deve trovare.
 *
 * L'AGGANCIO E' L'ID DEL RECORD CONTRATTO. Il foglio non ha una colonna con
 * l'id della trattativa, ma ha "ID Contratto" in colonna U, e quel numero e'
 * l'id del record su HubSpot: `id_contratto` e `hs_object_id` sono lo stesso
 * valore. Si usa l'id del record e non la proprieta' perche' la proprieta' e'
 * compilata solo su 23 contratti receduti su 96, mentre l'id ce l'hanno tutti.
 *
 * DUE SCHEDE, non una: "Contratti" e "ICMD 14" hanno la stessa struttura e le
 * stesse regole di colore.
 */

const API = "https://sheets.googleapis.com/v4/spreadsheets";
const FOGLIO = "1ufQBMqxMYrTamPLBsfss4KKM4HuKYiIrIw0pktdHzS0";
const SCHEDE = ["Contratti", "ICMD 14"];
const RECESSO = "Recesso";
/** Gli stati che dicono "questo contratto non vale piu'": non si scrive sopra. */
const MORTI = ["Annullato", RECESSO];

const base64url = (v: Buffer | string) =>
  Buffer.from(v).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/**
 * Il token con il permesso di SCRIVERE.
 *
 * Non si riusa quello di `foglioMary`: quello nasce con lo scope di sola
 * lettura, e Google non lo allarga dopo. Stesso account di servizio, scope
 * diverso.
 */
let ricordo: { token: string; scade: number } | null = null;

async function token(): Promise<string> {
  if (ricordo && ricordo.scade > Date.now() + 60_000) return ricordo.token;
  const grezzo = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
  if (!grezzo) throw new Error("GOOGLE_SERVICE_ACCOUNT_JSON non impostata");
  const testo = grezzo.trim().startsWith("{") ? grezzo : Buffer.from(grezzo, "base64").toString("utf8");
  const c = JSON.parse(testo) as { client_email?: string; private_key?: string };
  if (!c.client_email || !c.private_key) throw new Error("account di servizio incompleto");

  const ora = Math.floor(Date.now() / 1000);
  const testa = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const corpo = base64url(
    JSON.stringify({
      iss: c.client_email,
      scope: "https://www.googleapis.com/auth/spreadsheets",
      aud: "https://oauth2.googleapis.com/token",
      iat: ora,
      exp: ora + 3600
    })
  );
  const firma = crypto.createSign("RSA-SHA256").update(`${testa}.${corpo}`).sign(c.private_key.replace(/\\n/g, "\n"));
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: `${testa}.${corpo}.${base64url(firma)}`
    })
  });
  const d = (await r.json()) as { access_token?: string; error_description?: string };
  if (!d.access_token) throw new Error(`Google non da' il token: ${d.error_description ?? "motivo ignoto"}`);
  ricordo = { token: d.access_token, scade: Date.now() + 3300_000 };
  return d.access_token;
}

export type EsitoFoglio = {
  /** Righe passate a "Recesso". */
  scritte: number;
  /** Erano gia' a "Recesso" o "Annullato": lasciate stare. */
  gia: number;
  /** Contratti che nel foglio non hanno una riga: normale per i piu' vecchi. */
  senzaRiga: number;
  /** Il foglio non e' leggibile o scrivibile da noi: il cron NON deve morire per questo. */
  saltato?: string;
};

/**
 * Scrive "Recesso" sulle righe dei contratti indicati.
 *
 * Prende gli ID dei record Contratto gia' marcati su HubSpot e cerca le loro
 * righe nel foglio. Non decide niente da sola: la decisione - quali contratti
 * sono receduti per intero - l'ha gia' presa `annullaContratti`.
 *
 * NON FA MORIRE IL CRON. Se il foglio non ci lascia entrare - oggi il service
 * account non ci ha accesso, va condiviso - torna `saltato` con il motivo e il
 * resto del giro notturno prosegue: il recesso su HubSpot e' gia' scritto, e
 * la riga del foglio si recupera la notte dopo.
 */
export async function segnaRecessoSulFoglio(idContratti: string[]): Promise<EsitoFoglio> {
  const cerca = new Set(idContratti.map(String).filter(Boolean));
  if (!cerca.size) return { scritte: 0, gia: 0, senzaRiga: 0 };

  let t: string;
  try {
    t = await token();
  } catch (e) {
    return { scritte: 0, gia: 0, senzaRiga: cerca.size, saltato: e instanceof Error ? e.message : String(e) };
  }
  const H = { Authorization: `Bearer ${t}`, "Content-Type": "application/json" };

  let scritte = 0;
  let gia = 0;
  const trovati = new Set<string>();

  for (const scheda of SCHEDE) {
    // Stato e ID Contratto insieme: due colonne lontane, una chiamata sola.
    const r = await fetch(
      `${API}/${FOGLIO}/values:batchGet?ranges=${encodeURIComponent(`${scheda}!C:C`)}&ranges=${encodeURIComponent(`${scheda}!U:U`)}`,
      { headers: H, cache: "no-store" }
    );
    if (!r.ok) {
      const perche = (await r.text()).slice(0, 120);
      return { scritte, gia, senzaRiga: cerca.size - trovati.size, saltato: `${scheda}: ${r.status} ${perche}` };
    }
    const d = (await r.json()) as { valueRanges?: { values?: string[][] }[] };
    const stati = d.valueRanges?.[0]?.values ?? [];
    const ids = d.valueRanges?.[1]?.values ?? [];

    const daScrivere: { range: string; values: string[][] }[] = [];
    for (let i = 1; i < ids.length; i++) {
      const id = String(ids[i]?.[0] ?? "").trim();
      if (!id || !cerca.has(id)) continue;
      trovati.add(id);
      const stato = String(stati[i]?.[0] ?? "").trim();
      // Non si scrive sopra un contratto gia' morto: un "Annullato" li' dentro
      // vuol dire RIFATTO, ed e' un motivo diverso che non va cancellato.
      if (MORTI.includes(stato)) { gia++; continue; }
      daScrivere.push({ range: `${scheda}!C${i + 1}`, values: [[RECESSO]] });
    }
    if (!daScrivere.length) continue;

    const u = await fetch(`${API}/${FOGLIO}/values:batchUpdate`, {
      method: "POST",
      headers: H,
      body: JSON.stringify({ valueInputOption: "RAW", data: daScrivere })
    });
    if (!u.ok) {
      const perche = (await u.text()).slice(0, 120);
      return { scritte, gia, senzaRiga: cerca.size - trovati.size, saltato: `${scheda} in scrittura: ${u.status} ${perche}` };
    }
    scritte += daScrivere.length;
  }

  return { scritte, gia, senzaRiga: cerca.size - trovati.size };
}
