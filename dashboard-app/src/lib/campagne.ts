// Regole di identita' delle campagne: quali nomi sono validi, come si
// raggruppano le varianti dello stesso nome e come si isolano i contatti
// assegnati subito.
//
// Stanno qui e non nelle singole query perche' database e interfaccia devono
// applicarle nello stesso modo: la spesa arriva dal foglio Ads e i lead da
// Postgres, e se le due parti dividessero le righe in modo diverso la tabella
// mostrerebbe spesa senza lead e lead senza spesa.

/**
 * Regola del dipartimento marketing: id_campagna_refresh deve essere tutto
 * minuscolo. Un nome con una maiuscola non e' un id di campagna valido.
 *
 * COSA COMPORTA, misurato il 5 settembre 2026:
 * - Foglio Ads: 19 nomi su 73 hanno maiuscole (7.514 EUR sul trimestre) e
 *   TUTTI hanno zero lead. Sono nomi scritti a mano che non corrispondono a
 *   nessuna campagna HubSpot.
 * - HubSpot: 3.299 campagne su 5.169 hanno maiuscole, ma sono quasi tutte
 *   vecchie (native advertising 2023-24, import da typeform). Sul trimestre
 *   valgono 117 lead su 31.293 (0,37%).
 *
 * DA OTTOBRE 2026 QUESTI NOMI NON SPARISCONO PIU'. Prima venivano scartati, e
 * con loro la spesa che portavano - 4.358 EUR nei primi cinque giorni di
 * ottobre. Adesso compaiono, raccolti nella categoria "Altro": restano fuori
 * dalle linee di prodotto, cosi' non sporcano i totali di REM o ICMD, ma si
 * vedono e si possono sommare.
 *
 * Il rischio di riaprire quella porta e' misurato: sono 3.299 campagne in
 * tutto, ma VIVE sono 14 negli ultimi 90 giorni e 5 negli ultimi 30. Il resto
 * e' archeologia - native advertising 2023-24, import da typeform - che
 * compare solo su periodi lunghi.
 *
 * NON FINISCONO TUTTI IN "Altro": chi porta un codice di prodotto va nella sua
 * linea, perche' "icmd13_Docufilm" e' ICMD esattamente come lo sarebbe scritto
 * in minuscolo. In "Altro" ci finisce solo chi non porta nessun codice, cioe'
 * gli inserimenti a mano come "Social" o "Contatto Personale".
 *
 * E si normalizzano come tutti gli altri, il che ripulisce anche un po' di
 * doppioni: "icmd_14_VincenzoVitillo" si unisce alla campagna minuscola che
 * esiste gia' con lo stesso nome, e le tre grafie di "Contatto personale"
 * diventano una riga sola.
 */
export function nomeConforme(nome: string): boolean {
  return nome === nome.toLowerCase();
}

/**
 * SUFFISSI DI VARIANTE. La stessa campagna compare con una coda che ne indica
 * la versione o il pubblico: "_test_instant", "_test_creative", "_2", "_new",
 * "_lal" (lookalike), "_interessi". Nella vista unificata confluiscono tutte
 * nella campagna base.
 *
 * DUE CONDIZIONI, ed entrambe servono.
 *
 * 1. La base deve ESISTERE come campagna. Senza, si romperebbero i nomi in cui
 *    la coda fa parte del prodotto: "ll_ew_test_del_denaro" diventerebbe
 *    "ll_ew", "lms_coworking_smoke_test" diventerebbe "lms_coworking_smoke".
 *    Misurato: dei 77 nomi che contengono "test", 52 hanno una base esistente e
 *    vanno uniti, 25 no, e la condizione li separa esattamente.
 *
 * 2. La base deve avere almeno DUE segmenti. Protegge le edizioni numerate, che
 *    sono programmi diversi e non varianti: senza, "icmd_6" e "icmd_8"
 *    finirebbero dentro "icmd".
 *
 * PERCHE' UN ELENCO E NON UNA REGOLA GENERICA. Tagliare qualsiasi coda finche'
 * non si trova una campagna esistente sembra piu' comodo ma fonde cose diverse:
 * misurato, unirebbe 366 campagne e 164.800 eventi, fra cui
 * "lms_mep_ew_ikigai_vivere_felici" dentro "lms_mep_ew_ikigai" (55.279 eventi,
 * due campagne distinte) e tutte le code di canale - "_tiktok", "_google",
 * "_yt" - che invece vanno tenute separate. Con l'elenco esplicito le fusioni
 * sono 78 per 17.065 eventi.
 */
