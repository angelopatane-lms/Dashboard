/*
 * I COLORI DEGLI STATI NEL FOGLIO DEI CONTRATTI.
 *
 * Due parole, due colori, decisione di Angelo del 19 dicembre 2026:
 *   "Recesso"   rosso    - il cliente ha restituito i soldi
 *   "Annullato" arancione - il contratto e' stato RIFATTO, ne esiste uno nuovo
 *
 * All'inizio li avevamo messi insieme in un OR con lo stesso rosso, perche'
 * finiscono tutt'e due fuori dai conti. Distinguerli a colpo d'occhio e' meglio:
 * gli "Annullato" nel foglio sono 539 nella scheda Contratti e 68 in ICMD 14,
 * e un receduto rosso in mezzo a seicento arancioni si trova subito.
 *
 * L'arancione e' quello della stessa riga di tavolozza Google da cui vengono
 * gia' il verde del Completato e il rosso: "chiaro 1", #F6B26B.
 *
 * Si puo' rilanciare quante volte si vuole: guarda com'e' messo e cambia solo
 * quello che serve.
 */
import "./env";
import crypto from "crypto";

const FOGLIO = "1ufQBMqxMYrTamPLBsfss4KKM4HuKYiIrIw0pktdHzS0";
const ROSSO = { red: 0.8784314, green: 0.4, blue: 0.4 };          // #E06666
const ARANCIONE = { red: 0.9647059, green: 0.69803923, blue: 0.41960785 }; // #F6B26B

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

  const richieste: any[] = [];
  for (const scheda of s.sheets ?? []) {
    const regole: any[] = scheda.conditionalFormats ?? [];
    const formulaDi = (x: any) => String(x.booleanRule?.condition?.values?.[0]?.userEnteredValue ?? "");
    // La regola da cui partire: quella che oggi nomina "Annullato", da sola o
    // nell'OR insieme a "Recesso".
    const i = regole.findIndex((x) => formulaDi(x).includes('"Annullato"'));
    if (i < 0) { console.log(`   ${scheda.properties.title}: nessuna regola da cui partire, la salto`); continue; }
    const vecchia = regole[i];
    const giaSeparate = regole.some((x) => formulaDi(x) === '=$C2:$C="Recesso"');
    console.log(`   ${scheda.properties.title}: regola n.${i} = ${formulaDi(vecchia)}`);

    // 1. Quella che c'era diventa il ROSSO del solo "Recesso".
    richieste.push({ updateConditionalFormatRule: {
      sheetId: scheda.properties.sheetId, index: i,
      rule: {
        ranges: vecchia.ranges,
        booleanRule: {
          condition: { type: "CUSTOM_FORMULA", values: [{ userEnteredValue: '=$C2:$C="Recesso"' }] },
          format: { backgroundColorStyle: { rgbColor: ROSSO } }
        }
      } } });

    // 2. E "Annullato" prende una regola sua, arancione, subito dopo.
    if (giaSeparate) { console.log(`        gia' separate, aggiorno solo i colori`); }
    const esistente = regole.findIndex((x) => formulaDi(x) === '=$C2:$C="Annullato"' && x !== vecchia);
    const nuova = {
      ranges: vecchia.ranges,
      booleanRule: {
        condition: { type: "CUSTOM_FORMULA", values: [{ userEnteredValue: '=$C2:$C="Annullato"' }] },
        format: { backgroundColorStyle: { rgbColor: ARANCIONE } }
      }
    };
    if (esistente >= 0) {
      richieste.push({ updateConditionalFormatRule: { sheetId: scheda.properties.sheetId, index: esistente, rule: nuova } });
    } else {
      richieste.push({ addConditionalFormatRule: { index: i + 1, rule: nuova } });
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
    if (vicino(col.red ?? 0, ARANCIONE.red) && vicino(col.green ?? 0, ARANCIONE.green) && vicino(col.blue ?? 0, ARANCIONE.blue)) return "ARANCIONE";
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
