/**
 * I RECESSI GIA' MARCATI, PORTATI SUL CONTRATTO E SULLA TRATTATIVA.
 *
 * Una passata sola, per gli arretrati. Da stanotte in poi ci pensa
 * /api/cron/recessi, che chiama la stessa funzione: qui non c'e' nessuna
 * logica in piu', solo un punto di partenza diverso.
 *
 * NON PARTE DAL FOGLIO DI MARY ma dai Boom gia' marcati su HubSpot, e il
 * motivo conta: il foglio aggancia 110 righe su 192, mentre i Boom marcati
 * sono 159, e rifare l'aggancio per nome e importo rischierebbe di sbagliare
 * bersaglio su casi gia' risolti. Quello che e' gia' marcato e' gia' deciso.
 *
 * SENZA ARGOMENTI NON SCRIVE NIENTE: stampa cosa farebbe. Per scrivere
 * davvero, `--scrivi`.
 */
import "./env";
import { annullaContratti } from "@/lib/recessi/aggancia";
import { segnaRecessoSulFoglio } from "@/lib/recessi/foglioContratti";

const API = "https://api.hubapi.com";
const BOOM = "2-130365112";
const RECESSED = "recessed";

async function cerca(token: string, obj: string, filtri: any[], props: string[]) {
  const out: any[] = [];
  let after: string | undefined;
  do {
    const r = await fetch(`${API}/crm/v3/objects/${obj}/search`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ filterGroups: [{ filters: filtri }], properties: props, limit: 100, after })
    });
    if (!r.ok) throw new Error(`${obj} ${r.status}: ${(await r.text()).slice(0, 200)}`);
    const d: any = await r.json();
    out.push(...(d.results ?? []));
    after = d.paging?.next?.after;
  } while (after);
  return out;
}

(async () => {
  const token = process.env.HUBSPOT_PRIVATE_APP_TOKEN;
  if (!token) throw new Error("manca HUBSPOT_PRIVATE_APP_TOKEN");
  const scrivi = process.argv.includes("--scrivi");

  const props = ["id_trattativa", "boom_stage", "importo", "importo_rimborsato", "data_rimborso"];
  const resi = await cerca(token, BOOM, [{ propertyName: "boom_stage", operator: "EQ", value: RECESSED }], props);
  const senzaTrattativa = resi.filter((b) => !b.properties.id_trattativa).length;
  const ids = [...new Set(resi.map((b) => b.properties.id_trattativa).filter(Boolean))] as string[];

  // TUTTI i Boom di quelle trattative, non solo i resi: senza i sani non si
  // puo' sapere se la trattativa e' stata resa per intero.
  const tutti: any[] = [];
  for (let i = 0; i < ids.length; i += 100) {
    tutti.push(...await cerca(token, BOOM,
      [{ propertyName: "id_trattativa", operator: "IN", values: ids.slice(i, i + 100) }], props));
  }

  const per = new Map<string, { tutta: boolean; rimborsato: number; data: string }>();
  for (const id of ids) {
    const suoi = tutti.filter((b) => b.properties.id_trattativa === id);
    const resiSuoi = suoi.filter((b) => b.properties.boom_stage === RECESSED);
    per.set(id, {
      tutta: suoi.length > 0 && suoi.every((b) => b.properties.boom_stage === RECESSED),
      // La cifra scritta sul Boom; se manca - i vecchi senza data - il suo
      // importo, perche' sono resi per intero.
      rimborsato: resiSuoi.reduce(
        (s, b) => s + (Number(b.properties.importo_rimborsato) || Number(b.properties.importo) || 0), 0),
      data: resiSuoi.map((b) => String(b.properties.data_rimborso ?? "").slice(0, 10))
        .filter(Boolean).sort().pop() ?? ""
    });
  }

  const voci = [...per].map(([id, v]) => ({ id, ...v }));
  const intere = voci.filter((v) => v.tutta);
  const parziali = voci.filter((v) => !v.tutta);
  const conData = voci.filter((v) => v.data && v.rimborsato > 0);

  console.log(`Boom resi: ${resi.length}  (senza trattativa: ${senzaTrattativa})`);
  console.log(`Trattative toccate: ${voci.length}`);
  console.log(`   rese per intero (contratto da annullare): ${intere.length}`);
  console.log(`   parziali (contratto lasciato stare): ${parziali.length}`);
  console.log(`   con data, quindi con cifra da scrivere: ${conData.length}`);
  console.log(`   euro che finiscono su "Importo Rimborsato": ${Math.round(conData.reduce((s, v) => s + v.rimborsato, 0)).toLocaleString("it-IT")}`);

  if (!scrivi) {
    console.log(`\nGiro a secco: non ho scritto niente. Per scrivere: --scrivi`);
    for (const v of parziali.slice(0, 12)) {
      console.log(`   parziale ${v.id}: reso ${Math.round(v.rimborsato)} · data ${v.data || "(nessuna)"}`);
    }
    process.exit(0);
  }

  const esito = await annullaContratti(token, voci);
  console.log(`\nSCRITTO SU HUBSPOT:`);
  console.log(`   trattative con cifra e data: ${esito.trattative}`);
  console.log(`   contratti messi a "Recesso": ${esito.contratti}`);
  console.log(`   rese per intero senza record Contratto (piu' vecchie dell'oggetto): ${esito.senzaContratto}`);

  const foglio = await segnaRecessoSulFoglio(esito.idContratti);
  console.log(`\nSUL FOGLIO DEI CONTRATTI:`);
  if (foglio.saltato) {
    console.log(`   NON FATTO: ${foglio.saltato}`);
  } else {
    console.log(`   righe passate a "Recesso": ${foglio.scritte}`);
    console.log(`   gia' morte, lasciate stare: ${foglio.gia}`);
    console.log(`   contratti senza riga nel foglio: ${foglio.senzaRiga}`);
  }
  process.exit(0);
})();