/**
 * I SUFFISSI CHE UN WORKFLOW AGGIUNGE A UNA CAMPAGNA GIA' ESISTENTE.
 *
 * Una campagna che si chiama come un'altra piu' uno di questi non e' una
 * campagna nuova: e' la stessa persona riscritta quando le succede qualcosa -
 * le viene fissata una consulenza, si presenta a un evento, la prende in carico
 * un advisor. Contarla come conversione significa contare due volte la stessa
 * persona.
 *
 * L'ELENCO E' ESPLICITO PERCHE' LA REGOLA STRUTTURALE NON BASTA. "Nome di
 * un'altra campagna piu' un suffisso" descrive 534 campagne e 199.124 eventi,
 * il 28% del totale, e dentro ci finiscono campagne vere:
 * "lms_mep_ew_ikigai_vivere_felici" e' una campagna, non una variante di
 * "ikigai", e i test A/B "_a" e "_b" portano 56.514 persone che non stanno da
 * nessun'altra parte.
 *
 * A separare le due famiglie e' una misura, non un'impressione: quanta della
 * gente sulla variante e' GIA' sulla campagna base. Questi suffissi stanno fra
 * il 76% e il 100%; quelli lasciati fuori stanno sotto il 25%, cioe' portano
 * gente nuova e sono campagne a tutti gli effetti.
 *
 * NON C'E' "_rilancio", che sta a meta' strada: il 60% della sua gente e' gia'
 * sulla base, ma il restante 40% - circa 4.000 persone - non sta da nessun'altra
 * parte. Escluderlo si puo', ed e' una decisione da prendere sapendo che quelle
 * 4.000 spariscono dai lead.
 *
 * Quando ne compare uno nuovo si aggiunge qui: e' l'unico posto.
 */
export const SUFFISSI_TECNICI = [
  "test_instant",
  "presenti",
  "in_db",
  "consulenza",
  // La variante del workshop REM delle aste, 12 persone tutte del 30
  // settembre 2026. Si scrive per esteso invece di allargare "consulenza" a
  // "consulenza(_.+)?" perche' quella forma larga mangerebbe anche le sei
  // campagne "_ew_consulenza_gratuita" - 1.342 persone fra MBE Mktg, DIV
  // Coach, MEP, REM, MBE Mngt e ADE, che sono campagne vere e non varianti
  // di niente - e soprattutto unirebbe "lres2_consulenza_gratuita_domenica"
  // a "lres2", che invece esiste. Misurato il 12 ottobre 2026:
  // "consulenza_priorita_massima" non compare su nessun altro nome.
  "consulenza_priorita_massima",
  "colloquio",
  "survey",
  "candidature_postevento",
  "richiesta_informazioni",
  "richieste_info",
  "richiesta_info",
  // Altri marcatori di workflow, misurati il 6 ottobre 2026 con la percentuale
  // di gente gia' presente sulla campagna base.
  "candidatura",          // 92% - 12 persone su 3 campagne
  "nutrimento",           // 90% - 10 persone su 3 campagne
  "instant",              // 100% - "_instant" da solo, che "test(_.+)?" non copre

  // NOMI DI CHI PRENDE IN CARICO IL CONTATTO: marcatori di assegnazione,
  // esattamente come "_test_instant".
  //
  // I primi cinque c'erano gia'. Gli altri sono emersi il 6 ottobre 2026
  // rifacendo la misura ordinata per PERCENTUALE invece che per volume: la
  // prima volta avevo guardato i suffissi piu' grossi, e questi - cinque,
  // dodici, venti persone l'uno - erano rimasti sotto la soglia dello sguardo
  // pur essendo al 100%. Dieci corrispondono a persone del foglio "Hubspot
  // User List"; gli altri sono grafie diverse o gente che non lavora piu' qui.
  //
  // QUESTO ELENCO CRESCERA' ANCORA, ed e' il suo difetto: e' la terza lista di
  // nomi scritta a mano nel progetto, dopo ADVISOR_TELEFONICI e CHATTER. Ogni
  // persona nuova che si prende in carico un contatto apre una riga che nessuno
  // vedra' finche' qualcuno non rifa' la misura. La soluzione durevole e'
  // ricavarla dai dati - un suffisso con il 90% di sovrapposizione su almeno
  // cinque persone E' un marcatore, chiunque sia - ma e' un lavoro a se'.
  "santori",
  "asiacuccu",
  "dascanio",
  "patane",
  "hassan",
  "asma",                 // 98% - 255 persone
  "becherucci",           // 100%
  "cecire",               // 100%
  "cettolo",              // 75% - 371 persone, il piu' basso che accetto
  "clienti_cristian_testa",
  "clienti_domenico_primo",
  "cristian_testa",       // 100% - 232 persone
  "dom_primo",            // 100% - 232 persone
  "giacomo",              // 100% - 164 persone
  "giannamastrototaro",
  "mandarino",            // 100% - 216 persone
  "manuel",               // 100% - 212 persone
  "manuelcuccu",
  "marvin",               // 100% - 239 persone
  "mattia_primo",         // 100% - 269 persone
  "mongio",
  "piccoli",              // 98%
  "sepe"

  // RESTANO FUORI DI PROPOSITO, misurati e sotto soglia:
  //   "scicchitano" 64%, "escluso" 67%, "meta" 64% - quest'ultimo e' un canale
  //   pubblicitario, non una persona, e va tenuto separato come "_tiktok".
  //   "n" e' al 100% su 23 persone ma e' una lettera sola: troppo facile che un
  //   domani catturi qualcosa che non c'entra, e 23 persone non valgono il
  //   rischio.
];

