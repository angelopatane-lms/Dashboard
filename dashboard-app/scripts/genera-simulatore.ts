/*
 * GENERA LA PAGINA DEL SIMULATORE dai tassi misurati.
 *
 * I numeri di partenza non si scrivono a mano nella pagina: li scrive questo
 * generatore leggendo scripts/_tassi-misurati.json. Cosi' quando i tassi si
 * rimisurano - altra finestra, altro mese - basta rilanciare tassi-per-squadra
 * e poi questo, e la pagina riparte dai numeri nuovi senza che nessuno debba
 * ricopiare una percentuale.
 */
import fs from "fs";

const m = JSON.parse(fs.readFileSync("scripts/_tassi-misurati.json", "utf8"));
const VIA = ["Giusy Pucci"];  // Advisor ICMD dal 1 gennaio 2027
const SOGLIA = 2;

const squadre = m.squadre
  .map((s: any) => {
    const suoi = m.setter.filter((x: any) => x.squadra === s.nome && !VIA.includes(x.nome));
    return {
      nome: s.nome,
      bravi: suoi.filter((x: any) => x.alGiorno >= SOGLIA).length,
      meno: suoi.filter((x: any) => x.alGiorno < SOGLIA).length,
      showUp: +(s.showUp * 100).toFixed(1),
      conv: +(s.conversioneSetter * 100).toFixed(1),
      ticket: s.ticketSetter,
      acconto: s.accontoSetter,
      rate: Math.round((s.cassaRate / m.finestra.giorni) * 31),
      svolte: s.svolte,
      vendite: s.venditeDaSetter,
      chi: suoi.map((x: any) => `${x.nome} ${x.alGiorno}`).join(" · ")
    };
  })
  .filter((s: any) => s.bravi + s.meno > 0);

const righe = squadre.map((s: any, i: number) => `
      <tr data-i="${i}">
        <th scope="row">${s.nome}<small>${s.chi}</small></th>
        <td><input type="number" id="bravi${i}" value="${s.bravi}" min="0" step="1" aria-label="${s.nome}: setter al ritmo alto"></td>
        <td><input type="number" id="meno${i}" value="${s.meno}" min="0" step="1" aria-label="${s.nome}: setter al ritmo basso"></td>
        <td><input type="number" id="show${i}" value="${s.showUp}" min="0" max="100" step="0.1" aria-label="${s.nome}: show up"></td>
        <td><input type="number" id="conv${i}" value="${s.conv}" min="0" max="100" step="0.1" aria-label="${s.nome}: conversione"></td>
        <td><input type="number" id="ticket${i}" value="${s.ticket}" min="0" step="50" aria-label="${s.nome}: prezzo medio"></td>
        <td><input type="number" id="acconto${i}" value="${s.acconto}" min="0" step="50" aria-label="${s.nome}: acconto medio"></td>
        <td><input type="number" id="rate${i}" value="${s.rate}" min="0" step="100" aria-label="${s.nome}: rate del mese"></td>
        <td class="out" id="app${i}">—</td>
        <td class="out" id="cons${i}">—</td>
        <td class="out" id="vend${i}">—</td>
        <td class="out soldi" id="att${i}">—</td>
        <td class="out soldi" id="car${i}">—</td>
      </tr>`).join("");

