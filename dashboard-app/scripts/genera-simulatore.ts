/*
 * GENERA LA PAGINA DEL SIMULATORE dai tassi misurati.
 *
 * I numeri di partenza non si scrivono a mano nella pagina: li scrive questo
 * generatore leggendo scripts/_tassi-misurati.json. Cosi' quando i tassi si
 * rimisurano - altra finestra, altro mese - basta rilanciare tassi-per-squadra
 * e poi questo, e la pagina riparte dai numeri nuovi senza che nessuno debba
 * ricopiare una percentuale.
 *
 * TRE RIGHE PER SQUADRA, UNA TABELLA SOLA. Le vendite telefoniche hanno due
 * origini - l'appuntamento che fissa un setter e quello che l'advisor si
 * procura da solo - e per un po' erano due tabelle separate, perche' hanno
 * leve diverse: la prima si governa con ritmo, show up e conversione, la
 * seconda e' un numero di vendite e basta. Ma chi legge vuole una squadra,
 * non una meccanica: separarle voleva dire tenere mezza pagina di distanza fra
 * due numeri che vanno sommati. Adesso ogni squadra ha la riga dei setter,
 * quella dell'advisor e una terza che chiude il conto con dentro anche le rate.
 *
 * LO STILE STA IN scripts/simulatore.css, ed e' quello delle pagine squadre:
 * stesso blu notte, stesse intestazioni. Due pagine che parlano degli stessi
 * numeri devono sembrare la stessa pagina.
 */
import fs from "fs";

const m = JSON.parse(fs.readFileSync("scripts/_tassi-misurati.json", "utf8"));
const css = fs.readFileSync("scripts/simulatore.css", "utf8");
const VIA = ["Giusy Pucci"];  // Advisor ICMD dal 1 gennaio 2027
const SOGLIA = 2;             // appuntamenti al giorno: sopra, ritmo alto

/*
 * CI SONO TUTTE, ANCHE QUELLE SENZA SETTER PROPRI.
 *
 * MBE Management non ha setter: i suoi appuntamenti glieli fissano setter di
 * altre squadre. La prima versione la lasciava fuori - il generatore scartava
 * chi non aveva nessuno da far ritmare - ma una squadra che vende non sparisce
 * dalla proiezione solo perche' il modello non sa da dove le arrivano gli
 * appuntamenti: sparirebbero i suoi soldi dal totale del mese.
 *
 * Per lei la riga dei setter resta a zero, e TUTTE le sue vendite stanno nella
 * seconda riga: li' dentro ci sono anche quelle procurate da setter altrui,
 * che non e' esattamente "l'advisor da solo", ma e' l'unica riga che non
 * dipende da un organico che quella squadra non ha.
 */
const squadre = m.squadre
  .map((s: any) => {
    const suoi = m.setter.filter((x: any) => x.squadra === s.nome && !VIA.includes(x.nome));
    const haSetter = suoi.length > 0;
    // Senza setter propri, la catena non esiste: tutto va nella seconda riga.
    const senza = haSetter ? s.vendite - s.venditeDaSetter : s.vendite;
    const attesoSenza = haSetter ? s.atteso - s.attesoDaSetter : s.atteso;
    const cassaSenza = haSetter
      ? s.cassaChiusure - s.accontoSetter * s.venditeDaSetter
      : s.cassaChiusure;
    return {
      haSetter,
      nome: s.nome,
      bravi: suoi.filter((x: any) => x.alGiorno >= SOGLIA).length,
      meno: suoi.filter((x: any) => x.alGiorno < SOGLIA).length,
      showUp: haSetter ? +(s.showUp * 100).toFixed(1) : 0,
      conv: haSetter ? +(s.conversioneSetter * 100).toFixed(1) : 0,
      ticket: haSetter ? s.ticketSetter : 0,
      acconto: haSetter ? s.accontoSetter : 0,
      rate: Math.round((s.cassaRate / m.finestra.giorni) * 31),
      // Quello che l'advisor si procura da solo, al ritmo misurato.
      autoVendite: +((senza / m.finestra.giorni) * 31).toFixed(1),
      autoTicket: senza > 0 ? Math.round(attesoSenza / senza) : 0,
      autoAcconto: senza > 0 ? Math.round(cassaSenza / senza) : 0,
      chi: haSetter
        ? suoi.map((x: any) => `${x.nome} ${x.alGiorno}`).join(" · ")
        : "nessun setter: gli appuntamenti glieli fissano setter di altre squadre"
    };
  });

