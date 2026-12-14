// BONIFICA DELLE PRESENZE AGLI EVENTI DAL VIVO.
//
// Riempie la proprieta' contatto `presenza_eventi_dal_vivo` (caselle multiple)
// con le edizioni ICMD a cui ciascuno e' stato, ricostruite da due fonti:
//
//   1. la CRONOLOGIA di `id_campagna_refresh` su Postgres, cioe' chi ha avuto
//      almeno una volta "icmd_<N>_presenti" (e le varianti col cognome
//      dell'advisor, "icmd_11_presenti_asia");
//   2. la proprieta' `presenza_icmd_14`, che per l'edizione 14 e' gia' stata
//      popolata a mano. Si travasa qui dentro e NON si cancella.
//
// PERCHE' SERVE LA CRONOLOGIA E NON BASTA IL CAMPO. `id_campagna_refresh`
// tiene un valore solo e viene riscritto in continuazione: misurato il
// 14/12/2026, dei 7.135 presenti storici ne risultano ancora 3.489 guardando
// il campo. Meta' e' gia' sparita. E la cronologia stessa non e' per sempre:
// HubSpot ne conserva le ultime 45 versioni - 657 contatti sono esattamente a
// quel numero - quindi questa memoria va messa al sicuro adesso.
//
// NON CANCELLA NIENTE. Il valore attuale di ogni contatto si legge, si unisce
// alle edizioni da scrivere e si riscrive per intero: su HubSpot un campo a
// selezione multipla si scrive solo cosi'. Il valore di prima finisce nel
// backup, una riga per contatto.
//
// Uso:
//   npx tsx scripts/bonifica-presenze-eventi.ts            prova a vuoto
//   npx tsx scripts/bonifica-presenze-eventi.ts --scrivi   scrive davvero

import { richiedi } from "./env";
import { Client } from "pg";
import { writeFileSync } from "fs";

const H = "https://api.hubapi.com";
const PROP = "presenza_eventi_dal_vivo";
const SCRIVI = process.argv.includes("--scrivi");
const BACKUP = `C:/Users/Angelo/Desktop/Windserf/Dashboard/backup-presenze-eventi-${new Date().toISOString().slice(0, 10)}.json`;

/** Le edizioni di un contatto, in ordine. */
type Mappa = Map<string, Set<string>>;

const aggiungi = (m: Mappa, id: string, valore: string) => {
  const s = m.get(id) ?? new Set<string>();
  s.add(valore);
  m.set(id, s);
};

async function chiamata(token: string, url: string, init: RequestInit): Promise<any> {
  for (let t = 1; t <= 5; t++) {
    const r = await fetch(url, { ...init, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(init.headers ?? {}) } });
    if (r.ok) return r.status === 204 ? {} : r.json();
    if (r.status !== 429 && r.status !== 502 && r.status !== 503) throw new Error(`HTTP ${r.status} su ${url}: ${(await r.text()).slice(0, 400)}`);
    await new Promise((x) => setTimeout(x, 1500 * t));
  }
  throw new Error(`troppi tentativi su ${url}`);
}