/**
 * I suffissi che la piattaforma pubblicitaria aggiunge spezzando una campagna:
 * creativita' diverse, lotti di annunci, pubblici, versioni, rilanci.
 *
 * NON SONO CAMPAGNE, sono pezzi della stessa. I lead tornano indietro col nome
 * base - per questo le loro righe mostrano spesa e zero lead - mentre il budget
 * resta scritto sul nome spezzato: misurato sul foglio spesa da maggio a
 * settembre, 112.460 EUR stanno su una variante invece che sulla sua base, e
 * quei soldi mancanti fanno leggere alle campagne base un costo per lead meta'
 * di quello vero.
 *
 * "test(_.+)?" copre da solo tutta la famiglia delle creativita'
 * ("_test_creative", "_test_creative_20mag") e il marcatore "_test_instant".
 */
const SUFFISSI_SPEZZONI = [
  "test(_.+)?",
  "[0-9]+",
  "new",
  "lal",
  "int",
  "interessi",
  "batch(_.+)?",
  "best_creative(_.+)?",
  "scale",
  "warm",
  "retargeting",
  "ll",
  "v[0-9]+",
  "refresh(_.+)?",
  // RILANCIO: una campagna rimessa in pista, non una campagna nuova.
  //
  // Sta QUI e non fra i suffissi tecnici, ed e' la differenza che conta: dei
  // 10.063 contatti sulle righe "_rilancio" il 58% e' gia' sulla base, ma 4.200
  // ci stanno soltanto. Fra i tecnici il lead non si riconta - e quelle 4.200
  // persone sparirebbero dal conteggio - mentre fra gli spezzoni la spesa
  // confluisce sulla base e i lead continuano a contare. Nessuno sparisce.
  //
  // E' il caso che l'elenco teneva fuori da sempre perche' a meta' strada fra
  // le due famiglie: sotto il 75% che identifica un marcatore, sopra il 25% che
  // identifica una campagna vera. Messo fra gli spezzoni la soglia non serve:
  // li' si uniscono pezzi della stessa campagna, non persone duplicate.
  //
  // La coda facoltativa copre "_rilancio_fresh" e "_rilancio_test_instant", che
  // altrimenti si fermerebbero sulla riga "_rilancio" invece di arrivare alla
  // base: il suffisso si toglie una volta sola.
  "rilancio(_.+)?"
];

/**
 * TUTTO QUELLO CHE, IN UNIFICATE, SI SCRIVE COL NOME DELLA BASE.
 *
 * Due famiglie che arrivano da mondi diversi ma vanno trattate uguale: gli
 * spezzoni pubblicitari qui sopra, e le varianti tecniche di SUFFISSI_TECNICI -
 * quelle che un workflow scrive quando alla persona succede qualcosa.
 *
 * Delle seconde i lead non si contano nemmeno, perche' sono la stessa persona
 * gia' contata sulla base; ma telefonate, appuntamenti, consulenze, chiusure e
 * incassi sono fatti veri, avvenuti su quella campagna, e vanno sulla riga
 * base. Prima restavano su righe a se' con zero lead: la riga
 * "coaching_part_time_webinar_richiesta_informazioni" teneva 21 appuntamenti
 * che sono di "coaching_part_time_webinar".
 */
const PATTERN_VARIANTE = `(${[...SUFFISSI_SPEZZONI, ...SUFFISSI_TECNICI].join("|")})`;

export const RE_SUFFISSO_VARIANTE = new RegExp(`_${PATTERN_VARIANTE}$`);

/** La base e' accettabile solo se le resta almeno un secondo segmento. */
export function baseAccettabile(base: string): boolean {
  return base.includes("_");
}