const vuota = '<td class="niente">·</td>';

const righe = squadre.map((s: any, i: number) => `
      <tr class="prima">
        <th scope="rowgroup" rowspan="3" class="nome">${s.nome}<small>${s.chi}</small></th>
        <td class="origine">dai setter</td>
        <td><input type="number" id="bravi${i}" value="${s.bravi}" min="0" step="1" aria-label="${s.nome}: setter a ritmo alto"></td>
        <td><input type="number" id="meno${i}" value="${s.meno}" min="0" step="1" aria-label="${s.nome}: setter a ritmo basso"></td>
        <td><input type="number" id="show${i}" value="${s.showUp}" min="0" max="100" step="0.1" aria-label="${s.nome}: show up"></td>
        <td><input type="number" id="conv${i}" value="${s.conv}" min="0" max="100" step="0.1" aria-label="${s.nome}: conversione"></td>
        <td><input type="number" id="ticket${i}" value="${s.ticket}" min="0" step="50" aria-label="${s.nome}: prezzo medio dai setter"></td>
        <td><input type="number" id="acconto${i}" value="${s.acconto}" min="0" step="50" aria-label="${s.nome}: acconto medio dai setter"></td>
        ${vuota}
        <td class="out divisorio" id="app${i}">—</td>
        <td class="out" id="cons${i}">—</td>
        <td class="out" id="vend${i}">—</td>
        <td class="soldi" id="att${i}">—</td>
        <td class="soldi" id="car${i}">—</td>
      </tr>
      <tr>
        <td class="origine">${s.haSetter ? "l&rsquo;advisor da solo" : "senza setter propri"}</td>
        ${vuota}${vuota}${vuota}${vuota}
        <td><input type="number" id="aTicket${i}" value="${s.autoTicket}" min="0" step="50" aria-label="${s.nome}: prezzo medio senza setter"></td>
        <td><input type="number" id="aAcconto${i}" value="${s.autoAcconto}" min="0" step="50" aria-label="${s.nome}: acconto medio senza setter"></td>
        ${vuota}
        <td class="niente divisorio">·</td>
        <td class="niente">·</td>
        <td><input type="number" id="aVend${i}" value="${s.autoVendite}" min="0" step="0.5" aria-label="${s.nome}: vendite al mese senza setter"></td>
        <td class="soldi" id="aAtt${i}">—</td>
        <td class="soldi" id="aCar${i}">—</td>
      </tr>
      <tr class="sintesi">
        <td class="origine">in tutto</td>
        ${vuota}${vuota}${vuota}${vuota}${vuota}${vuota}
        <td><input type="number" id="rate${i}" value="${s.rate}" min="0" step="100" aria-label="${s.nome}: rate del mese"></td>
        <td class="niente divisorio">·</td>
        <td class="niente">·</td>
        <td id="tVend${i}">—</td>
        <td id="tAtt${i}">—</td>
        <td id="tCar${i}">—</td>
      </tr>`).join("");