async function daPostgres(m: Mappa): Promise<void> {
  const c = new Client({ connectionString: richiedi("DATABASE_URL"), ssl: { rejectUnauthorized: false } });
  await c.connect();
  try {
    const { rows } = await c.query<{ persona: string; edizione: string }>(
      `SELECT DISTINCT COALESCE(a.nuovo_id, e.contact_id)::text AS persona,
              (regexp_match(lower(trim(cm.nome)), '^icmd_?([0-9]+)_presenti'))[1] AS edizione
         FROM eventi_conversione e
         LEFT JOIN alias_contatto a ON a.vecchio_id = e.contact_id
         JOIN campagna cm ON cm.id = e.campagna_id
        WHERE lower(trim(cm.nome)) ~ '^icmd_?[0-9]+_presenti(_|$)'`
    );
    for (const r of rows) aggiungi(m, r.persona, `ICMD ${r.edizione}`);
    console.log(`Dalla cronologia: ${rows.length} marcature su ${new Set(rows.map((r) => r.persona)).size} contatti`);

    // DONNA LEADER, unica edizione e senza numero nel nome.
    //
    // La campagna si chiama "presenti_evento_donnaleader" e basta. Che sia la
    // prima edizione lo dicono le date: tutte le campagne "evento_donnaleader_*"
    // stanno fra maggio e luglio 2025, e l'evento e'
    // "evento_donnaleader_19_06_2025_nuovame", il 19 giugno 2025. Non ce n'e'
    // una seconda da nessuna parte, quindi questi 204 sono "Donna Leader 1".
    const { rows: dl } = await c.query<{ persona: string }>(
      `SELECT DISTINCT COALESCE(a.nuovo_id, e.contact_id)::text AS persona
         FROM eventi_conversione e
         LEFT JOIN alias_contatto a ON a.vecchio_id = e.contact_id
         JOIN campagna cm ON cm.id = e.campagna_id
        WHERE lower(trim(cm.nome)) = 'presenti_evento_donnaleader'`
    );
    for (const r of dl) aggiungi(m, r.persona, "Donna Leader 1");
    console.log(`Presenti Donna Leader (edizione 1): ${dl.length} contatti`);
  } finally {
    await c.end();
  }
}

async function daProprieta14(token: string, m: Mappa): Promise<void> {
  let after: string | undefined;
  let n = 0;
  do {
    const d = await chiamata(token, `${H}/crm/v3/objects/contacts/search`, {
      method: "POST",
      body: JSON.stringify({
        filterGroups: [{ filters: [{ propertyName: "presenza_icmd_14", operator: "EQ", value: "true" }] }],
        sorts: [{ propertyName: "hs_object_id", direction: "ASCENDING" }],
        limit: 100,
        ...(after ? { after } : {})
      })
    });
    for (const c of d.results ?? []) { aggiungi(m, String(c.id), "ICMD 14"); n++; }
    after = d.paging?.next?.after;
  } while (after);
  console.log(`Dalla proprieta' presenza_icmd_14: ${n} contatti`);
}