/**
 * MARCATORE DI ASSEGNAZIONE IMMEDIATA, non una campagna a se'.
 *
 * Un workflow HubSpot riscrive id_campagna_refresh aggiungendo "_test_instant"
 * al nome della campagna quando il contatto viene assegnato subito, invece che
 * dopo alcune ore. La riscrittura lascia una voce nella cronologia della
 * proprieta', ed e' quella che il bootstrap aveva letto come una conversione.
 *
 * NON LO E': e' lo stesso contatto, sulla stessa campagna, che cambia stato di
 * assegnazione. Misurato: degli 8.382 marcatori del trimestre nessuno e' privo
 * di una conversione vera che lo precede, e la distanza fra i due ha mediana 12
 * secondi.
 *
 * E' un caso particolare di RE_SUFFISSO_VARIANTE, ma va tenuto distinto: solo
 * questo suffisso identifica un gruppo di contatti, gli altri sono solo nomi.
 */
export const SUFFISSO_INSTANT = "_test_instant";

/**
 * FORMATO DI EROGAZIONE: evento dal vivo oppure funnel sempre attivo.
 *
 * Serve a non mescolare le due cose quando si legge il ROAS: la spesa di un
 * LIVE entra subito mentre i suoi risultati arrivano dopo, e messa insieme a
 * quella dell'evergreen fa sembrare disastrosa una categoria che non lo e'.
 *
 * COME SI RICONOSCE. Il segno affidabile e' "ew" (Evergreen Webinar), applicato
 * per procedura; i live si riconoscono da "live", "webinar" o "workshop" nel
 * nome. Il confronto e' per SEGMENTO e non per sottostringa, altrimenti "ew"
 * comparirebbe dentro parole qualsiasi.
 *
 * QUANDO CI SONO ENTRAMBI vince evergreen: sono tre campagne in tutto, del tipo
 * "lms_mep_ew_indipendenza_femminile_webinar", dove "webinar" descrive il
 * contenuto e "ew" dice come viene erogato.
 *
 * LA TERZA OPZIONE NON E' UN RIPIEGO. Misurato sulle 1.872 campagne conformi:
 * evergreen 448 campagne e il 60,0% degli eventi, live 63 e il 4,3%, ma 1.361
 * campagne e il 35,7% degli eventi non portano nessun segno.
 *
 * E in buona parte non e' un difetto di etichettatura: fra le piu' grosse senza
 * segno ci sono "chatter_mep", "sette_email_aperte",
 * "quiz_scopri_che_donna_sei", "carrello_abbandonato". Non sono eventi ne'
 * funnel evergreen, sono altre sorgenti di acquisizione, e una terza voce e'
 * l'unico posto onesto dove metterle.
 */
export type Formato = "evergreen" | "live" | "non_marcate";

/**
 * "IN PRESENZA" NON E' UN FORMATO: E' UN'ALTRA TABELLA.
 *
 * Sta in questo menu perche' e' li' che si sceglie come la gente e' arrivata,
 * ma non filtra le righe delle campagne: le sostituisce con una riga per ogni
 * evento dal vivo - "ICMD 14", "Donna Leader 1" - costruita su chi a
 * quell'evento c'era davvero. Vedi CampaignsDashboard e
 * /api/campagne-presenze.
 *
 * Non entra in `Formato` perche' nessuna campagna ha questo formato: non si
 * deduce da un nome, si legge da una casella sul contatto.
 */
export const FORMATO_PRESENZE = "in_presenza";

// "Altre" sta in fondo perche' e' il cassetto di quello che non rientra nelle
// altre voci: le voci che dicono qualcosa vengono prima.
export const FORMATI: Array<{ label: string; value: Formato | typeof FORMATO_PRESENZE }> = [
  { label: "Evergreen", value: "evergreen" },
  { label: "Live", value: "live" },
  // "In Person" come la categoria omonima e come la chiamano in azienda; il
  // valore resta "in_presenza" perche' e' quello che gira nell'URL e nelle
  // viste salvate (Angelo, 14 dicembre 2026).
  { label: "In Person", value: FORMATO_PRESENZE },
  { label: "Altre", value: "non_marcate" }
];

/** Le parole che identificano un evento dal vivo. */
const MARCATORI_LIVE = ["live", "webinar", "workshop"];

export function formatoCampagna(nome: string): Formato {
  // L'ALIAS VALE ANCHE QUI, per lo stesso motivo per cui vale sulla categoria:
  // nella vista Separate il nome resta grezzo, e "VL | p05 | ... | ABO" non
  // contiene nessun marcatore - risultava "Altre" e il filtro Live lo buttava
  // fuori, lasciando la campagna del workshop con 513 lead e zero spesa.
  const vero = risolviAlias(nome);
  const segmenti = vero.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  // "ew" vince su "webinar" quando ci sono entrambi: sono tre campagne del tipo
  // "lms_mep_ew_indipendenza_femminile_webinar", dove "webinar" descrive il
  // contenuto e "ew", che sta nella posizione strutturale del nome, dice come
  // viene erogato.
  if (segmenti.includes("ew")) return "evergreen";
  if (segmenti.some((t) => MARCATORI_LIVE.includes(t))) return "live";
  return "non_marcate";
}

