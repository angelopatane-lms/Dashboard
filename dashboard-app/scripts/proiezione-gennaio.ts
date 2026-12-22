/*
 * LA PROIEZIONE DI GENNAIO, dai tassi misurati.
 *
 * Legge scripts/_tassi-misurati.json - prodotto da tassi-per-squadra.ts su una
 * finestra vera - e ne tira fuori quattro stime per squadra: con la
 * conversione di oggi, e poi al 15%, al 20% e al 25%.
 *
 * LA CATENA E' QUESTA, e ogni anello e' un numero misurato, non una speranza:
 *   appuntamenti = (setter bravi x 5 + gli altri x 3) x giorni lavorativi
 *   consulenze   = appuntamenti x show up
 *   vendite      = consulenze x conversione
 *   atteso       = vendite x prezzo medio
 *   caricato     = vendite x acconto medio + rate gia' in calendario
 *
 * SOLO LA PARTE CHE DIPENDE DAI SETTER. Nella finestra misurata meno della
 * meta' delle vendite telefoniche nasce da un appuntamento fissato da un
 * setter: le altre se le prende l'advisor da solo. Qui si proietta solo la
 * prima, perche' e' l'unica che si muove cambiando gli appuntamenti al
 * giorno. Il resto continuera' ad arrivare come sempre, e NON e' in queste
 * cifre: la proiezione e' un pavimento, non il totale del mese.
 *
 * LE RATE SONO DI VENDITE GIA' FATTE: non dipendono da quanti appuntamenti si
 * fissano a gennaio, ma il caricato del mese le comprende, quindi stanno qui
 * riproporzionate sui 31 giorni del mese.
 */
import fs from "fs";

const GIORNI_LAVORATIVI = Number(process.argv[2]) || 19;   // gennaio 2027: 19 feriali, tolti 1 e 6
const GIORNI_CALENDARIO = 31;
const SOGLIA_BRAVO = 2;         // appuntamenti al giorno, oggi
const BRAVO = 5, MENO = 3;      // l'ipotesi di Angelo

const m = JSON.parse(fs.readFileSync("scripts/_tassi-misurati.json", "utf8"));
const eur = (v: number) => Math.round(v).toLocaleString("it-IT");
const pct = (v: number) => (v * 100).toFixed(1).replace(".", ",") + "%";

// Chi non ci sara' a gennaio: Giusy Pucci passa Advisor ICMD dal 1 gennaio 2027.
const VIA = ["Giusy Pucci"];

type Sq = { nome: string; bravi: number; meno: number; showUp: number; conv: number;
            ticket: number; acconto: number; rateMese: number; setter: string[] };

const squadre: Sq[] = m.squadre.map((s: any) => {
  const suoi = m.setter.filter((x: any) => x.squadra === s.nome && !VIA.includes(x.nome));
  return {
    nome: s.nome,
    bravi: suoi.filter((x: any) => x.alGiorno >= SOGLIA_BRAVO).length,
    meno: suoi.filter((x: any) => x.alGiorno < SOGLIA_BRAVO).length,
    showUp: s.showUp,
    conv: s.conversioneSetter,
    ticket: s.ticketSetter,
    acconto: s.accontoSetter,
    rateMese: (s.cassaRate / m.finestra.giorni) * GIORNI_CALENDARIO,
    setter: suoi.map((x: any) => `${x.nome} (${x.alGiorno})`)
  };
});

const stima = (s: Sq, conv: number) => {
  const appuntamenti = (s.bravi * BRAVO + s.meno * MENO) * GIORNI_LAVORATIVI;
  const consulenze = appuntamenti * s.showUp;
  const vendite = consulenze * conv;
  return {
    appuntamenti, consulenze, vendite,
    atteso: vendite * s.ticket,
    caricato: vendite * s.acconto + s.rateMese
  };
};

console.log(`PROIEZIONE GENNAIO 2027 — ${GIORNI_LAVORATIVI} giorni lavorativi`);
console.log(`tassi misurati su ${m.finestra.da} → ${m.finestra.a} (${m.finestra.giorni} giorni), solo vendita telefonica\n`);

console.log("I SETTER CHE CI SARANNO (fra parentesi quanti ne fissa oggi al giorno):");
for (const s of squadre) {
  if (!s.setter.length) { console.log(`   ${s.nome.padEnd(16)} nessun setter`); continue; }
  console.log(`   ${s.nome.padEnd(16)} ${s.bravi} da ${BRAVO}/g + ${s.meno} da ${MENO}/g   →  ${s.setter.join(", ")}`);
}
console.log(`   (via: ${VIA.join(", ")} — passa Advisor ICMD dal 1 gennaio)\n`);

const scenari: [string, ((s: Sq) => number)][] = [
  ["conversione di oggi", (s) => s.conv],
  ["al 15%", () => 0.15],
  ["al 20%", () => 0.20],
  ["al 25%", () => 0.25]
];

for (const [nome, quale] of scenari) {
  console.log(`\n=== ${nome.toUpperCase()} ===`);
  console.log("squadra".padEnd(16) + "conv     appunt  consul  vendite      atteso       caricato   (di cui rate)");
  let a = 0, c = 0, v = 0, ap = 0, co = 0, rate = 0;
  for (const s of squadre) {
    if (!s.bravi && !s.meno) continue;
    const conv = quale(s);
    const r = stima(s, conv);
    a += r.atteso; c += r.caricato; v += r.vendite; ap += r.appuntamenti; co += r.consulenze; rate += s.rateMese;
    console.log(s.nome.padEnd(16) + pct(conv).padStart(6) + String(r.appuntamenti).padStart(9) +
      r.consulenze.toFixed(0).padStart(8) + r.vendite.toFixed(1).padStart(9) +
      eur(r.atteso).padStart(12) + eur(r.caricato).padStart(15) + eur(s.rateMese).padStart(10));
  }
  console.log("-".repeat(88));
  console.log("TOTALE".padEnd(16) + "".padStart(6) + String(ap).padStart(9) + co.toFixed(0).padStart(8) +
    v.toFixed(1).padStart(9) + eur(a).padStart(12) + eur(c).padStart(15) + eur(rate).padStart(10));
}
