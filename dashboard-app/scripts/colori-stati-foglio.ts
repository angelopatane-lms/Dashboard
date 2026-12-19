/*
 * I COLORI DEGLI STATI NEL FOGLIO DEI CONTRATTI.
 *
 * Due parole, due colori, decisione di Angelo del 19 dicembre 2026:
 *   "Recesso"   rosso        - il cliente ha restituito i soldi
 *   "Annullato" verde smorzato - il contratto e' stato RIFATTO, ne esiste uno nuovo
 *
 * All'inizio li avevamo messi insieme in un OR con lo stesso rosso, perche'
 * finiscono tutt'e due fuori dai conti. Distinguerli a colpo d'occhio e' meglio:
 * gli "Annullato" nel foglio sono 539 nella scheda Contratti e 68 in ICMD 14,
 * e un receduto rosso in mezzo a seicento arancioni si trova subito.
 *
 * Il verde dell'"Annullato" e' SMORZATO, ed e' smorzato apposta: stessa tinta
 * del verde del "Completato" - 101 gradi, lo stesso identico verde - ma con la
 * saturazione scesa da 38% a 22% e piu' scuro, 46% contro 63%. Non e' un colore
 * diverso, e' lo stesso colore con meno vita: #6C8F5C contro #93C47D.
 *
 * La saturazione e' il punto delicato. Al 9% diventava grigio e si confondeva
 * con "Bozza" #D9D9D9 e "Aperto" #666666, che nel foglio ci sono gia': deve
 * restare verde abbastanza da leggersi come verde, e basta smorzarlo per dire
 * che quella riga non conta piu'. Un contratto rifatto non e' una disgrazia, il
 * suo sostituto e' li' accanto e vivo.
 *
 * Si puo' rilanciare quante volte si vuole: guarda com'e' messo e cambia solo
 * quello che serve.
 */
import "./env";
import crypto from "crypto";

const FOGLIO = "1ufQBMqxMYrTamPLBsfss4KKM4HuKYiIrIw0pktdHzS0";
const ROSSO = { red: 0.8784314, green: 0.4, blue: 0.4 };          // #E06666
const VERDE_SPENTO = { red: 0.42352942, green: 0.56078434, blue: 0.36078432 }; // #6C8F5C

const b64 = (v: string | Buffer) =>
  Buffer.from(v as any).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