/**
 * Come trattare le varianti nella tabella.
 *
 * - "unificate" (preimpostata): ogni variante confluisce nella campagna base e
 *   i marcatori non contano come conversioni, quindi ogni persona vale uno. E'
 *   la vista giusta per leggere le prestazioni di una campagna.
 * - "tutte": tutto quello che c'e', senza alcun filtro. Nomi non conformi
 *   compresi e ogni voce del foglio della spesa. Vista diagnostica, dove la
 *   somma dei Lead Generati e' per costruzione piu' alta, perche' la stessa
 *   persona compare sulla campagna e sulle sue varianti.
 * - "instant": i contatti assegnati subito.
 * - "non_instant": gli altri, cioe' "unificate" meno "instant".
 */
export type Variante = "tutte" | "unificate" | "instant" | "non_instant";

export const VARIANTE_DEFAULT: Variante = "unificate";

export const VARIANTI: Array<{ label: string; value: Variante }> = [
  // "Separate" e non "Tutte": la voce non aggiunge campagne, le divide. Mostra
  // ogni variante per conto suo invece di sommarla alla base, ed e' l'unica
  // vista dove il nome porta ancora il suffisso che la distingue. Il valore
  // resta "tutte", che e' quello che viaggia nelle query.
  { label: "Separate", value: "tutte" },
  { label: "Unificate", value: "unificate" },
  { label: "Instant", value: "instant" },
  { label: "Non Instant", value: "non_instant" }
];

export function leggiVariante(valore: string | null | undefined): Variante {
  return valore === "tutte" || valore === "instant" || valore === "non_instant" || valore === "unificate"
    ? valore
    : VARIANTE_DEFAULT;
}

/** Le viste che guardano un sottoinsieme dei contatti di una campagna. */
export function varianteEsegmento(variante: Variante): boolean {
  return variante === "instant" || variante === "non_instant";
}

/**
 * Il nome senza il marcatore finale, se ce l'ha.
 *
 * Serve a scriverlo in tabella nella vista Instant, dove il suffisso ce
 * l'hanno TUTTE le righe: ripeterlo quaranta volte occupa spazio per dire una
 * cosa che sta gia' scritta nel filtro in alto. Il nome intero resta
 * nell'etichetta che compare col mouse sopra.
 *
 * Non va fatto nella vista Separate, dove il suffisso e' l'unica cosa che
 * distingue la variante dalla sua campagna base: li' due righe diverse
 * diventerebbero due righe con lo stesso nome.
 */
export function nomeSenzaMarcatore(nome: string): string {
  const pulito = nome.trim();
  return haMarcatoreInstant(pulito) ? pulito.slice(0, -SUFFISSO_INSTANT.length) : pulito;
}

export function haMarcatoreInstant(nome: string): boolean {
  const k = nome.trim().toLowerCase();
  return k.endsWith(SUFFISSO_INSTANT) && k.length > SUFFISSO_INSTANT.length;
}

function normalizza(nome: string): string {
  return nome.trim().toLowerCase().replace(/\s+/g, " ");
}

/**
 * Mappa "nome con suffisso" -> "nome base", per i soli nomi la cui base esiste
 * davvero. La costruisce il server, che ha l'elenco delle campagne, e la
 * consuma il client: vedi /api/campaign-ads.
 */
export type MappaVarianti = Record<string, string>;

/**
 * NOMI SCRITTI FUORI CONVENZIONE NEL FOGLIO DELLA SPESA, e la campagna a cui
 * appartengono davvero.
 *
 * Il marketing ha nominato le inserzioni della serie "VL" con la grafica delle
 * creativita' - maiuscole, barre verticali, spazi - invece che con l'id della
 * campagna. Nomi cosi' non superano la regola del minuscolo e la loro spesa
 * sparisce dalla vista unificata: misurato su ottobre 2026, erano 4.000 EUR in
 * cinque giorni, cioe' 800 EUR al giorno attribuiti a nessuno.
 *
 * E' UNA PEZZA, e va detto: la correzione vera e' rinominare le inserzioni alla
 * fonte, perche' il foglio lo rigenera ogni mese l'esportazione della
 * piattaforma e i nomi sbagliati tornano da soli.
 *
 * ELENCO ESPLICITO E NON UNA REGOLA SUL PREFISSO "vl". Una regola prenderebbe
 * anche le serie VL dei mesi prossimi, che apparterranno ad altri workshop, e
 * attribuirebbe soldi alla campagna sbagliata senza che nessuno se ne accorga.
 * Cosi' invece un nome nuovo resta fuori - e la spesa che manca si vede, mentre
 * la spesa attribuita male no.
 */
