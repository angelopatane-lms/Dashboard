import crypto from "crypto";

/**
 * LA SCHEDA RECESSI DEL FOGLIO DI MARY, letta con l'account di servizio.
 *
 * E' il registro vero degli storni: 192 righe da dicembre 2024, 767.193 euro.
 * Su HubSpot la fase "Richiesta rimborso" (`boom_stage = recessed`) la deve
 * marcare una persona a mano, e fino all'11 novembre 2026 risultava messa su
 * tre casi in tutta la storia - cioe' la colonna Storni delle pagine squadre
 * diceva sempre zero mentre i recessi c'erano.
 *
 * PERCHE' UN TOKEN FIRMATO E NON UNA FETCH NUDA. Gli altri fogli che la
 * Dashboard legge - Operatori, Hubspot User List - sono aperti a chiunque
 * abbia il link. Questo no: e' di un Gmail fuori dominio e sta "Con
 * limitazioni", condiviso in lettura con l'account di servizio
 * `video-creator@…`. Serve un JWT RS256 scambiato per un access token, ed e'
 * la stessa firma che fanno il Bot Slack e la Prenotazione Advisor.
 *
 * SENZA `sub`, pero': li' l'account impersona info@leonardoleone.it per
 * vedere le agende aziendali (delega di dominio), qui il foglio e' condiviso
 * con l'account in persona e la delega non c'entra. Chiedere la delega su un
 * indirizzo fuori dominio fallisce con `unauthorized_client`.
 */

const FOGLIO = "1QT_fiYdfXLmIn_-JrZTnUSflqyfYJQO3DoTWa4KmEZ8";
const SCHEDA = "Recessi";
const SCOPE = "https://www.googleapis.com/auth/spreadsheets.readonly";

export type RigaRecesso = {
  /** La riga nel foglio, per ritrovarla: 1 e' l'intestazione. */
  riga: number;
  advisor: string;
  nome: string;
  /**
   * LA COLONNA D, "MAIL". Era vuota su tutte e 195 le righe fino al 16
   * dicembre 2026; il 17 ne sono state scritte 155, ricavate dalle schede
   * mensili del foglio stesso e, per quelle che li' non c'erano, da HubSpot
   * passando per Contratti e Paganti. L'aggancio e' passato da solo
   * dall'omonimia del nome all'uguaglianza dell'indirizzo: le righe
   * agganciate sono salite da 110 a 139 e le ambigue sono scese a zero.
   * Vedi `agganciaRecessi`.
   */
  email: string;
  importo: number;
  percorso: string;
  /** Compilata su poche righe, ma quando c'e' aiuta a scegliere il Boom. */
  dataPagamento: string;
  /**
   * LA COLONNA I, "DATA RICHIESTA": quando la riga e' entrata nell'elenco.
   *
   * NON E' IL RIMBORSO, ed e' proprio questo il punto. Mary considera recesso
   * una persona gia' dal momento in cui la scrive, ma i soldi escono dopo: in
   * mediana dodici giorni dopo, in un caso centodue. Angelo ha chiesto questa
   * colonna a Mary apposta per tenere separati i due momenti.
   *
   * SI LEGGE MA NON SI SCRIVE SU HUBSPOT: serve a sapere che un recesso e'
   * gia' dichiarato anche quando i soldi non sono ancora usciti.
   */
  dataRichiesta: string;
  /**
   * LA COLONNA J, "DATA RIMBORSO": quando i soldi sono usciti davvero.
   *
   * E' LEI A DECIDERE IN CHE MESE UN RECESSO TOGLIE I SOLDI, deciso da Angelo
   * il 17 dicembre 2026: si toglie nel mese in cui escono, non in quello
   * della vendita - cosi' i mesi gia' chiusi e gia' mandati al CEO non
   * cambiano a posteriori - e nemmeno in quello in cui lo scopriamo noi,
   * che sarebbe sempre dicembre per tutti.
   *
   * STAVA IN I FINO AL 22 DICEMBRE 2026, e il codice la leggeva li'. Poi DATA
   * RICHIESTA si e' infilata in I e ha spostato questa in J, ma la lettura e'
   * rimasta ferma: su HubSpot e' finita la data della richiesta al posto di
   * quella del rimborso, e su 49 righe - 198.520 euro - le due cadono in mesi
   * diversi, cioe' lo storno pesava sul mese sbagliato. SE MARY AGGIUNGE
   * UN'ALTRA COLONNA IN MEZZO, QUESTA E' LA PRIMA RIGA DA GUARDARE.
   *
   * LA COLONNA K, "ESEGUITO", NON SI LEGGE. Direbbe la stessa cosa in forma
   * di spunta, ma Mary non la sta usando: al 17 dicembre 2026 risultavano
   * TRUE solo 72 righe su 206 e nessuna dopo novembre 2025, mentre tutte le
   * righe dell'elenco sono rimborsi eseguiti. Una colonna che non viene
   * aggiornata non e' un dato, e' una trappola.
   *
   * VUOTA SU 76 RIGHE su 208 al 22 dicembre: finche' manca, il recesso si
   * registra lo stesso - la fase - ma l'importo no, perche' non saprebbe in
   * che mese pesare. Il giro notturno riprova finche' non arriva.
   */
  dataRimborso: string;
};