const html = `<!DOCTYPE html>
<html lang="it">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Simulatore fatturato atteso e caricato</title>
<meta name="claude:search" content="Simulatore di fatturato atteso e caricato per le squadre commerciali. Si cambiano appuntamenti al giorno, numero di setter, show up, conversione, prezzo medio e acconto, e la pagina ricalcola subito vendite, fatturato atteso e caricato del mese per ogni squadra e in totale. Parte dai tassi misurati su tre mesi di vendita telefonica. Somiglia a un foglio di calcolo con quattro scenari di conversione pronti.">
<style>
  :root{
    --bordo:#e3e3e0; --testo:#1a1a1a; --tenue:#6b6b66; --sfondo:#faf9f7;
    --carta:#fff; --righe:#f5f4f1; --accento:#1f4f3f; --pieno:#e8f0ec;
  }
  *{box-sizing:border-box}
  body{margin:0;background:var(--sfondo);color:var(--testo);
    font:16px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;
    padding:28px 20px 60px}
  .foglio{max-width:1180px;margin:0 auto}
  h1{font-size:24px;font-weight:500;margin:0 0 4px}
  .sotto{color:var(--tenue);font-size:14px;margin:0 0 24px}
  .pannello{background:var(--carta);border:1px solid var(--bordo);border-radius:12px;
    padding:16px 18px;margin-bottom:18px}
  .pannello h2{font-size:15px;font-weight:500;margin:0 0 12px}
  .globali{display:flex;flex-wrap:wrap;gap:22px;align-items:flex-end}
  .campo{display:flex;flex-direction:column;gap:5px}
  .campo label{font-size:12px;color:var(--tenue)}
  input[type=number]{font:inherit;font-size:14px;width:82px;padding:7px 9px;
    border:1px solid var(--bordo);border-radius:7px;background:var(--carta);color:var(--testo);
    text-align:right;-moz-appearance:textfield}
  input[type=number]:focus{outline:2px solid var(--accento);outline-offset:-1px}
  .scenari{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
  button{font:inherit;font-size:13px;padding:7px 14px;border:1px solid var(--bordo);
    border-radius:7px;background:var(--carta);color:var(--testo);cursor:pointer}
  button:hover{border-color:#b9b9b4}
  button.scelto{background:var(--pieno);border-color:var(--accento);color:var(--accento)}
  .tabellona{background:var(--carta);border:1px solid var(--bordo);border-radius:12px;
    overflow-x:auto}
  table{border-collapse:collapse;width:100%;min-width:1080px;font-size:14px}
  thead th{font-weight:500;font-size:11.5px;color:var(--tenue);text-align:right;
    padding:12px 8px 8px;border-bottom:1px solid var(--bordo);white-space:nowrap;
    text-transform:uppercase;letter-spacing:.04em}
  thead th.gruppo{text-align:center;border-bottom:none;padding-bottom:2px;
    color:var(--accento);letter-spacing:.08em}
  tbody th{text-align:left;font-weight:500;padding:10px 8px;white-space:nowrap}
  tbody th small{display:block;font-weight:400;font-size:11px;color:var(--tenue);
    max-width:230px;white-space:normal;line-height:1.35;margin-top:2px}
  td{padding:6px 8px;text-align:right}
  tbody tr:nth-child(even){background:var(--righe)}
  .out{font-variant-numeric:tabular-nums;color:var(--tenue)}
  .soldi{color:var(--testo);font-weight:500}
  tfoot th,tfoot td{border-top:2px solid var(--bordo);padding:12px 8px;
    font-weight:500;font-variant-numeric:tabular-nums}
  tfoot th{text-align:left}
  .divisorio{border-left:1px solid var(--bordo)}
  .note{margin-top:22px;font-size:13px;color:var(--tenue);line-height:1.7}
  .note h2{font-size:14px;color:var(--testo);font-weight:500;margin:0 0 8px}
  .note p{margin:0 0 10px}
  .riquadri{display:flex;flex-wrap:wrap;gap:12px;margin-bottom:18px}
  .riquadro{flex:1 1 200px;background:var(--carta);border:1px solid var(--bordo);
    border-radius:12px;padding:14px 16px}
  .riquadro .eti{font-size:12px;color:var(--tenue);margin-bottom:4px}
  .riquadro .num{font-size:25px;font-weight:500;font-variant-numeric:tabular-nums}
  .riquadro .pie{font-size:11.5px;color:var(--tenue);margin-top:3px}
</style>
</head>
<body>
<div class="foglio">
  <h1>Simulatore: fatturato atteso e caricato</h1>
  <p class="sotto">Parte dai tassi misurati su ${m.finestra.da} → ${m.finestra.a}
     (${m.finestra.giorni} giorni), solo vendita telefonica. Cambia un numero qualsiasi e tutto si ricalcola.</p>

  <div class="riquadri">
    <div class="riquadro"><div class="eti">Appuntamenti fissati</div><div class="num" id="totApp">—</div><div class="pie">nel mese</div></div>
    <div class="riquadro"><div class="eti">Consulenze svolte</div><div class="num" id="totCons">—</div><div class="pie">chi si presenta</div></div>
    <div class="riquadro"><div class="eti">Vendite</div><div class="num" id="totVend">—</div><div class="pie">dalla catena setter</div></div>
    <div class="riquadro"><div class="eti">Fatturato atteso</div><div class="num soldi" id="totAtt">—</div><div class="pie">valore dei contratti</div></div>
    <div class="riquadro"><div class="eti">Caricato</div><div class="num soldi" id="totCar">—</div><div class="pie">acconti + rate in cassa</div></div>
  </div>

  <div class="pannello">
    <h2>Parametri del mese</h2>
    <div class="globali">
      <div class="campo"><label for="giorni">Giorni lavorativi</label>
        <input type="number" id="giorni" value="19" min="1" max="31" step="1"></div>
      <div class="campo"><label for="altoRitmo">Appuntamenti al giorno · ritmo alto</label>
        <input type="number" id="altoRitmo" value="5" min="0" step="0.5"></div>
      <div class="campo"><label for="bassoRitmo">Appuntamenti al giorno · ritmo basso</label>
        <input type="number" id="bassoRitmo" value="3" min="0" step="0.5"></div>
      <div class="scenari">
        <button type="button" data-conv="oggi" class="scelto">Conversione di oggi</button>
        <button type="button" data-conv="15">15%</button>
        <button type="button" data-conv="20">20%</button>
        <button type="button" data-conv="25">25%</button>
      </div>
    </div>
  </div>

  <div class="tabellona">
  <table>
    <thead>
      <tr>
        <th></th>
        <th class="gruppo" colspan="3">quanti e quanto bene</th>
        <th class="gruppo" colspan="4">i tassi e i prezzi</th>
        <th class="gruppo divisorio" colspan="5">quello che ne esce</th>
      </tr>
      <tr>
        <th>Squadra</th>
        <th>setter<br>ritmo alto</th>
        <th>setter<br>ritmo basso</th>
        <th>show up %</th>
        <th>conversione %</th>
        <th>prezzo medio €</th>
        <th>acconto medio €</th>
        <th>rate del mese €</th>
        <th class="divisorio">appunt.</th>
        <th>consul.</th>
        <th>vendite</th>
        <th>atteso €</th>
        <th>caricato €</th>
      </tr>
    </thead>
    <tbody>${righe}
    </tbody>
    <tfoot>
      <tr>
        <th>Totale</th>
        <td colspan="7"></td>
        <td class="divisorio" id="fApp">—</td>
        <td id="fCons">—</td>
        <td id="fVend">—</td>
        <td id="fAtt">—</td>
        <td id="fCar">—</td>
      </tr>
    </tfoot>
  </table>
  </div>

  <div class="note">
    <h2>Come leggerla</h2>
    <p><strong>La catena è questa:</strong> appuntamenti = (setter a ritmo alto × 5 + gli altri × 3) × giorni
       lavorativi; consulenze = appuntamenti × show up; vendite = consulenze × conversione;
       fatturato atteso = vendite × prezzo medio; caricato = vendite × acconto medio + le rate già in calendario.</p>
    <p><strong>È un pavimento, non il totale del mese.</strong> Qui c'è solo la parte che nasce da un
       appuntamento fissato da un setter. Nella finestra misurata è meno della metà delle vendite
       telefoniche: le altre se le prende l'advisor da solo, e continueranno ad arrivare comunque,
       fuori da queste cifre.</p>
    <p><strong>Le vendite da evento sono escluse</strong> in ogni numero di questa pagina: non nascono
       da un appuntamento fissato al telefono e hanno i loro conti.</p>
    <p><strong>Le rate non dipendono da gennaio:</strong> sono pagamenti di vendite già fatte, messi qui
       perché il caricato del mese li comprende. Il valore proposto è quello misurato, riportato su 31 giorni.</p>
    <p><strong>Lo show up si misura sugli esiti</strong> — svolte su svolte più no show — non sugli
       appuntamenti presi: quelli presi a fine mese un esito non ce l'hanno ancora.</p>
  </div>
</div>

<script>
const N = ${squadre.length};
const DATI = ${JSON.stringify(squadre.map((s: any) => ({ conv: s.conv })))};
const $ = (id) => document.getElementById(id);
const euro = (v) => Math.round(v).toLocaleString("it-IT");
const num = (id) => { const v = parseFloat($(id).value); return Number.isFinite(v) ? v : 0; };

function conta() {
  const giorni = num("giorni"), alto = num("altoRitmo"), basso = num("bassoRitmo");
  let tApp = 0, tCons = 0, tVend = 0, tAtt = 0, tCar = 0;
  for (let i = 0; i < N; i++) {
    const app = (num("bravi" + i) * alto + num("meno" + i) * basso) * giorni;
    const cons = app * num("show" + i) / 100;
    const vend = cons * num("conv" + i) / 100;
    const att = vend * num("ticket" + i);
    const car = vend * num("acconto" + i) + num("rate" + i);
    $("app" + i).textContent = Math.round(app).toLocaleString("it-IT");
    $("cons" + i).textContent = Math.round(cons).toLocaleString("it-IT");
    $("vend" + i).textContent = vend.toFixed(1).replace(".", ",");
    $("att" + i).textContent = euro(att);
    $("car" + i).textContent = euro(car);
    tApp += app; tCons += cons; tVend += vend; tAtt += att; tCar += car;
  }
  $("fApp").textContent = Math.round(tApp).toLocaleString("it-IT");
  $("fCons").textContent = Math.round(tCons).toLocaleString("it-IT");
  $("fVend").textContent = tVend.toFixed(1).replace(".", ",");
  $("fAtt").textContent = euro(tAtt);
  $("fCar").textContent = euro(tCar);
  $("totApp").textContent = Math.round(tApp).toLocaleString("it-IT");
  $("totCons").textContent = Math.round(tCons).toLocaleString("it-IT");
  $("totVend").textContent = Math.round(tVend).toLocaleString("it-IT");
  $("totAtt").textContent = euro(tAtt) + " €";
  $("totCar").textContent = euro(tCar) + " €";
}

document.querySelectorAll("button[data-conv]").forEach((b) => {
  b.addEventListener("click", () => {
    const quale = b.dataset.conv;
    for (let i = 0; i < N; i++) {
      $("conv" + i).value = quale === "oggi" ? DATI[i].conv : Number(quale);
    }
    document.querySelectorAll("button[data-conv]").forEach((x) => x.classList.remove("scelto"));
    b.classList.add("scelto");
    conta();
  });
});

document.addEventListener("input", (e) => {
  if (e.target.id && e.target.id.startsWith("conv")) {
    document.querySelectorAll("button[data-conv]").forEach((x) => x.classList.remove("scelto"));
  }
  conta();
});

conta();
</script>
<script type="module">const h=self.claude?.hot,$=i=>document.getElementById(i),v=e=>/checkbox|radio/.test(e.type)?e.checked:e.value,was={},t={},L=new Promise(r=>addEventListener('DOMContentLoaded',r)).then(()=>document.querySelectorAll('input,textarea,select').forEach(e=>{if(/^[cr]|-o/.test(e.type)||!/[^a-z](file|select-m.*|pass(wd|words?|code|phrase|port)?|pwd|[a-z]*(secret|token)|(api|private)[\\W_]*keys?|cc(n.*)?|(credit|debit)?card(n.*)?|cv[vc]|security[\\W_]*(code|num.*)|ssn|iban|pin(code)?|t?otp|(account|routing)[\\W_]*n(um(ber)?|o)|one-time)[^a-z]/i.test(['',e.type,e.id,e.name,e.autocomplete,e.ariaLabel,e.placeholder,e.labels?.[0]?.textContent,''].join().replace(/[A-Z]+/g,c=>' '+c)))was[e.id]=v(e)}));let n=0;for(const x of['keydown','pointerdown'])addEventListener(x,e=>e.isTrusted&&(n=0),true);addEventListener('input',e=>{t[e.target.id]=1;h?.snapshot(()=>({_:Object.keys(t).filter(i=>i in was&&$(i)).map(i=>[i,was[i],v($(i))]),n:n+1}))},true);h?.ready(async d=>{await L;if((n=d.n|0)<9)d._?.forEach(([i,a,b])=>{const e=$(i),c=e&&v(e);if(e&&was[i]===a&&c!==b)if(b===!!b)e.click();else if(e.value=b,e.value!==b)e.value=c;else for(const x of['input','change'])e.dispatchEvent(new Event(x,{bubbles:true}))})})</script>
</body>
</html>`;

fs.writeFileSync("scripts/simulatore/index.html", html);
console.log(`scritto scripts/simulatore/index.html  (${(html.length / 1024).toFixed(1)} KB, ${squadre.length} squadre)`);
for (const s of squadre) console.log(`   ${s.nome.padEnd(16)} ${s.bravi} alti + ${s.meno} bassi   showup ${s.showUp}%  conv ${s.conv}%  ticket ${s.ticket}  acconto ${s.acconto}  rate ${s.rate}`);