export const ALIAS_SPESA: Record<string, string> = {
  "vl | p01 | ti vogliono scemo e povero | abo": "icmd_14_workshop_ottobre",
  "vl | p02 | pieno potenziale nascosto | abo": "icmd_14_workshop_ottobre",
  "vl | p03 | regole installate da bambino | abo": "icmd_14_workshop_ottobre",
  "vl | p04 | blocchi inconsci | abo": "icmd_14_workshop_ottobre",
  "vl | p05 | ti sfido 5 giorni | abo": "icmd_14_workshop_ottobre",
  "vl | p06 | limiti di chi ti ha cresciuto | abo": "icmd_14_workshop_ottobre",
  "vl | p07 | sistema di credenze | abo": "icmd_14_workshop_ottobre",
  "vl | p08 | potenziale da non usare | abo": "icmd_14_workshop_ottobre",
  "vl | p09 | la voce in testa | abo": "icmd_14_workshop_ottobre",
  "vl | p10 | a suon di bugie | abo": "icmd_14_workshop_ottobre",

  // ICMD 14, nomi di inserzione invece che di campagna. Qui le maiuscole non
  // c'entrano - sono minuscoli e ben formati - ma la base che resta togliendo
  // il suffisso non esiste: il foglio scrive "richieste_info" mentre su HubSpot
  // la campagna si chiama "richiesta_informazioni". Due parole diverse, 6.786
  // EUR di ottobre su righe con zero lead, mentre quella campagna mostrava 348
  // lead e nessuna spesa.
  "icmd_14_richieste_info_refresh_28ago": "icmd_14_richiesta_informazioni",
  "icmd_14_richieste_info_abo_gemme_15set": "icmd_14_richiesta_informazioni",
  "icmd_14_video_caldo_09set": "icmd_14_richiesta_informazioni"
};

/**
 * DUE NOMI DIVERSI PER LA STESSA CAMPAGNA, e quale dei due vince.
 *
 * Diverso da ALIAS_SPESA, che traduce nomi visti solo nel foglio della spesa:
 * qui le due parti esistono entrambe su HubSpot, hanno lead loro e vanno
 * sommate. Diverso anche da SUFFISSI_TECNICI, che si applica quando un nome e'
 * l'altro piu' un pezzo in coda: qui non lo e', "3ago" e "3_agosto" sono due
 * modi di scrivere la stessa data e nessuno dei due contiene l'altro.
 *
 * COSA COMPORTA. La chiave sta a sinistra, la campagna vera a destra: la riga
 * di sinistra sparisce e i suoi lead, telefonate, consulenze e incassi si
 * sommano a quella di destra. Da applicare quando sono davvero la stessa
 * iniziativa, perche' dopo non si distinguono piu'.
 *
 * E' UNA PEZZA, come ALIAS_SPESA: la correzione vera e' una sola convenzione
 * sui nomi al momento di crearli. Finche' due persone scrivono la stessa data
 * in due modi, questo elenco va allungato a mano ogni volta.
 */
export const ALIAS_CAMPAGNA: Record<string, string> = {
  // Il webinar del 3 agosto 2026, nominato in due modi. Misurato il 6 ottobre:
  // 1.484 persone sulla grafia lunga, 88 su quella corta, 19 su entrambe. La
  // sovrapposizione bassa non dice che siano campagne diverse - a differenza
  // dei marcatori di presa in carico, dove serviva a dimostrare che erano le
  // stesse persone - perche' qui sono due inserzioni distinte per lo stesso
  // evento, e ciascuna porta gente sua.
  "lms_imprenditoria_webinar_dipendenti_3ago":
    "lms_imprenditoria_webinar_dipendenti_artificiali_3_agosto"
};

/**
 * Il nome vero di una campagna: alias risolti, spazi e maiuscole normalizzati.
 * Unico punto in cui si consultano le due mappe, cosi' non possono divergere.
 */
export function risolviAlias(nome: string): string {
  const k = normalizza(nome);
  return ALIAS_SPESA[k] ?? ALIAS_CAMPAGNA[k] ?? k;
}

/**
 * Chiave di raggruppamento di un nome campagna, o null se la riga non va
 * mostrata in questa vista. Serve ai dati che arrivano al client gia' pronti:
 * foglio Ads e id_campagna_track di trattative e incassi.
 *
 * Il gemello lato SQL e' sqlNomeCampagna(): le due devono restare d'accordo.
 */