const base64url = (v: Buffer | string) =>
  Buffer.from(v).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

function credenziali(): { client_email: string; private_key: string } {
  const grezzo = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
  if (!grezzo) throw new Error("GOOGLE_SERVICE_ACCOUNT_JSON non impostata");
  const testo = grezzo.trim().startsWith("{") ? grezzo : Buffer.from(grezzo, "base64").toString("utf8");
  const c = JSON.parse(testo) as { client_email?: string; private_key?: string };
  if (!c.client_email || !c.private_key) throw new Error("account di servizio senza client_email o private_key");
  return { client_email: c.client_email, private_key: c.private_key };
}

/** Il token dura un'ora: si tiene finche' vale, meno un minuto di margine. */
let ricordo: { token: string; scade: number } | null = null;

async function accessToken(): Promise<string> {
  if (ricordo && ricordo.scade > Date.now() + 60_000) return ricordo.token;
  const c = credenziali();
  const ora = Math.floor(Date.now() / 1000);
  const testa = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const corpo = base64url(
    JSON.stringify({
      iss: c.client_email,
      scope: SCOPE,
      aud: "https://oauth2.googleapis.com/token",
      iat: ora,
      exp: ora + 3600
    })
  );
  const firma = crypto
    .createSign("RSA-SHA256")
    .update(`${testa}.${corpo}`)
    .sign(c.private_key.replace(/\\n/g, "\n"));
  const jwt = `${testa}.${corpo}.${base64url(firma)}`;

  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: jwt
    })
  });
  const d = (await r.json()) as { access_token?: string; error_description?: string };
  if (!d.access_token) throw new Error(`Google non da' il token: ${d.error_description ?? "motivo ignoto"}`);
  ricordo = { token: d.access_token, scade: Date.now() + 3300_000 };
  return d.access_token;
}

/**
 * Le date del foglio sono scritte all'italiana, 31/12/2026, e vanno rese come
 * le vuole HubSpot, 2026-12-31. Quello che non e' una data si butta senza
 * fare storie: fino al 17 dicembre 2026 in quella colonna c'erano anche
 * "SELLA STORNATA", "Sequra" e cinque importi finiti nella casella sbagliata.
 * Mary li ha tolti, ma la prudenza costa una riga.
 */
const giorno = (v: unknown) => {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(v ?? "").trim());
  return m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : "";
};

const soldi = (v: unknown) => {
  const n = Number(
    String(v ?? "")
      .replace(/[^\d,.-]/g, "")
      .replace(/\./g, "")
      .replace(",", ".")
  );
  return Number.isFinite(n) ? n : 0;
};

/**
 * Le righe della scheda, gia' pulite.
 *
 * LE PRIME DUE RIGHE SONO INTESTAZIONI - la seconda ripete la prima - e le
 * righe senza nome non sono recessi: sono separatori e appunti.
 */
export async function righeRecessi(): Promise<RigaRecesso[]> {
  const token = await accessToken();
  const r = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${FOGLIO}/values/${encodeURIComponent(SCHEDA)}?majorDimension=ROWS`,
    { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" }
  );
  if (!r.ok) throw new Error(`il foglio non si legge: ${r.status}`);
  const d = (await r.json()) as { values?: string[][] };
  const righe = d.values ?? [];

  const fuori: RigaRecesso[] = [];
  righe.slice(2).forEach((c, i) => {
    const nome = (c[1] ?? "").trim();
    if (!nome) return;
    fuori.push({
      riga: i + 3,
      advisor: (c[0] ?? "").trim(),
      nome,
      email: (c[3] ?? "").trim().toLowerCase(),
      importo: soldi(c[4]),
      percorso: (c[5] ?? "").trim(),
      dataPagamento: (c[7] ?? "").trim(),
      dataRichiesta: giorno(c[8]),
      dataRimborso: giorno(c[9])
    });
  });
  return fuori;
}
