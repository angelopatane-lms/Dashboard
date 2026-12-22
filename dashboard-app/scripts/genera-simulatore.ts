/*
 * GENERA LA PAGINA DEL SIMULATORE dai tassi misurati.
 *
 * I numeri di partenza non si scrivono a mano: li scrive questo generatore
 * leggendo scripts/_tassi-misurati.json. Rimisurati i tassi, basta rilanciarlo
 * e la pagina riparte dai numeri nuovi senza ricopiare una percentuale.
 *
 * DUE CATENE, NON UNA SOLA PIU' UN BLOCCO FERMO.
 * La riunione di gennaio 2027 chiede tre appuntamenti al giorno a ogni advisor,
 * oltre ai cinque e tre dei setter. Prima la parte degli advisor era un numero
 * di vendite misurato e immobile; adesso e' una catena come l'altra - persone,
 * ritmo, show up, conversione - perche' e' diventata una leva che si governa.
 * Le due catene hanno tassi diversi e vanno tenute separate: un appuntamento
 * che l'advisor si prende da solo non si presenta ne' converte come quello che
 * gli passa un setter.
 *
 * SOLO HIGH TICKET, SOLO TELEFONICA. Fuori i biglietti ICMD e le vendite da
 * evento: hanno conti loro e non nascono da appuntamenti fissati al telefono.
 *
 * NIENTE RATE DI VENDITE VECCHIE. Il caricato qui dentro e' quello che la
 * vendita del mese porta nel mese: l'acconto, piu' le rate che la stessa
 * vendita paga prima che il mese finisca.
 *
 * LO STILE STA IN scripts/simulatore.css, ed e' quello delle pagine squadre.
 */
import fs from "fs";

/*
 * DUE COPIE, DALLO STESSO CODICE.
 *
 *   npx tsx scripts/genera-simulatore.ts            quella di lavoro
 *   npx tsx scripts/genera-simulatore.ts --pubblica  quella da condividere
 *
 * La differenza e' una sola: la copia da condividere non porta i nomi dei
 * setter col loro ritmo individuale. Dietro una password ci va comunque un
 * pubblico piu' largo di chi lavora ai numeri, e le prestazioni di una persona
 * con nome e cognome non servono a leggere una proiezione per squadra.
 * Il conteggio resta - due a ritmo alto, tre a ritmo basso - perche' quello si
 * cambia nel simulatore ed e' la leva.
 */
const PUBBLICA = process.argv.includes("--pubblica");

/*
 * --squadre scrive i numeri nel progetto delle pagine per squadra, dove il
 * simulatore vive dietro il pass della direzione. Li' la pagina non porta
 * dentro di se' nessuna cifra: le chiede a una rotta che controlla il pass,
 * e questo file e' quello che la rotta consegna.
 *
 * PERCHE' UN FILE E NON UNA MISURA DAL VIVO. Misurare vuol dire sfogliare
 * tre mesi di Boom e di appuntamenti: due minuti buoni, che nessuna pagina
 * web puo' far aspettare e nessuna funzione Vercel puo' reggere. I tassi
 * cambiano lentamente - sono medie su tre mesi - quindi si rimisurano quando
 * serve, e la pagina dice sempre di quando sono.
 */
const PER_SQUADRE = process.argv.includes("--squadre");
const CARTELLA_SQUADRE = "C:/Users/Angelo/Desktop/Windserf/Squadre";

const m = JSON.parse(fs.readFileSync("scripts/_tassi-misurati.json", "utf8"));
const css = fs.readFileSync("scripts/simulatore.css", "utf8");
const VIA = ["Giusy Pucci"];  // Advisor ICMD dal 1 gennaio 2027
const SOGLIA = 2;
const virgola = (v: number) => String(v).replace(".", ",");             // appuntamenti al giorno: sopra, ritmo alto