export function chiaveCampagna(nome: string, variante: Variante, basi: MappaVarianti = {}): string | null {
  const pulito = nome.trim();
  if (!pulito) return null;

  // "tutte" non tocca niente, nemmeno le maiuscole: due grafie diverse restano
  // due righe diverse, che e' il senso di una vista grezza.
  if (variante === "tutte") return pulito;

  // L'alias viene PRIMA della regola del minuscolo, ed e' il suo scopo: quei
  // nomi la regola non la passano, ed e' per questo che la loro spesa spariva.
  // Dopo di qui si comportano come qualunque altra campagna, vista Instant
  // compresa.
  const chiave = risolviAlias(pulito);
  const instant = haMarcatoreInstant(chiave);

  if (variante === "instant") return instant ? chiave : null;
  if (variante === "non_instant" && instant) return null;
  // Secondo passaggio dell'alias, gemello di quello in sqlNomeBase(): "basi"
  // toglie il suffisso, e il nome che resta puo' essere a sua volta un alias.
  const base = basi[chiave] ?? chiave;
  return ALIAS_CAMPAGNA[base] ?? base;
}

// --- Lato SQL. L'alias della tabella campagna e' sempre "c", quello della sua
// --- copia usata per risolvere la base e' "b" (vedi SQL_JOIN_BASE).

// In LIKE l'underscore e' un carattere jolly: va protetto, altrimenti
// "_test_instant" accetterebbe anche "xtestyinstant".
export function sqlEMarcatoreInstant(alias = "c"): string {
  return `lower(trim(${alias}.nome)) LIKE '%\\_test\\_instant'`;
}

export const SQL_E_MARCATORE_INSTANT = sqlEMarcatoreInstant();


/** I soli suffissi che, per le campagne ICMD, sono conversioni vere. */
const SUFFISSI_ICMD_VERI = ["richiesta_informazioni", "richieste_info", "richiesta_info"];

const sqlSenzaSuffissoTecnico = (alias: string) =>
  `regexp_replace(lower(trim(${alias}.nome)), '_(${SUFFISSI_TECNICI.join("|")})$', '')`;

/**
 * Vero quando la campagna e' una variante tecnica, cioe' non una conversione.
 *
 * Tre condizioni, e servono tutte e tre:
 *
 * 1. il nome finisce con uno dei suffissi tecnici;
 * 2. LA CAMPAGNA BASE ESISTE DAVVERO. E' questa che tiene fuori le campagne che
 *    il suffisso ce l'hanno nel nome ma non sono varianti di niente: delle 29
 *    campagne che finiscono in "richiesta_informazioni", 16 non hanno una base -
 *    "icmd13_richiesta_informazioni" esiste, "icmd13" no - e restano conversioni
 *    a pieno titolo;
 * 3. non e' una ICMD con la richiesta informazioni, che per quella categoria e'
 *    una conversione vera. Oggi non esiste nessuna ICMD in questo caso, perche'
 *    la condizione 2 le esclude gia' tutte; l'eccezione e' scritta per il giorno
 *    in cui ne nascera' una con la base.
 */
export function sqlEVarianteTecnica(alias = "c"): string {
  const senza = sqlSenzaSuffissoTecnico(alias);
  return `(
    ${senza} <> lower(trim(${alias}.nome))
    AND NOT (
      lower(trim(${alias}.nome)) LIKE '%icmd%'
      AND lower(trim(${alias}.nome)) ~ '_(${SUFFISSI_ICMD_VERI.join("|")})$'
    )
    AND EXISTS (
      SELECT 1 FROM campagna vb
      WHERE vb.nome = ${senza} AND position('_' in vb.nome) > 0
    )
  )`;
}

export const SQL_E_VARIANTE_TECNICA = sqlEVarianteTecnica();

/**
 * Il nome base di una campagna, suffisso di variante rimosso.
 *
 * Usa lo stesso elenco della versione JavaScript: se i due divergessero, la
 * spesa - che si unisce lato client - finirebbe su una riga e i lead, che si
 * uniscono nella query, su un'altra.
 */
export function sqlNomeBase(alias = "c"): string {
  const grezzo = `lower(trim(${alias}.nome))`;
  const spezzato = `regexp_replace(${grezzo}, '_${PATTERN_VARIANTE}$', '')`;
  // DUE PASSAGGI, e servono tutti e due. Il primo prende i nomi che stanno
  // nell'elenco cosi' come sono. Il secondo prende quelli che ci arrivano dopo
  // aver perso il suffisso: la spesa del retargeting del webinar del 3 agosto
  // e' scritta "..._3ago_RETARGETING", diventa "..._3ago" togliendo il
  // suffisso, e senza il secondo passaggio restava li' - 906 EUR su una riga
  // con zero lead, l'identico difetto che avevamo appena chiuso sulle
  // maiuscole.
  //
  // L'alias VINCE sul taglio del suffisso, ed e' voluto: "..._3ago" sarebbe
  // anche una variante di "lms_imprenditoria_webinar_dipendenti", che pure
  // esiste, ma la campagna giusta e' quella che dice l'elenco.
  return sqlAlias(grezzo, sqlAlias(spezzato, spezzato));
}