(async () => {
  const grezzo = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
  if (!grezzo) throw new Error("GOOGLE_SERVICE_ACCOUNT_JSON non impostata");
  const c = JSON.parse(grezzo.trim().startsWith("{") ? grezzo : Buffer.from(grezzo, "base64").toString("utf8"));
  const ora = Math.floor(Date.now() / 1000);
  const testa = b64(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const corpo = b64(JSON.stringify({
    iss: c.client_email, scope: "https://www.googleapis.com/auth/spreadsheets",
    aud: "https://oauth2.googleapis.com/token", iat: ora, exp: ora + 3600 }));
  const firma = crypto.createSign("RSA-SHA256").update(`${testa}.${corpo}`)
    .sign(String(c.private_key).split(String.raw`\n`).join("\n"));
  const tr = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: `${testa}.${corpo}.${b64(firma)}` }) });
  const t: any = await tr.json().catch(() => ({}));
  if (!t.access_token) throw new Error(`token negato: ${t.error_description || t.error}`);
  const H = { Authorization: `Bearer ${t.access_token}`, "Content-Type": "application/json" };

  const g = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${FOGLIO}?fields=sheets.properties.title,sheets.properties.sheetId,sheets.conditionalFormats`, { headers: H });
  if (!g.ok) throw new Error(`lettura: ${g.status} ${(await g.text()).slice(0, 150)}`);
  const s: any = await g.json();

  /**
   * SI RIFANNO DA ZERO, non si aggiustano.
   *
   * Prima provavo a riscrivere "la regola che nomina Annullato": funzionava la
   * prima volta, quando quella regola era l'OR con tutt'e due le parole, ma al
   * secondo giro pescava la regola sbagliata e lasciava una regola "Recesso"
   * doppia. Buttare giu' tutte quelle che nominano i due stati e rimetterne
   * due e' l'unico modo che da' sempre lo stesso risultato, quante volte lo si
   * lanci.
   */
  const richieste: any[] = [];
  for (const scheda of s.sheets ?? []) {
    const regole: any[] = scheda.conditionalFormats ?? [];
    const formulaDi = (x: any) => String(x.booleanRule?.condition?.values?.[0]?.userEnteredValue ?? "");
    const nostre = regole
      .map((x, i) => ({ x, i }))
      .filter(({ x }) => /"(Recesso|Annullato)"/.test(formulaDi(x)));
    if (!nostre.length) { console.log(`   ${scheda.properties.title}: nessuna regola nostra, la salto`); continue; }
    console.log(`   ${scheda.properties.title}: ${nostre.length} regole da rifare`);
    for (const { x, i } of nostre) console.log(`        n.${i} ${formulaDi(x)}`);

    // Gli intervalli si ereditano da quella che c'era: sono gia' quelli giusti.
    const ranges = nostre[0].x.ranges;
    // Dalla piu' alta alla piu' bassa, se no gli indici slittano sotto i piedi.
    for (const { i } of [...nostre].sort((a, b) => b.i - a.i)) {
      richieste.push({ deleteConditionalFormatRule: { sheetId: scheda.properties.sheetId, index: i } });
    }
    const dove = Math.min(...nostre.map((n) => n.i));
    for (const [formula, colore] of [['=$C2:$C="Recesso"', ROSSO], ['=$C2:$C="Annullato"', VERDE_SPENTO]] as [string, any][]) {
      richieste.push({ addConditionalFormatRule: {
        index: dove,
        rule: {
          ranges,
          booleanRule: {
            condition: { type: "CUSTOM_FORMULA", values: [{ userEnteredValue: formula }] },
            format: { backgroundColorStyle: { rgbColor: colore } }
          }
        } } });
    }
  }
  if (!richieste.length) throw new Error("niente da cambiare");

  const u = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${FOGLIO}:batchUpdate`, {
    method: "POST", headers: H, body: JSON.stringify({ requests: richieste }) });
  if (!u.ok) throw new Error(`scrittura: ${u.status} ${(await u.text()).slice(0, 250)}`);

  // E dopo si riguarda.
  const v = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${FOGLIO}?fields=sheets.properties.title,sheets.conditionalFormats`, { headers: H });
  const vd: any = await v.json();
  const nome = (col: any) => {
    const vicino = (a: number, b: number) => Math.abs(a - b) < 0.02;
    if (vicino(col.red ?? 0, ROSSO.red) && vicino(col.green ?? 0, ROSSO.green) && vicino(col.blue ?? 0, ROSSO.blue)) return "rosso";
    if (vicino(col.red ?? 0, VERDE_SPENTO.red) && vicino(col.green ?? 0, VERDE_SPENTO.green) && vicino(col.blue ?? 0, VERDE_SPENTO.blue)) return "VERDE_SPENTO";
    return `r${col.red ?? 0} g${col.green ?? 0} b${col.blue ?? 0}`;
  };
  console.log("\ncom'e' adesso:");
  for (const scheda of vd.sheets ?? []) {
    for (const x of scheda.conditionalFormats ?? []) {
      const f = String(x.booleanRule?.condition?.values?.[0]?.userEnteredValue ?? "");
      if (!/Recesso|Annullato/.test(f)) continue;
      console.log(`   ${scheda.properties.title}: ${f}  ->  ${nome(x.booleanRule.format.backgroundColorStyle?.rgbColor ?? {})}`);
    }
  }
  process.exit(0);
})();