const squadre = m.squadre
  .filter((s: any) => !s.separata)
  .map((s: any) => {
    const suoi = m.setter.filter((x: any) => x.squadra === s.nome && !VIA.includes(x.nome));
    const haSetter = suoi.length > 0;
    return {
      haSetter,
      nome: s.nome,
      bravi: suoi.filter((x: any) => x.alGiorno >= SOGLIA).length,
      meno: suoi.filter((x: any) => x.alGiorno < SOGLIA).length,
      showUp: haSetter ? +(s.showUp * 100).toFixed(1) : 0,
      conv: haSetter ? +(s.conversioneSetter * 100).toFixed(1) : 0,
      ticket: haSetter ? s.ticketSetter : 0,
      acconto: haSetter ? s.accontoSetter : 0,
      // La catena degli advisor, misurata sugli appuntamenti che si fissano da soli.
      advisor: s.advisorAttivi ?? 0,
      advOggi: +(s.advAlGiorno ?? 0).toFixed(2),
      advShow: +((s.advShowUp ?? 0) * 100).toFixed(1),
      advConv: +((s.advConversione ?? 0) * 100).toFixed(1),
      advSvolte: s.advSvolte ?? 0,
      advVendite: s.venditeDaSe ?? 0,
      advTicket: s.ticketDaSe ?? 0,
      // QUANTI SE NE FISSANO OGGI, in quella squadra, al giorno: setter e
      // advisor insieme. Serve a leggere la proiezione per quello che e' - il
      // valore di una regola se viene tenuta - invece che come una previsione.
      oggiAlGiorno: +(((s.fissati + (s.advFissati ?? 0)) / (m.finestra.feriali || 65))).toFixed(1),
      advAcconto: s.accontoDaSe ?? 0,
      // UNO PER RIGA, non una sfilza separata da puntini: sotto il nome della
      // squadra si leggono come un elenco di persone, che e' quello che sono.
      elenco: haSetter ? suoi.map((x: any) => `${x.nome} ${virgola(x.alGiorno)}`) : [],
      // GLI ADVISOR ALLO STESSO MODO: nome, cognome e a che ritmo si fissano
      // appuntamenti da soli. Il dato c'era gia', ma stretto dentro la riga
      // della tabella e in rosso: letto li' confondeva i tassi della riga con
      // il ritmo delle persone. Sotto il nome della squadra, accanto ai setter,
      // dice quello che deve dire - chi sono e quanto fanno oggi.
      elencoAdvisor: (s.advisorElenco ?? []).map((x: any) => `${x.nome} ${virgola(x.alGiorno)}`),
      chi: !haSetter
        ? "nessun setter al momento"
        : PUBBLICA
          ? `${suoi.length} setter`
          : suoi.map((x: any) => `${x.nome} ${virgola(x.alGiorno)}`).join(" · ")
    };
  });

const vuota = '<td class="niente">·</td>';

