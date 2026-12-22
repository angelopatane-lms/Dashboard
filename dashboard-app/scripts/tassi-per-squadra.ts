/*
 * I TASSI VERI DI OGNI SQUADRA, misurati, per poterci fare una proiezione.
 *
 * Serve a rispondere a una domanda sola: se a gennaio i setter fissano tot
 * appuntamenti al giorno, quanto fatturato atteso e quanto caricato ne esce.
 * Tutto il resto della catena - quanti si presentano, quanti comprano, a
 * quanto, e quanta parte di quel prezzo entra in cassa subito - qui non si
 * ipotizza: si misura su una finestra vera.
 *
 * LE DEFINIZIONI NON SONO MIE: appuntamenti, svolte e no show arrivano da
 * calcolaFinestra, le stesse che disegnano le pagine squadre; chiusure e
 * incassi dai Boom, con le tipologie di hubspotRegole. Se un giorno cambia la
 * definizione di "svolta", cambia anche qui, e non c'e' una seconda verita'
 * da tenere allineata a mano.
 *
 * LO SHOW UP SI MISURA SUGLI ESITI, non sui fissati: svolte / (svolte + no
 * show). Dividere per gli appuntamenti presi nella finestra darebbe un numero
 * piu' basso del vero, perche' quelli presi negli ultimi giorni si tengono
 * dopo la fine della finestra e non hanno ancora un esito.
 *
 * SOLO VENDITA TELEFONICA - deciso da Angelo il 22 dicembre 2026. Le vendite
 * "da Evento" non nascono da un appuntamento fissato al telefono: proiettarle
 * dagli appuntamenti dei setter le farebbe comparire due volte, una qui e una
 * nei conti dell'evento. Fuori anche i 13 "Contatto Personale" della finestra,
 * che valgono 3.300 euro in tutto e sono biglietti.
 *
 * IL FATTURATO ATTESO E' QUELLO SCRITTO SUL BOOM della chiusura, non l'importo
 * incassato: e' il valore pieno del contratto. Il "caricato" invece sono i
 * soldi entrati davvero nella finestra - acconti, quote uniche, rate e upgrade
 * - e comprende rate di vendite vecchie, per cui il rapporto fra i due non e'
 * una percentuale di incasso: e' quello che storicamente entra in un mese per
 * ogni euro venduto.
 */
import "./env";
import fs from "fs";
import { calcolaFinestra } from "../src/lib/squadre/finestra";
import { sfoglia, estremiRoma } from "../src/lib/report/giornaliero";
import { CHIUSURE_TIPOLOGIE, BOOM_TIPOLOGIE } from "../src/lib/hubspotRegole";

const BOOM = "2-130365112";
const SQUADRE = "C:/Users/Angelo/Desktop/Windserf/Squadre/squadre.json";

const DA = process.argv[2] || "2026-09-22";
const A = process.argv[3] || "2026-12-21";

const n = (v: any) => (Number(v) || 0);
const eur = (v: number) => Math.round(v).toLocaleString("it-IT");
const HIGH_TICKET = "1572014288";  // la pipeline dei Boom, non quella delle trattative
const pct = (v: number) => (v * 100).toFixed(1).replace(".", ",") + "%";

// "Tre al giorno" si misura sui giorni in cui si lavora, non sui giorni del
// calendario: dividere per 91 farebbe sembrare tutti piu' lenti di quanto sono.
function giorniFeriali(da: string, a: string): number {
  let n = 0;
  for (let d = new Date(da + "T12:00:00Z"); d <= new Date(a + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + 1)) {
    const g = d.getUTCDay();
    if (g !== 0 && g !== 6) n++;
  }
  return n;
}