/**
 * Un CASE che traduce `espressione` secondo ALIAS_CAMPAGNA, e lascia
 * `altrimenti` quando non c'e' corrispondenza.
 *
 * ALIAS_SPESA resta fuori di proposito: traduce nomi che esistono solo nel
 * foglio della spesa, che il database non ha mai visto.
 *
 * E' un CASE scritto nella query e non una tabella di appoggio: sono poche
 * voci, e una tabella andrebbe tenuta allineata al codice da qualcuno. Se un
 * giorno diventano cinquanta, allora vale la tabella.
 */
function sqlAlias(espressione: string, altrimenti: string): string {
  const voci = Object.entries(ALIAS_CAMPAGNA);
  if (!voci.length) return altrimenti;
  // I nomi sono scritti a mano qui sopra, non arrivano da fuori: l'apice non
  // puo' esserci. Il controllo c'e' lo stesso, perche' un domani una voce
  // incollata da un foglio lo porterebbe dentro senza che nessuno se ne accorga.
  for (const n of voci.flat()) {
    if (!/^[a-z0-9_\-]+$/.test(n)) throw new Error(`ALIAS_CAMPAGNA: nome non ammesso "${n}"`);
  }
  const casi = voci.map(([da, verso]) => `WHEN '${da}' THEN '${verso}'`).join(" ");
  return `(CASE ${espressione} ${casi} ELSE ${altrimenti} END)`;
}


/**
 * Il nome della riga nella vista Instant: la campagna col marcatore. Normalizza
 * i due casi che si incontrano - il nome ce l'ha gia' oppure no - cosi' lead,
 * telefonate e trattative finiscono tutti sulla stessa riga.
 */
export function sqlNomeInstant(alias = "c"): string {
  return `regexp_replace(lower(trim(${alias}.nome)), '${SUFFISSO_INSTANT}$', '') || '${SUFFISSO_INSTANT}'`;
}

/**
 * Le coppie (persona, campagna) che portano il marcatore di assegnazione
 * immediata. E' la definizione di "gruppo instant", e va letta dalla cronologia
 * del CONTATTO: trattative e incassi conservano il nome campagna com'era quando
 * sono nati, che di solito e' quello senza marcatore.
 */
export const SQL_CTE_MARCATI = `marcati AS (
    SELECT DISTINCT COALESCE(a.nuovo_id, e.contact_id) AS persona,
           ${sqlNomeBase("cm")} AS campagna
    FROM eventi_conversione e
    LEFT JOIN alias_contatto a ON a.vecchio_id = e.contact_id
    JOIN campagna cm ON cm.id = e.campagna_id
    WHERE ${sqlEMarcatoreInstant("cm")}
  )`;

/**
 * Aggancia la campagna base, quando esiste. E' una LEFT JOIN sulla tabella vera
 * e non una CTE: la chiave unica su "nome" la rende una ricerca per indice,
 * mentre una CTE - di cui il pianificatore non sa stimare le righe - lo portava
 * a rileggerla per intero a ogni riga.
 */
export const SQL_JOIN_BASE = `LEFT JOIN campagna b
    ON b.nome = ${sqlNomeBase()}
   AND b.nome <> lower(trim(c.nome))
   AND position('_' in b.nome) > 0`;

/** Se la vista ha bisogno di SQL_JOIN_BASE. */
export function varianteUnificaNomi(variante: Variante): boolean {
  return variante === "unificate" || variante === "non_instant";
}

/** Il nome della riga. */
export function sqlNomeCampagna(variante: Variante): string {
  if (variante === "tutte") return "trim(c.nome)";
  // Anche i nomi con le maiuscole passano di qui e si normalizzano, quindi
  // "icmd_14_VincenzoVitillo" si unisce alla campagna minuscola che esiste gia'
  // con lo stesso nome, e le tre grafie di "Contatto personale" diventano una
  // riga sola. E' l'altra meta' del lavoro che fa chiaveCampagna() sul foglio.
  if (varianteUnificaNomi(variante)) return "COALESCE(b.nome, lower(trim(c.nome)))";
  return "lower(trim(c.nome))";
}

/** Quali campagne tenere. Da concatenare con AND al resto del filtro. */
export function sqlFiltroCampagna(variante: Variante): string {
  // Niente piu' filtro sul minuscolo: i nomi fuori convenzione entrano e
  // finiscono in "Altro". Vedi nomeConforme() per la misura che lo rende
  // sicuro - 14 campagne vive in 90 giorni, non 3.299.
  if (variante === "tutte") return "TRUE";
  if (variante === "instant") return SQL_E_MARCATORE_INSTANT;
  if (variante === "non_instant") return `NOT (${SQL_E_MARCATORE_INSTANT})`;
  return "TRUE";
}