const html = `<!DOCTYPE html>
<html lang="it">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Simulatore fatturato atteso e caricato</title>
<meta name="claude:search" content="Simulatore di fatturato atteso e caricato per le squadre commerciali. Si cambiano giorni lavorativi, appuntamenti al giorno, numero di setter, show up, conversione, prezzo medio e acconto, e la pagina ricalcola subito vendite, fatturato atteso e caricato del mese per ogni squadra e in totale. Ogni squadra ha tre righe: quello che nasce dagli appuntamenti dei setter, quello che l'advisor si procura da solo, e la somma con le rate. Parte dai tassi misurati su tre mesi di vendita telefonica.">
<style>
${css}</style>
</head>
<body>
<div class="foglio">
  <h1>Simulatore: fatturato atteso e caricato</h1>
  <p class="sotto">Parte dai tassi misurati su ${m.finestra.da} &rarr; ${m.finestra.a}
     (${m.finestra.giorni} giorni), solo vendita telefonica. Cambia un numero qualsiasi e tutto si ricalcola.</p>

  <div class="tessere">
    <div class="tessera"><div class="eti">Appuntamenti</div><div class="num" id="totApp">—</div><div class="pie">fissati dai setter</div></div>
    <div class="tessera"><div class="eti">Consulenze</div><div class="num" id="totCons">—</div><div class="pie">svolte, chi si presenta</div></div>
    <div class="tessera"><div class="eti">Vendite</div><div class="num" id="totVend">—</div><div class="pie">setter e advisor insieme</div></div>
    <div class="tessera soldi"><div class="eti">Fatturato atteso</div><div class="num" id="totAtt">—</div><div class="pie">tutto il mese</div></div>
    <div class="tessera soldi"><div class="eti">Caricato</div><div class="num" id="totCar">—</div><div class="pie">acconti pi&ugrave; rate, tutto il mese</div></div>
  </div>

  <div class="pannello">
    <h2>Parametri del mese</h2>
    <div class="globali">
      <div class="campo"><label for="giorni">Giorni lavorativi <em>gennaio ne ha 19 feriali</em></label>
        <input type="number" id="giorni" value="30" min="1" max="31" step="1"></div>
      <div class="campo"><label for="altoRitmo">Appuntamenti al giorno &middot; ritmo alto</label>
        <input type="number" id="altoRitmo" value="5" min="0" step="0.5"></div>
      <div class="campo"><label for="bassoRitmo">Appuntamenti al giorno &middot; ritmo basso</label>
        <input type="number" id="bassoRitmo" value="3" min="0" step="0.5"></div>
      <div class="scenari">
        <span class="eti">Conversione</span>
        <button type="button" class="scen" data-conv="oggi" aria-pressed="true">di oggi</button>
        <button type="button" class="scen" data-conv="15" aria-pressed="false">15%</button>
        <button type="button" class="scen" data-conv="20" aria-pressed="false">20%</button>
        <button type="button" class="scen" data-conv="25" aria-pressed="false">25%</button>
      </div>
    </div>
  </div>

  <div class="tabellona">
  <div class="scorri">
  <table>
    <thead>
      <tr>
        <th class="vuota" colspan="2"></th>
        <th colspan="2">a che ritmo</th>
        <th colspan="2">i tassi</th>
        <th colspan="3">prezzi e cassa</th>
        <th class="divisorio" colspan="5">quello che ne esce</th>
      </tr>
      <tr>
        <th colspan="2">Squadra</th>
        <th>setter<br>ritmo alto</th>
        <th>setter<br>ritmo basso</th>
        <th>show up %</th>
        <th>conversione %</th>
        <th>prezzo medio &euro;</th>
        <th>acconto medio &euro;</th>
        <th>rate del mese &euro;</th>
        <th class="divisorio">appunt.</th>
        <th>consul.</th>
        <th>vendite</th>
        <th>atteso &euro;</th>
        <th>caricato &euro;</th>
      </tr>
    </thead>
    <tbody>${righe}
    </tbody>
    <tfoot>
      <tr>
        <th colspan="2">Il mese, in tutto</th>
        <td class="vuota" colspan="7">tutte le squadre commerciali, ICMD esclusa</td>
        <td class="divisorio" id="fApp">—</td>
        <td id="fCons">—</td>
        <td id="fVend">—</td>
        <td id="fAtt">—</td>
        <td id="fCar">—</td>
      </tr>
    </tfoot>
  </table>
  </div>
  </div>

  <div class="note">
    <h2>Come leggerla</h2>
    <p><strong>Ogni squadra ha tre righe.</strong> <em>Dai setter</em> &egrave; la catena che si governa:
       appuntamenti = (setter a ritmo alto &times; 5 + gli altri &times; 3) &times; giorni lavorativi;
       consulenze = appuntamenti &times; show up; vendite = consulenze &times; conversione.
       <em>L'advisor da solo</em> sono gli appuntamenti che l'advisor prende per s&eacute;, senza un setter
       dietro: non si muovono cambiando il ritmo, e infatti l&igrave; le vendite al mese si scrivono a mano.
       <em>In tutto</em> somma le due, e aggiunge le rate.</p>
    <p><strong>MBE Management non ha setter propri:</strong> i suoi appuntamenti glieli fissano setter di
       altre squadre. Per lei la prima riga resta a zero e tutte le vendite stanno nella seconda, che
       quindi comprende anche quelle procurate da altri. Se un domani le danno un setter, bastera&rsquo;
       scriverlo nella prima riga e la catena si accende.</p>
    <p><strong>Pi&ugrave; della met&agrave; delle vendite telefoniche non passa dai setter</strong> — 117 su 211 nella
       finestra misurata. &Egrave; il motivo per cui la seconda riga esiste: senza, il mese sembrerebbe molto
       pi&ugrave; povero di com'&egrave;.</p>
    <p><strong>Le vendite da evento sono escluse</strong> in ogni numero di questa pagina: non nascono da un
       appuntamento fissato al telefono e hanno i loro conti.</p>
    <p><strong>Le rate non dipendono da questo mese:</strong> sono pagamenti di vendite gi&agrave; fatte, e stanno
       qui perch&eacute; il caricato le comprende. Il valore proposto &egrave; quello misurato, riportato su 31 giorni.</p>
    <p><strong>Lo show up si misura sugli esiti</strong> — svolte su svolte pi&ugrave; no show — non sugli
       appuntamenti presi: quelli presi a fine mese un esito non ce l'hanno ancora.</p>
  </div>
</div>

<script>
const N = ${squadre.length};
const DATI = ${JSON.stringify(squadre.map((s: any) => ({ conv: s.conv })))};
const $ = (id) => document.getElementById(id);
const euro = (v) => Math.round(v).toLocaleString("it-IT");
const dec = (v) => v.toFixed(1).replace(".", ",");
const num = (id) => { const v = parseFloat($(id).value); return Number.isFinite(v) ? v : 0; };

function conta() {
  const giorni = num("giorni"), alto = num("altoRitmo"), basso = num("bassoRitmo");
  let fApp = 0, fCons = 0, fVend = 0, fAtt = 0, fCar = 0;

  for (let i = 0; i < N; i++) {
    // 1. La catena dei setter.
    const app = (num("bravi" + i) * alto + num("meno" + i) * basso) * giorni;
    const cons = app * num("show" + i) / 100;
    const vend = cons * num("conv" + i) / 100;
    const att = vend * num("ticket" + i);
    const car = vend * num("acconto" + i);
    $("app" + i).textContent = euro(app);
    $("cons" + i).textContent = euro(cons);
    $("vend" + i).textContent = dec(vend);
    $("att" + i).textContent = euro(att);
    $("car" + i).textContent = euro(car);

    // 2. Quello che l'advisor si procura da solo.
    const aVend = num("aVend" + i);
    const aAtt = aVend * num("aTicket" + i);
    const aCar = aVend * num("aAcconto" + i);
    $("aAtt" + i).textContent = euro(aAtt);
    $("aCar" + i).textContent = euro(aCar);

    // 3. Il conto della squadra, rate comprese.
    const rate = num("rate" + i);
    $("tVend" + i).textContent = dec(vend + aVend);
    $("tAtt" + i).textContent = euro(att + aAtt);
    $("tCar" + i).textContent = euro(car + aCar + rate);

    fApp += app; fCons += cons; fVend += vend + aVend;
    fAtt += att + aAtt; fCar += car + aCar + rate;
  }

  $("fApp").textContent = euro(fApp);
  $("fCons").textContent = euro(fCons);
  $("fVend").textContent = dec(fVend);
  $("fAtt").textContent = euro(fAtt);
  $("fCar").textContent = euro(fCar);
  $("totApp").textContent = euro(fApp);
  $("totCons").textContent = euro(fCons);
  $("totVend").textContent = euro(fVend);
  $("totAtt").textContent = euro(fAtt) + " €";
  $("totCar").textContent = euro(fCar) + " €";
}

const bottoni = document.querySelectorAll("button[data-conv]");
const spegniTutti = () => bottoni.forEach((x) => x.setAttribute("aria-pressed", "false"));

bottoni.forEach((b) => {
  b.addEventListener("click", () => {
    const quale = b.dataset.conv;
    for (let i = 0; i < N; i++) {
      $("conv" + i).value = quale === "oggi" ? DATI[i].conv : Number(quale);
    }
    spegniTutti();
    b.setAttribute("aria-pressed", "true");
    conta();
  });
});

// Toccata a mano una conversione, nessuno scenario e' piu' quello scelto:
// lasciare il bottone acceso direbbe una cosa che non e' piu' vera.
document.addEventListener("input", (e) => {
  if (e.target.id && e.target.id.startsWith("conv")) spegniTutti();
  conta();
});

conta();
</script>
<script type="module">const h=self.claude?.hot,$=i=>document.getElementById(i),v=e=>/checkbox|radio/.test(e.type)?e.checked:e.value,was={},t={},L=new Promise(r=>addEventListener('DOMContentLoaded',r)).then(()=>document.querySelectorAll('input,textarea,select').forEach(e=>{if(/^[cr]|-o/.test(e.type)||!/[^a-z](file|select-m.*|pass(wd|words?|code|phrase|port)?|pwd|[a-z]*(secret|token)|(api|private)[\\W_]*keys?|cc(n.*)?|(credit|debit)?card(n.*)?|cv[vc]|security[\\W_]*(code|num.*)|ssn|iban|pin(code)?|t?otp|(account|routing)[\\W_]*n(um(ber)?|o)|one-time)[^a-z]/i.test(['',e.type,e.id,e.name,e.autocomplete,e.ariaLabel,e.placeholder,e.labels?.[0]?.textContent,''].join().replace(/[A-Z]+/g,c=>' '+c)))was[e.id]=v(e)}));let n=0;for(const x of['keydown','pointerdown'])addEventListener(x,e=>e.isTrusted&&(n=0),true);addEventListener('input',e=>{t[e.target.id]=1;h?.snapshot(()=>({_:Object.keys(t).filter(i=>i in was&&$(i)).map(i=>[i,was[i],v($(i))]),n:n+1}))},true);h?.ready(async d=>{await L;if((n=d.n|0)<9)d._?.forEach(([i,a,b])=>{const e=$(i),c=e&&v(e);if(e&&was[i]===a&&c!==b)if(b===!!b)e.click();else if(e.value=b,e.value!==b)e.value=c;else for(const x of['input','change'])e.dispatchEvent(new Event(x,{bubbles:true}))})})</script>
</body>
</html>`;

fs.writeFileSync("scripts/simulatore/index.html", html);
console.log(`scritto scripts/simulatore/index.html  (${(html.length / 1024).toFixed(1)} KB, ${squadre.length} squadre, 3 righe ciascuna)`);