(async () => {
  const token = process.env.HUBSPOT_PRIVATE_APP_TOKEN!;
  const conf = JSON.parse(fs.readFileSync(SQUADRE, "utf8"));

  // Chi sta dove, e con che ruolo.
  type Ruolo = "setter" | "advisor";
  const squadraDi = new Map<string, { squadra: string; ruolo: Ruolo }>();
  const squadre: { nome: string; separata: boolean; setter: string[]; advisor: string[] }[] = [];
  const nomiPersona = new Map<string, string>();
  for (const sq of conf.squadre) {
    const setter: string[] = [], advisor: string[] = [];
    for (const p of sq.setter ?? []) if (p.id) { squadraDi.set(String(p.id), { squadra: sq.nome, ruolo: "setter" }); setter.push(String(p.id)); nomiPersona.set(String(p.id), p.nome ?? String(p.id)); }
    for (const gruppo of ["closer", "teamLeader"]) {
      for (const p of sq[gruppo] ?? []) if (p.id) { squadraDi.set(String(p.id), { squadra: sq.nome, ruolo: "advisor" }); advisor.push(String(p.id)); nomiPersona.set(String(p.id), p.nome ?? String(p.id)); }
    }
    squadre.push({ nome: sq.nome, separata: !!sq.separata, setter, advisor });
  }

  console.log(`finestra ${DA} -> ${A}   SOLO VENDITA TELEFONICA\n`);

  const GIORNI_UTILI = giorniFeriali(DA, A);

  // 1. Appuntamenti, svolte e no show: dalle funzioni delle pagine squadre.
  const f = await calcolaFinestra(token, DA, A, () => {}, false);

  // 2. I Boom della finestra, per contare vendite, valore e cassa.
  const estremi = estremiRoma(DA).da, fine = estremiRoma(A).a;
  const incassi = await sfoglia(token, BOOM,
    [{ propertyName: "data_di_pagamento", operator: "GTE", value: String(estremi) },
     { propertyName: "data_di_pagamento", operator: "LT", value: String(fine) }],
    ["hubspot_owner_id", "setter", "tipologia_di_incasso", "importo", "fatturato_atteso", "boom_stage", "tipo_di_vendita", "hs_pipeline", "id_trattativa", "data_di_pagamento"]);

  /*
   * LE RATE CHE CONTANO SONO SOLO QUELLE DELLA VENDITA DEL MESE.
   *
   * Prima il caricato comprendeva tutte le rate incassate nella finestra, anche
   * quelle di contratti firmati mesi fa: un blocco che arriva comunque e che
   * non dipende da quanti appuntamenti si fissano a gennaio. Messo accanto a
   * una proiezione serviva solo a gonfiarla.
   *
   * Quello che conta e' l'altra meta': chi compra a gennaio e paga subito anche
   * la prima rata, nello stesso mese. Per riconoscerla serve legare la rata
   * alla sua vendita, e il ponte e' id_trattativa.
   */
  const meseDi = (v: any) => String(v ?? "").slice(0, 7);
  const ratePerTrattativaMese = new Map<string, number>();
  for (const b of incassi) {
    const p = b.properties ?? {};
    if ((p.boom_stage ?? "").trim() === "recessed") continue;
    if (String(p.tipo_di_vendita ?? "").trim() !== "Telefonica") continue;
    if (String(p.hs_pipeline ?? "") !== HIGH_TICKET) continue;
    const tip = (p.tipologia_di_incasso ?? "").trim();
    if (CHIUSURE_TIPOLOGIE.has(tip) || !BOOM_TIPOLOGIE.has(tip)) continue;
    const id = String(p.id_trattativa ?? "").trim();
    if (!id) continue;
    const k = id + "|" + meseDi(p.data_di_pagamento);
    ratePerTrattativaMese.set(k, (ratePerTrattativaMese.get(k) ?? 0) + n(p.importo));
  }
  const rateGiaContate = new Set<string>();

  type Riga = { fissati: number; svolte: number; noShow: number; consulenze: number;
                vendite: number; atteso: number; caricato: number;
                cassaChiusure: number; cassaRate: number; setterAttivi: Set<string>;
                venditeDaSetter: number; attesoDaSetter: number; cassaDaSetter: number;
                // LA CATENA DELL'ADVISOR, misurata come quella dei setter.
                // Un advisor che fissa per se' compare lui nel campo Setter:
                // sono i "fissati da te" della riunione. Hanno un loro show up
                // (chi te lo fissi tu si presenta diversamente) e una loro
                // conversione, e dal 2027 sono una regola - 3 al giorno - non
                // piu' un di piu' che capita.
                advFissati: number; advSvolte: number; advNoShow: number;
                advisorAttivi: Set<string>;
                // TRE CATEGORIE, NON DUE. Dividere le vendite in "dai setter" e
                // "tutto il resto" dava a Diventa Coach il 72% di conversione e
                // a ICMD il 1140%: dentro al resto finiva anche chi ha il campo
                // Setter vuoto, cioe' vendite che un appuntamento tracciato non
                // ce l'hanno proprio. Quelle non si proiettano da nessuna
                // catena, e tenerle con le auto-fissate gonfiava il tasso.
                venditeDaSe: number; attesoDaSe: number; cassaDaSe: number;
                venditeIgnote: number; attesoIgnote: number; cassaIgnote: number };
  const vuota = (): Riga => ({ fissati: 0, svolte: 0, noShow: 0, consulenze: 0, vendite: 0, atteso: 0,
                               caricato: 0, cassaChiusure: 0, cassaRate: 0, setterAttivi: new Set(),
                               venditeDaSetter: 0, attesoDaSetter: 0, cassaDaSetter: 0,
                               advFissati: 0, advSvolte: 0, advNoShow: 0, advisorAttivi: new Set(),
                               venditeDaSe: 0, attesoDaSe: 0, cassaDaSe: 0,
                               venditeIgnote: 0, attesoIgnote: 0, cassaIgnote: 0 });
  const per = new Map<string, Riga>();
  for (const s of squadre) per.set(s.nome, vuota());
  const perSetter = new Map<string, { nome: string; squadra: string; fissati: number; giorni: Set<string> }>();
  // Gli advisor con nome e cognome, come i setter: sotto il nome della squadra
  // si vuole leggere chi sono, non quanti sono.
  const perAdvisor = new Map<string, { nome: string; squadra: string; fissati: number }>();

  for (const [giorno, persone] of Object.entries(f.giorni)) {
    for (const [id, v] of Object.entries(persone as Record<string, any>)) {
      const dove = squadraDi.get(id);
      if (!dove) continue;
      const r = per.get(dove.squadra)!;
      if (dove.ruolo === "setter") {
        r.fissati += n(v.appuntamenti);
        r.svolte += n(v.svolteComeSetter);
        r.noShow += n(v.noShowComeSetter);
        if (n(v.appuntamenti) > 0) {
          r.setterAttivi.add(id);
          const s = perSetter.get(id) ?? { nome: nomiPersona.get(id) ?? id, squadra: dove.squadra, fissati: 0, giorni: new Set<string>() };
          s.fissati += n(v.appuntamenti); s.giorni.add(giorno);
          perSetter.set(id, s);
        }
      } else {
        r.consulenze += n(v.svolteComeProprietario);
        // Lo stesso advisor, nel ruolo di chi fissa.
        r.advFissati += n(v.appuntamenti);
        r.advSvolte += n(v.svolteComeSetter);
        r.advNoShow += n(v.noShowComeSetter);
        if (n(v.svolteComeProprietario) > 0 || n(v.appuntamenti) > 0) {
          r.advisorAttivi.add(id);
          const a = perAdvisor.get(id) ?? { nome: nomiPersona.get(id) ?? id, squadra: dove.squadra, fissati: 0 };
          a.fissati += n(v.appuntamenti);
          perAdvisor.set(id, a);
        }
      }
    }
  }

  for (const b of incassi) {
    const p = b.properties ?? {};
    const dove = squadraDi.get(String(p.hubspot_owner_id ?? ""));
    if (!dove || dove.ruolo !== "advisor") continue;
    if ((p.boom_stage ?? "").trim() === "recessed") continue;
    if (String(p.tipo_di_vendita ?? "").trim() !== "Telefonica") continue;
    // SOLO HIGH TICKET. Senza questo filtro entravano 228 biglietti ICMD da
    // 330 euro medi, venduti senza consulenza: le vendite superavano le
    // consulenze svolte e la conversione saliva al 72%, a ICMD al 1140%.
    // Le consulenze, che vengono dalla pipeline appuntamenti, erano gia' solo
    // High Ticket: il denominatore era pulito e il numeratore no.
    if (String(p.hs_pipeline ?? "") !== HIGH_TICKET) continue;
    const tip = (p.tipologia_di_incasso ?? "").trim();
    const r = per.get(dove.squadra)!;
    if (BOOM_TIPOLOGIE.has(tip)) r.caricato += n(p.importo);
    if (CHIUSURE_TIPOLOGIE.has(tip)) {
      const valore = n(p.fatturato_atteso) || n(p.importo);
      r.vendite += 1;
      r.atteso += valore;
      // L'acconto, piu' le rate che la stessa vendita ha gia' pagato nel mese
      // in cui e' nata. Una chiave si consuma una volta sola: due chiusure
      // sulla stessa trattativa nello stesso mese non si prendono le rate due
      // volte.
      const idT = String(p.id_trattativa ?? "").trim();
      const k = idT + "|" + meseDi(p.data_di_pagamento);
      let subito = n(p.importo);
      if (idT && !rateGiaContate.has(k)) {
        subito += ratePerTrattativaMese.get(k) ?? 0;
        rateGiaContate.add(k);
      }
      r.cassaChiusure += subito;
      // La catena dei setter: solo le vendite nate da un appuntamento che ha
      // fissato qualcun altro. Setter vuoto, o uguale al proprietario, vuol
      // dire che l'advisor se l'e' preso da solo - e quello non si proietta
      // dagli appuntamenti dei setter.
      const chiHaFissato = String(p.setter ?? "").trim();
      const suo = String(p.hubspot_owner_id ?? "");
      if (chiHaFissato && chiHaFissato !== suo) {
        r.venditeDaSetter += 1;
        r.attesoDaSetter += valore;
        r.cassaDaSetter += subito;
      } else if (chiHaFissato === suo && chiHaFissato) {
        r.venditeDaSe += 1;
        r.attesoDaSe += valore;
        r.cassaDaSe += subito;
      } else {
        r.venditeIgnote += 1;
        r.attesoIgnote += valore;
        r.cassaIgnote += subito;
      }
    } else if (BOOM_TIPOLOGIE.has(tip)) {
      // Rate di vendite di altri mesi: si misurano per sapere quanto pesano,
      // ma non entrano nella proiezione di gennaio.
      const idT = String(p.id_trattativa ?? "").trim();
      const k = idT + "|" + meseDi(p.data_di_pagamento);
      if (!idT || !rateGiaContate.has(k)) r.cassaRate += n(p.importo);
    }
  }

  // COPERTURA: un tasso medio su tre mesi vale solo se i tre mesi ci sono
  // tutti. Le consulenze arrivano dal database, che non e' detto risalga
  // indietro quanto HubSpot: un mese vuoto all'inizio abbasserebbe lo show up
  // e la conversione senza che si veda.
  const perMese = new Map<string, { fissati: number; svolte: number; noShow: number; giorni: Set<string> }>();
  for (const [giorno, persone] of Object.entries(f.giorni)) {
    const m = giorno.slice(0, 7);
    const x = perMese.get(m) ?? { fissati: 0, svolte: 0, noShow: 0, giorni: new Set<string>() };
    x.giorni.add(giorno);
    for (const [id, v] of Object.entries(persone as Record<string, any>)) {
      if (squadraDi.get(id)?.ruolo !== "setter") continue;
      x.fissati += n(v.appuntamenti); x.svolte += n(v.svolteComeSetter); x.noShow += n(v.noShowComeSetter);
    }
    perMese.set(m, x);
  }
  console.log("COPERTURA, mese per mese (se un mese ha fissati ma zero esiti, i dati non risalgono fin li'):");
  for (const [m, x] of [...perMese].sort()) {
    console.log(`   ${m}  ${String(x.giorni.size).padStart(2)} giorni   fissati ${String(x.fissati).padStart(4)}   svolte ${String(x.svolte).padStart(4)}   no show ${String(x.noShow).padStart(4)}`);
  }
  console.log();

  const tot = vuota();
  console.log("squadra".padEnd(16) + "fissati  svolte  noShow   showup   consul  vendite   conversione   atteso       ticket    caricato");
  for (const s of squadre) {
    const r = per.get(s.nome)!;
    if (!s.separata) { tot.fissati += r.fissati; tot.svolte += r.svolte; tot.noShow += r.noShow; tot.consulenze += r.consulenze; tot.vendite += r.vendite; tot.atteso += r.atteso; tot.caricato += r.caricato; tot.cassaChiusure += r.cassaChiusure; tot.cassaRate += r.cassaRate; tot.venditeDaSetter += r.venditeDaSetter; tot.attesoDaSetter += r.attesoDaSetter; tot.cassaDaSetter += r.cassaDaSetter; }
    const show = r.svolte + r.noShow ? r.svolte / (r.svolte + r.noShow) : 0;
    const conv = r.consulenze ? r.vendite / r.consulenze : 0;
    console.log(
      (s.nome + (s.separata ? " *" : "")).padEnd(16) +
      String(r.fissati).padStart(7) + String(r.svolte).padStart(8) + String(r.noShow).padStart(8) +
      pct(show).padStart(9) + String(r.consulenze).padStart(9) + String(r.vendite).padStart(8) +
      pct(conv).padStart(14) + eur(r.atteso).padStart(12) +
      eur(r.vendite ? r.atteso / r.vendite : 0).padStart(10) + eur(r.caricato).padStart(12));
  }
  const showT = tot.svolte + tot.noShow ? tot.svolte / (tot.svolte + tot.noShow) : 0;
  console.log("-".repeat(112));
  console.log("TOTALE".padEnd(16) + String(tot.fissati).padStart(7) + String(tot.svolte).padStart(8) + String(tot.noShow).padStart(8) +
    pct(showT).padStart(9) + String(tot.consulenze).padStart(9) + String(tot.vendite).padStart(8) +
    pct(tot.consulenze ? tot.vendite / tot.consulenze : 0).padStart(14) + eur(tot.atteso).padStart(12) +
    eur(tot.vendite ? tot.atteso / tot.vendite : 0).padStart(10) + eur(tot.caricato).padStart(12));
  console.log(`\n* fuori dal totale.  cassa per euro venduto: ${(tot.atteso ? tot.caricato / tot.atteso : 0).toFixed(3)}`);

  console.log("\nLA CATENA DEI SETTER, isolata: solo le vendite nate da un appuntamento altrui");
  console.log();
  console.log("LA CATENA DELL'ADVISOR: quello che si fissa da solo");
  console.log("squadra".padEnd(16) + "advisor   fissati   al giorno   svolte  noShow   showup   vendite   conversione   ticket   acconto");
  for (const s of squadre) {
    const r = per.get(s.nome)!;
    if (!r.advisorAttivi.size) continue;
    const show = r.advSvolte + r.advNoShow ? r.advSvolte / (r.advSvolte + r.advNoShow) : 0;
    const vAdv = r.venditeDaSe;
    const conv = r.advSvolte ? vAdv / r.advSvolte : 0;
    const alGiorno = r.advisorAttivi.size ? r.advFissati / r.advisorAttivi.size / GIORNI_UTILI : 0;
    console.log((s.nome + (s.separata ? " *" : "")).padEnd(16) +
      String(r.advisorAttivi.size).padStart(7) + String(r.advFissati).padStart(10) +
      alGiorno.toFixed(2).padStart(12) +
      String(r.advSvolte).padStart(9) + String(r.advNoShow).padStart(8) +
      pct(show).padStart(9) + String(vAdv).padStart(10) + pct(conv).padStart(14) +
      Math.round(vAdv ? r.attesoDaSe / vAdv : 0).toLocaleString("it-IT").padStart(9) +
      Math.round(vAdv ? r.cassaDaSe / vAdv : 0).toLocaleString("it-IT").padStart(10) +
      ("   senza traccia: " + r.venditeIgnote + " vendite, " +
       Math.round(r.attesoIgnote).toLocaleString("it-IT") + " euro"));
  }

  console.log();
  console.log("squadra".padEnd(16) + "svolte   vendite   conversione   ticket    acconto    su tutte le vendite");
  for (const s of squadre) {
    const r = per.get(s.nome)!;
    const conv = r.svolte ? r.venditeDaSetter / r.svolte : 0;
    console.log((s.nome + (s.separata ? " *" : "")).padEnd(16) + String(r.svolte).padStart(6) + String(r.venditeDaSetter).padStart(10) +
      pct(conv).padStart(14) + eur(r.venditeDaSetter ? r.attesoDaSetter / r.venditeDaSetter : 0).padStart(9) +
      eur(r.venditeDaSetter ? r.cassaDaSetter / r.venditeDaSetter : 0).padStart(11) +
      ((r.vendite ? (r.venditeDaSetter / r.vendite) * 100 : 0).toFixed(0) + "%").padStart(16));
  }
  console.log("TOTALE".padEnd(16) + String(tot.svolte).padStart(6) + String(tot.venditeDaSetter).padStart(10) +
    pct(tot.svolte ? tot.venditeDaSetter / tot.svolte : 0).padStart(14) +
    eur(tot.venditeDaSetter ? tot.attesoDaSetter / tot.venditeDaSetter : 0).padStart(9) +
    eur(tot.venditeDaSetter ? tot.cassaDaSetter / tot.venditeDaSetter : 0).padStart(11) +
    ((tot.vendite ? (tot.venditeDaSetter / tot.vendite) * 100 : 0).toFixed(0) + "%").padStart(16));

  console.log("\nDA DOVE VIENE LA CASSA (la leva che serve al simulatore):");
  console.log("squadra".padEnd(16) + "   da acconti   da rate   acconto medio   % del prezzo incassata subito");
  for (const s of squadre) {
    const r = per.get(s.nome)!;
    const accMedio = r.vendite ? r.cassaChiusure / r.vendite : 0;
    const quota = r.atteso ? r.cassaChiusure / r.atteso : 0;
    console.log((s.nome + (s.separata ? " *" : "")).padEnd(16) + eur(r.cassaChiusure).padStart(12) + eur(r.cassaRate).padStart(10) +
      eur(accMedio).padStart(16) + pct(quota).padStart(32 - 15));
  }
  console.log("TOTALE".padEnd(16) + eur(tot.cassaChiusure).padStart(12) + eur(tot.cassaRate).padStart(10) +
    eur(tot.vendite ? tot.cassaChiusure / tot.vendite : 0).padStart(16) +
    pct(tot.atteso ? tot.cassaChiusure / tot.atteso : 0).padStart(17));

  // Quello che serve alla pagina, in un file: cosi' il simulatore parte dai
  // numeri veri senza rifare questo giro, che su 51 giorni e' un minuto buono.
  const misura = {
    misuratoIl: new Date().toISOString().slice(0, 10),
    finestra: {
      da: DA, a: A,
      giorni: Math.round((Date.parse(A) - Date.parse(DA)) / 86400000) + 1,
      // I giorni in cui si e' lavorato: e' il metro con cui si dice "quanti al
      // giorno se ne fissano oggi", e senza di lui il confronto col ritmo
      // chiesto a gennaio non si puo' fare.
      feriali: GIORNI_UTILI
    },
    squadre: squadre.filter((s) => !s.separata).map((s) => {
      const r = per.get(s.nome)!;
      return {
        nome: s.nome,
        setterAttivi: r.setterAttivi.size,
        fissati: r.fissati, svolte: r.svolte, noShow: r.noShow,
        advisorAttivi: r.advisorAttivi.size,
        advisorElenco: [...perAdvisor.values()]
          .filter((a) => a.squadra === s.nome)
          .map((a) => ({ nome: a.nome, alGiorno: +(a.fissati / GIORNI_UTILI).toFixed(2) }))
          .sort((a, b) => b.alGiorno - a.alGiorno),
        advFissati: r.advFissati, advSvolte: r.advSvolte, advNoShow: r.advNoShow,
        advShowUp: r.advSvolte + r.advNoShow ? r.advSvolte / (r.advSvolte + r.advNoShow) : 0,
        advAlGiorno: r.advisorAttivi.size ? r.advFissati / r.advisorAttivi.size / GIORNI_UTILI : 0,
        /*
         * LA CONVERSIONE DELLA CATENA ADVISOR E' QUELLA COMPLESSIVA DELLA
         * SQUADRA - vendite su consulenze, tutte - deciso da Angelo il 22
         * dicembre 2026.
         *
         * Prima era venditeDaSe / advSvolte, e dava a Diventa Coach il 52,8%.
         * Non era un errore di calcolo: erano due misure che non si
         * corrispondono. Il denominatore lo da' il tracciamento degli
         * appuntamenti (quante consulenze su appuntamenti che l'advisor si e'
         * fissato da solo), il numeratore lo da' il campo Setter del Boom, che
         * compila chi chiude: quando un setter dietro non c'e', o non si
         * ricorda, ci mette se stesso. Roberta Cettolo ha il 18% delle
         * consulenze auto-fissate e il 59% delle vendite marcate "da se'".
         * A settembre la squadra aveva 1 consulenza da se' e 3 vendite da se':
         * il 300%, che per un tasso di conversione e' una contraddizione.
         *
         * La complessiva non dipende da quel campo: vendite e consulenze si
         * contano tutte, e nessuna attribuzione le sposta da una catena
         * all'altra. Si perde la differenza fra i due tipi di appuntamento -
         * che esiste, in media 23% contro 12% - ma quella differenza e'
         * misurata con lo stesso campo inaffidabile, quindi e' gonfiata
         * ovunque, non solo qui.
         */
        advConversione: r.consulenze ? r.vendite / r.consulenze : 0,
        // il vecchio tasso resta misurato, per poterlo guardare
        advConversioneDaSe: r.advSvolte ? r.venditeDaSe / r.advSvolte : 0,
        venditeDaSe: r.venditeDaSe, attesoDaSe: r.attesoDaSe, cassaDaSe: r.cassaDaSe,
        ticketDaSe: r.venditeDaSe ? Math.round(r.attesoDaSe / r.venditeDaSe) : 0,
        accontoDaSe: r.venditeDaSe ? Math.round(r.cassaDaSe / r.venditeDaSe) : 0,
        venditeIgnote: r.venditeIgnote, attesoIgnote: r.attesoIgnote, cassaIgnote: r.cassaIgnote,
        showUp: r.svolte + r.noShow ? r.svolte / (r.svolte + r.noShow) : 0,
        consulenze: r.consulenze,
        vendite: r.vendite,
        venditeDaSetter: r.venditeDaSetter,
        conversione: r.consulenze ? r.vendite / r.consulenze : 0,
        conversioneSetter: r.svolte ? r.venditeDaSetter / r.svolte : 0,
        ticketSetter: Math.round(r.venditeDaSetter ? r.attesoDaSetter / r.venditeDaSetter : 0),
        accontoSetter: Math.round(r.venditeDaSetter ? r.cassaDaSetter / r.venditeDaSetter : 0),
        attesoDaSetter: Math.round(r.attesoDaSetter),
        atteso: Math.round(r.atteso),
        ticket: Math.round(r.vendite ? r.atteso / r.vendite : 0),
        caricato: Math.round(r.caricato),
        cassaChiusure: Math.round(r.cassaChiusure),
        cassaRate: Math.round(r.cassaRate),
        accontoMedio: Math.round(r.vendite ? r.cassaChiusure / r.vendite : 0),
        quotaSubito: r.atteso ? r.cassaChiusure / r.atteso : 0
      };
    }),
    setter: [...perSetter].map(([id, s]) => ({
      id, nome: s.nome, squadra: s.squadra, fissati: s.fissati,
      giorni: s.giorni.size, alGiorno: Number((s.fissati / s.giorni.size).toFixed(2))
    })).sort((a, b) => b.alGiorno - a.alGiorno)
  };
  fs.writeFileSync("scripts/_tassi-misurati.json", JSON.stringify(misura, null, 2));
  console.log("\nscritto scripts/_tassi-misurati.json");

  console.log("\nAPPUNTAMENTI AL GIORNO, per setter (solo i giorni in cui ha fissato):");
  for (const [, s] of [...perSetter].sort((a, b) => b[1].fissati / b[1].giorni.size - a[1].fissati / a[1].giorni.size)) {
    console.log(`   ${(s.fissati / s.giorni.size).toFixed(2).padStart(5)} al giorno   ${String(s.fissati).padStart(4)} in ${String(s.giorni.size).padStart(3)} giorni   ${s.squadra.padEnd(16)} ${s.nome}`);
  }
  process.exit(0);
})();