const righe = squadre.map((s: any, i: number) => `
      <tr class="prima">
        <th scope="rowgroup" rowspan="3" class="nome">${s.nome}<small>${s.chi}</small></th>
        <td class="origine">fissati dai setter</td>
        <td><input type="number" id="bravi${i}" value="${s.bravi}" min="0" step="1" aria-label="${s.nome}: setter a ritmo alto"></td>
        <td><input type="number" id="meno${i}" value="${s.meno}" min="0" step="1" aria-label="${s.nome}: setter a ritmo basso"></td>
        <td><input type="number" id="show${i}" value="${s.showUp}" min="0" max="100" step="0.1" aria-label="${s.nome}: show up dei setter"></td>
        <td><input type="number" id="conv${i}" value="${s.conv}" min="0" max="100" step="0.1" aria-label="${s.nome}: conversione dai setter"></td>
        <td><input type="number" id="ticket${i}" value="${s.ticket}" min="0" step="50" aria-label="${s.nome}: prezzo medio dai setter"></td>
        <td><input type="number" id="acconto${i}" value="${s.acconto}" min="0" step="50" aria-label="${s.nome}: incasso subito dai setter"></td>
        <td class="out divisorio" id="app${i}">—</td>
        <td class="out" id="cons${i}">—</td>
        <td class="out" id="vend${i}">—</td>
        <td class="soldi" id="att${i}">—</td>
        <td class="soldi" id="car${i}">—</td>
      </tr>
      <tr>
        <td class="origine">fissati dagli advisor<small${s.advSvolte < 60 ? ' class="fragile"' : ''}>oggi ${String(s.advOggi).replace(".", ",")} al giorno &middot; tassi su ${s.advSvolte} consulenze</small></td>
        <td><input type="number" id="adv${i}" value="${s.advisor}" min="0" step="1" aria-label="${s.nome}: quanti advisor"></td>
        ${vuota}
        <td><input type="number" id="aShow${i}" value="${s.advShow}" min="0" max="100" step="0.1" aria-label="${s.nome}: show up degli advisor"></td>
        <td><input type="number" id="aConv${i}" value="${s.advConv}" min="0" max="100" step="0.1" aria-label="${s.nome}: conversione degli advisor"></td>
        <td><input type="number" id="aTicket${i}" value="${s.advTicket}" min="0" step="50" aria-label="${s.nome}: prezzo medio degli advisor"></td>
        <td><input type="number" id="aAcconto${i}" value="${s.advAcconto}" min="0" step="50" aria-label="${s.nome}: incasso subito degli advisor"></td>
        <td class="out divisorio" id="aApp${i}">—</td>
        <td class="out" id="aCons${i}">—</td>
        <td class="out" id="aVend${i}">—</td>
        <td class="soldi" id="aAtt${i}">—</td>
        <td class="soldi" id="aCar${i}">—</td>
      </tr>
      <tr class="sintesi">
        <td class="origine">in tutto</td>
        ${vuota}${vuota}${vuota}${vuota}${vuota}${vuota}
        <td class="divisorio" id="tApp${i}">—</td>
        <td id="tCons${i}">—</td>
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
<meta name="claude:search" content="Simulatore di fatturato atteso e caricato per le squadre commerciali a gennaio 2027. Due catene per ogni squadra: gli appuntamenti che fissano i setter (5 al giorno i piu' bravi, 3 gli altri) e i 3 al giorno che ogni advisor deve fissarsi da solo per la regola nuova. Si cambiano giorni lavorativi, ritmo, numero di persone, show up, conversione, prezzo medio e incasso immediato, e la pagina ricalcola vendite, fatturato atteso e caricato del mese per squadra e in totale. Solo vendite High Ticket telefoniche; niente biglietti ICMD, niente vendite da evento, niente rate di vendite di altri mesi.">
<style>
${css}</style>
</head>
<body>
<div class="foglio">
  <h1>Simulatore: fatturato atteso e caricato</h1>
  <p class="sotto">Tassi misurati su ${m.finestra.da} &rarr; ${m.finestra.a} (${m.finestra.giorni} giorni), solo vendite
     High Ticket telefoniche. Il caricato &egrave; quello che la vendita porta nel mese: acconto e rate dello stesso mese.</p>

  <div class="tessere">
    <div class="tessera"><div class="eti">Appuntamenti</div><div class="num" id="totApp">—</div><div class="pie">setter e advisor</div></div>
    <div class="tessera"><div class="eti">Consulenze</div><div class="num" id="totCons">—</div><div class="pie">svolte, chi si presenta</div></div>
    <div class="tessera"><div class="eti">Vendite</div><div class="num" id="totVend">—</div><div class="pie">nel mese</div></div>
    <div class="tessera soldi"><div class="eti">Fatturato atteso</div><div class="num" id="totAtt">—</div><div class="pie">valore dei contratti</div></div>
    <div class="tessera soldi"><div class="eti">Caricato</div><div class="num" id="totCar">—</div><div class="pie">acconti e rate del mese</div></div>
  </div>

  <div class="pannello">
    <h2>Parametri del mese</h2>
    <div class="globali">
      <div class="campo"><label for="giorni">Giorni lavorativi <em>gennaio ne ha 19 feriali</em></label>
        <input type="number" id="giorni" value="19" min="1" max="31" step="1"></div>
      <div class="campo"><label for="altoRitmo">Setter pi&ugrave; bravi <em>appuntamenti al giorno</em></label>
        <input type="number" id="altoRitmo" value="5" min="0" step="0.5"></div>
      <div class="campo"><label for="bassoRitmo">Gli altri setter <em>appuntamenti al giorno</em></label>
        <input type="number" id="bassoRitmo" value="3" min="0" step="0.5"></div>
      <div class="campo spicca"><label for="advRitmo">Ogni advisor <em>fissati da s&eacute;, al giorno</em></label>
        <input type="number" id="advRitmo" value="3" min="0" step="0.5"></div>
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
        <th colspan="2">quante persone</th>
        <th colspan="2">i tassi</th>
        <th colspan="2">prezzi e cassa</th>
        <th class="divisorio" colspan="5">quello che ne esce</th>
      </tr>
      <tr>
        <th colspan="2">Squadra</th>
        <th>a ritmo alto</th>
        <th>a ritmo basso</th>
        <th>show up %</th>
        <th>conversione %</th>
        <th>prezzo medio &euro;</th>
        <th>subito in cassa &euro;</th>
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
        <td class="vuota" colspan="6">tutte le squadre commerciali</td>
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
    <p><strong>Ogni squadra ha due catene e una somma.</strong> <em>Fissati dai setter</em>: appuntamenti =
       (setter a ritmo alto &times; 5 + gli altri &times; 3) &times; giorni. <em>Fissati dagli advisor</em>: la regola
       nuova, appuntamenti = advisor &times; 3 &times; giorni. Poi tutte e due allo stesso modo: consulenze =
       appuntamenti &times; show up, vendite = consulenze &times; conversione.</p>
    <p><strong>I tassi delle due catene sono diversi, e vanno tenuti separati.</strong> Un appuntamento che
       l'advisor si prende da solo non si presenta n&eacute; converte come quello che gli passa un setter: i numeri
       proposti sono quelli misurati, catena per catena.</p>
    <p><strong>Tre al giorno &egrave; un salto, non un ritocco.</strong> Sotto a ogni squadra c'&egrave; a che ritmo i suoi
       advisor si fissano appuntamenti oggi: tra lo 0,3 e l'1 al giorno. Tre vuol dire da tre a dieci volte
       tanto, e la proiezione vale solo se quel ritmo si tiene davvero, tutti i giorni.</p>
    <p><strong>Attenzione ai tassi misurati su pochi casi</strong> (in rosso sotto il nome della catena). La
       conversione degli advisor di Diventa Coach &egrave; il 52,8%, ma su 36 consulenze soltanto: sono gli
       appuntamenti che oggi un advisor sceglie di prendersi, i pi&ugrave; caldi che ha. Moltiplicarne il numero per
       dieci non tiene quel tasso — i lead che si chiamano per arrivare a tre al giorno sono pi&ugrave; freddi.
       Su quella riga la proiezione a conversione di oggi va letta come un tetto, non come una previsione;
       gli scenari al 15, 20 e 25% danno una lettura pi&ugrave; prudente.</p>
    <p><strong>Solo High Ticket, solo telefonica.</strong> Fuori i biglietti ICMD e le vendite da evento. Senza
       questo filtro entravano 228 biglietti da 330 euro medi venduti senza consulenza, e la conversione
       saliva a percentuali impossibili.</p>
    <p><strong>Il caricato &egrave; quello che il mese porta nel mese:</strong> l'acconto della vendita pi&ugrave; le rate che
       quella stessa vendita paga prima che il mese finisca. Le rate di contratti firmati mesi fa arrivano
       comunque e non dipendono da quanti appuntamenti si fissano: stanno fuori.</p>
    <p><strong>Lo show up si misura sugli esiti</strong> — svolte su svolte pi&ugrave; no show — non sugli appuntamenti
       presi: quelli presi a fine mese un esito non ce l'hanno ancora.</p>
  </div>
</div>

<script>
const N = ${squadre.length};
const DATI = ${JSON.stringify(squadre.map((s: any) => ({ conv: s.conv, aConv: s.advConv })))};
const $ = (id) => document.getElementById(id);
const euro = (v) => Math.round(v).toLocaleString("it-IT");
const dec = (v) => v.toFixed(1).replace(".", ",");
const num = (id) => { const v = parseFloat($(id).value); return Number.isFinite(v) ? v : 0; };

function conta() {
  const giorni = num("giorni"), alto = num("altoRitmo"), basso = num("bassoRitmo"), ritmoAdv = num("advRitmo");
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

    // 2. La catena degli advisor: stessa aritmetica, tassi suoi.
    const aApp = num("adv" + i) * ritmoAdv * giorni;
    const aCons = aApp * num("aShow" + i) / 100;
    const aVend = aCons * num("aConv" + i) / 100;
    const aAtt = aVend * num("aTicket" + i);
    const aCar = aVend * num("aAcconto" + i);
    $("aApp" + i).textContent = euro(aApp);
    $("aCons" + i).textContent = euro(aCons);
    $("aVend" + i).textContent = dec(aVend);
    $("aAtt" + i).textContent = euro(aAtt);
    $("aCar" + i).textContent = euro(aCar);

    // 3. Il conto della squadra.
    $("tApp" + i).textContent = euro(app + aApp);
    $("tCons" + i).textContent = euro(cons + aCons);
    $("tVend" + i).textContent = dec(vend + aVend);
    $("tAtt" + i).textContent = euro(att + aAtt);
    $("tCar" + i).textContent = euro(car + aCar);

    fApp += app + aApp; fCons += cons + aCons; fVend += vend + aVend;
    fAtt += att + aAtt; fCar += car + aCar;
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

// Uno scenario muove tutte e due le catene: una conversione al 20% che valesse
// solo per i setter direbbe meta' della verita'.
bottoni.forEach((b) => {
  b.addEventListener("click", () => {
    const quale = b.dataset.conv;
    for (let i = 0; i < N; i++) {
      $("conv" + i).value = quale === "oggi" ? DATI[i].conv : Number(quale);
      $("aConv" + i).value = quale === "oggi" ? DATI[i].aConv : Number(quale);
    }
    spegniTutti();
    b.setAttribute("aria-pressed", "true");
    conta();
  });
});

document.addEventListener("input", (e) => {
  const id = e.target.id || "";
  if (id.startsWith("conv") || id.startsWith("aConv")) spegniTutti();
  conta();
});

conta();
</script>
<script type="module">const h=self.claude?.hot,$=i=>document.getElementById(i),v=e=>/checkbox|radio/.test(e.type)?e.checked:e.value,was={},t={},L=new Promise(r=>addEventListener('DOMContentLoaded',r)).then(()=>document.querySelectorAll('input,textarea,select').forEach(e=>{if(/^[cr]|-o/.test(e.type)||!/[^a-z](file|select-m.*|pass(wd|words?|code|phrase|port)?|pwd|[a-z]*(secret|token)|(api|private)[\\W_]*keys?|cc(n.*)?|(credit|debit)?card(n.*)?|cv[vc]|security[\\W_]*(code|num.*)|ssn|iban|pin(code)?|t?otp|(account|routing)[\\W_]*n(um(ber)?|o)|one-time)[^a-z]/i.test(['',e.type,e.id,e.name,e.autocomplete,e.ariaLabel,e.placeholder,e.labels?.[0]?.textContent,''].join().replace(/[A-Z]+/g,c=>' '+c)))was[e.id]=v(e)}));let n=0;for(const x of['keydown','pointerdown'])addEventListener(x,e=>e.isTrusted&&(n=0),true);addEventListener('input',e=>{t[e.target.id]=1;h?.snapshot(()=>({_:Object.keys(t).filter(i=>i in was&&$(i)).map(i=>[i,was[i],v($(i))]),n:n+1}))},true);h?.ready(async d=>{await L;if((n=d.n|0)<9)d._?.forEach(([i,a,b])=>{const e=$(i),c=e&&v(e);if(e&&was[i]===a&&c!==b)if(b===!!b)e.click();else if(e.value=b,e.value!==b)e.value=c;else for(const x of['input','change'])e.dispatchEvent(new Event(x,{bubbles:true}))})})</script>
</body>
</html>`;

if (PER_SQUADRE) {
  const fuori = {
    misuratoIl: new Date().toLocaleDateString("it-IT", { timeZone: "Europe/Rome" }),
    finestra: m.finestra,
    squadre
  };
  const dove = `${CARTELLA_SQUADRE}/dati/tassi.json`;
  fs.mkdirSync(`${CARTELLA_SQUADRE}/dati`, { recursive: true });
  fs.writeFileSync(dove, JSON.stringify(fuori, null, 2));
  console.log(`scritto ${dove}  (${squadre.length} squadre, misurato oggi)`);
  process.exit(0);
}

const dove = PUBBLICA ? "public/simulatore.html" : "scripts/simulatore/index.html";
fs.writeFileSync(dove, html);
console.log(`scritto ${dove}  (${(html.length / 1024).toFixed(1)} KB, ${squadre.length} squadre)` +
  (PUBBLICA ? "  — senza i nomi delle persone" : ""));
for (const s of squadre) console.log(`   ${s.nome.padEnd(15)} setter ${s.bravi}+${s.meno}  advisor ${s.advisor} (oggi ${s.advOggi}/g)  show ${s.showUp}/${s.advShow}  conv ${s.conv}/${s.advConv}`);