async function main() {
  const token = richiedi("HUBSPOT_PRIVATE_APP_TOKEN");
  const voluto: Mappa = new Map();
  await daPostgres(voluto);
  await daProprieta14(token, voluto);
  console.log(`\nContatti da marcare in tutto: ${voluto.size}`);

  // Le opzioni che la proprieta' accetta davvero: una scritta fuori elenco
  // verrebbe rifiutata dall'API, e un lotto intero fallirebbe con lei.
  const prop = await chiamata(token, `${H}/crm/v3/properties/contacts/${PROP}`, { method: "GET" });
  const ammesse = new Set<string>((prop.options ?? []).map((o: any) => o.value));
  console.log(`Opzioni ammesse dalla proprieta': ${[...ammesse].join(", ") || "(nessuna)"}`);
  const mancanti = new Set<string>();
  for (const s of voluto.values()) for (const v of s) if (!ammesse.has(v)) mancanti.add(v);
  if (mancanti.size) {
    console.log(`\nFERMO: mancano le opzioni ${[...mancanti].sort().join(", ")}. Aggiungerle prima di scrivere.`);
    return;
  }

  // Lettura dello stato attuale: serve al backup e a non perdere i valori che
  // un contatto avesse gia'.
  const ids = [...voluto.keys()];
  const attuale = new Map<string, { id: string; valore: string }>();
  /** id chiesto -> id su cui si scrive davvero (diverso quando il contatto e' stato fuso). */
  const dove = new Map<string, string>();
  const spariti: string[] = [];
  for (let i = 0; i < ids.length; i += 100) {
    const lotto = ids.slice(i, i + 100);
    const d = await chiamata(token, `${H}/crm/v3/objects/contacts/batch/read`, {
      method: "POST",
      body: JSON.stringify({ properties: [PROP], inputs: lotto.map((id) => ({ id })) })
    });
    const visti = new Set<string>();
    for (const c of d.results ?? []) {
      attuale.set(c.id, { id: c.id, valore: (c.properties?.[PROP] ?? "").trim() });
      visti.add(c.id);
    }
    // Il lotto non dice quale risposta corrisponde a quale richiesta: gli id
    // che tornano uguali si appaiano da soli, gli altri si chiedono singoli.
    for (const id of lotto) if (visti.has(id)) dove.set(id, id);
    if (i % 1000 === 0) process.stdout.write(`\r  letti ${Math.min(i + 100, ids.length)}/${ids.length}`);
  }

  // I CONTATTI FUSI NON SI PERDONO. Chiesto per id, HubSpot risponde con la
  // scheda sopravvissuta, che ha un id diverso: senza questo giro le loro
  // marcature sparirebbero in silenzio - erano 772 alla prova del 14/12/2026.
  const daRecuperare = ids.filter((id) => !dove.has(id));
  if (daRecuperare.length) {
    console.log(`\n  ${daRecuperare.length} contatti non hanno risposto col loro id: li cerco uno per uno`);
    let k = 0;
    for (const id of daRecuperare) {
      try {
        const c = await chiamata(token, `${H}/crm/v3/objects/contacts/${id}?properties=${PROP}`, { method: "GET" });
        dove.set(id, String(c.id));
        if (!attuale.has(String(c.id))) attuale.set(String(c.id), { id: String(c.id), valore: (c.properties?.[PROP] ?? "").trim() });
      } catch {
        spariti.push(id);
      }
      if (++k % 100 === 0) process.stdout.write(`\r  recuperati ${k}/${daRecuperare.length}`);
    }
  }
  console.log(`\nContatti leggibili su HubSpot: ${attuale.size}; cancellati davvero: ${spariti.length}`);

  // Chi scrivere, e con quale elenco completo.
  type Riga = { id: string; prima: string; dopo: string };
  const righe: Riga[] = [];
  const perEdizione = new Map<string, number>();
  // Due schede fuse portano le loro edizioni sulla stessa riga: si uniscono.
  const perRiga = new Map<string, Set<string>>();
  for (const [idChiesto, edizioni] of voluto) {
    const vero = dove.get(idChiesto);
    if (!vero) continue;
    const s = perRiga.get(vero) ?? new Set<string>();
    for (const e of edizioni) s.add(e);
    perRiga.set(vero, s);
  }
  for (const [idVero, edizioni] of perRiga) {
    const c = attuale.get(idVero);
    if (!c) continue;
    const insieme = new Set<string>(c.valore ? c.valore.split(";").map((x) => x.trim()).filter(Boolean) : []);
    const prima = [...insieme].join(";");
    for (const e of edizioni) insieme.add(e);
    const dopo = [...insieme].sort().join(";");
    if (dopo !== prima) righe.push({ id: c.id, prima, dopo });
    for (const e of edizioni) perEdizione.set(e, (perEdizione.get(e) ?? 0) + 1);
  }

  console.log("\nMarcature per edizione:");
  for (const [e, n] of [...perEdizione.entries()].sort((a, b) => a[0].localeCompare(b[0], "it", { numeric: true }))) console.log(`  ${e}\t${n}`);
  console.log(`\nContatti che cambiano: ${righe.length}`);
  console.log(`Contatti che avevano gia' un valore: ${righe.filter((r) => r.prima).length}`);
  console.log(`Esempio: ${righe[0]?.id} "${righe[0]?.prima}" -> "${righe[0]?.dopo}"`);

  writeFileSync(BACKUP, JSON.stringify({ quando: new Date().toISOString(), proprieta: PROP, spariti, righe }, null, 1), "utf8");
  console.log(`\nBackup scritto: ${BACKUP}`);

  if (!SCRIVI) {
    console.log("\nPROVA A VUOTO: non ho scritto niente su HubSpot. Rilanciare con --scrivi.");
    return;
  }

  let fatti = 0;
  for (let i = 0; i < righe.length; i += 100) {
    const lotto = righe.slice(i, i + 100);
    await chiamata(token, `${H}/crm/v3/objects/contacts/batch/update`, {
      method: "POST",
      body: JSON.stringify({ inputs: lotto.map((r) => ({ id: r.id, properties: { [PROP]: r.dopo } })) })
    });
    fatti += lotto.length;
    process.stdout.write(`\r  scritti ${fatti}/${righe.length}`);
  }
  console.log(`\nFatto: ${fatti} contatti marcati.`);
}

main().catch((e) => { console.error(e); process.exit(1); });
