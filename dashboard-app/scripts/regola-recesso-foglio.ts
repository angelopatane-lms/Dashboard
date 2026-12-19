/*
 * LA REGOLA DI COLORE DEL FOGLIO CONTRATTI ACCETTA ANCHE "Recesso".
 *
 * Una tantum. La terza regola di formattazione diceva solo "Annullato": con
 * l'OR vale per tutt'e due gli stati morti, stesso rosso, una regola sola -
 * cosi' il colore non puo' divergere da se stesso.
 *
 * Usa la credenziale della Dashboard, che e' la stessa con cui gira il cron:
 * se il foglio risponde 403 vuol dire che quell'account non e' fra gli Editor,
 * e allora non funzionera' nemmeno il giro notturno.
 */
import "./env";
import crypto from "crypto";

const FOGLIO = "1ufQBMqxMYrTamPLBsfss4KKM4HuKYiIrIw0pktdHzS0";
const FORMULA = '=OR($C2="Annullato";$C2="Recesso")';

function credenzialiGoogle() {
  const grezzo = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
  if (!grezzo) throw new Error("GOOGLE_SERVICE_ACCOUNT_JSON non impostata");
  return JSON.parse(grezzo.trim().startsWith("{") ? grezzo : Buffer.from(grezzo, "base64").toString("utf8"));
}
const b64 = (v: string | Buffer) =>
  Buffer.from(v as any).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

(async () => {
  const c = credenzialiGoogle();
  const ora = Math.floor(Date.now() / 1000);
  const testa = b64(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const corpo = b64(JSON.stringify({
    iss: c.client_email, scope: "https://www.googleapis.com/auth/spreadsheets",
    aud: "https://oauth2.googleapis.com/token", iat: ora, exp: ora + 3600 }));
  const firma = crypto.createSign("RSA-SHA256").update(`${testa}.${corpo}`)
    .sign(String(c.private_key).split(String.raw`\n`).join("\n"));
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: `${testa}.${corpo}.${b64(firma)}` }) });
  const d: any = await r.json().catch(() => ({}));
  if (!d.access_token) throw new Error(`token negato: ${d.error_description || d.error || r.status}`);
  const H = { Authorization: `Bearer ${d.access_token}`, "Content-Type": "application/json" };
  console.log(`account: ${c.client_email}`);

  const g = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${FOGLIO}?fields=sheets.properties.title,sheets.properties.sheetId,sheets.conditionalFormats`, { headers: H });
  if (g.status === 403) {
    console.log(`\nIl foglio non lascia entrare questo account.`);
    console.log(`Va aggiunto come Editor: ${c.client_email}`);
    process.exit(1);
  }
  if (!g.ok) throw new Error(`lettura: ${g.status} ${(await g.text()).slice(0, 150)}`);
  const s: any = await g.json();

  const richieste: any[] = [];
  for (const scheda of s.sheets ?? []) {
    const regole = scheda.conditionalFormats ?? [];
    const i = regole.findIndex((x: any) =>
      (x.booleanRule?.condition?.values ?? []).some((v: any) => String(v.userEnteredValue).includes('"Annullato"')));
    if (i < 0) continue;
    const vecchia = regole[i];
    console.log(`   ${scheda.properties.title}: regola n.${i} = ${vecchia.booleanRule.condition.values[0].userEnteredValue}`);
    richieste.push({ updateConditionalFormatRule: {
      sheetId: scheda.properties.sheetId, index: i,
      rule: {
        ranges: vecchia.ranges,
        booleanRule: {
          condition: { type: "CUSTOM_FORMULA", values: [{ userEnteredValue: FORMULA }] },
          // IL COLORE SI COPIA DALLA REGOLA CHE C'ERA, non si ridigita: un
          // rosso scritto a mano sarebbe un altro rosso.
          format: vecchia.booleanRule.format
        }
      } } });
  }
  if (!richieste.length) throw new Error("nessuna regola da cambiare");

  const u = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${FOGLIO}:batchUpdate`, {
    method: "POST", headers: H, body: JSON.stringify({ requests: richieste }) });
  if (!u.ok) throw new Error(`scrittura: ${u.status} ${(await u.text()).slice(0, 250)}`);
  console.log(`\ncambiate: ${richieste.length}`);

  const v = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${FOGLIO}?fields=sheets.properties.title,sheets.conditionalFormats`, { headers: H });
  const vd: any = await v.json();
  for (const scheda of vd.sheets ?? []) {
    for (const x of scheda.conditionalFormats ?? []) {
      const f = x.booleanRule?.condition?.values?.[0]?.userEnteredValue ?? "";
      if (f.includes("Recesso")) {
        const col = x.booleanRule.format.backgroundColorStyle?.rgbColor ?? {};
        console.log(`   ${scheda.properties.title}: ${f}  rosso r${col.red} g${col.green} b${col.blue}`);
      }
    }
  }
  process.exit(0);
})();
