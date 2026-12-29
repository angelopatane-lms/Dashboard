import { createHmac } from "crypto";

/**
 * Il gettone che apre una singola trascrizione sul nostro endpoint.
 *
 * E' PER TRASCRIZIONE, NON UNA CHIAVE UNICA. L'indirizzo finisce su una
 * proprieta' del contatto in HubSpot, quindi lo vede chiunque apra quella
 * scheda: una chiave valida per tutto sarebbe di fatto pubblica in azienda. Un
 * gettone calcolato sull'identificativo vale solo per quella call, non rivela
 * il segreto con cui e' stato calcolato, e non apre nient'altro.
 *
 * Trentadue caratteri e non sessantaquattro: e' un indirizzo che una persona
 * puo' ritrovarsi a leggere in un campo del CRM, e meta' firma e' abbondante
 * per quello che protegge.
 */
export function gettoneTrascrizione(id: string, segreto: string): string {
  return createHmac("sha256", segreto).update(`trascrizione:${id}`, "utf8").digest("hex").slice(0, 32);
}

/**
 * Il gettone che apre l'audio di una consulenza, fino a una data.
 *
 * PERCHE' CON LA SCADENZA DENTRO. Il collegamento all'audio che finiva sul
 * contatto era quello firmato dal CDN di Fireflies, e durava pochi giorni:
 * misurato il 29 dicembre 2026, i tre piu' recenti erano scaduti l'8 e il 13
 * novembre e il 18 dicembre, e quello che Fireflies dava in quel momento
 * scadeva tre giorni dopo. Chi apriva la scheda vedeva un collegamento che
 * sembrava buono e non apriva piu' niente.
 *
 * Adesso l'indirizzo e' nostro e l'audio lo chiediamo a Fireflies al momento
 * del clic, quindi sarebbe eterno. Eterno pero' non lo vogliamo: la scadenza
 * viaggia dentro l'indirizzo ed e' firmata insieme all'identificativo, cosi'
 * nessuno puo' spostarla in avanti modificando la stringa, e il giorno in cui
 * scade rispondiamo "non piu' disponibile" invece di passare la registrazione.
 *
 * NOVANTA GIORNI, e si contano dalla consulenza. E' la stessa durata che il
 * software di Net2scale usa per l'ascolto delle chiamate - impostazione
 * ascolto_giorni, fra 7 e 730, predefinita 90 - e tenerle uguali evita che la
 * stessa registrazione sia ancora ascoltabile di qua e gia' chiusa di la'.
 */
export function gettoneAudio(id: string, scadenza: string, segreto: string): string {
  return createHmac("sha256", segreto).update(`audio:${id}:${scadenza}`, "utf8").digest("hex").slice(0, 32);
}

/** Quanti giorni resta ascoltabile una registrazione. Vedi sopra. */
export const GIORNI_AUDIO = Number(process.env.AUDIO_GIORNI) || 90;

/** Il giorno in cui scade l'audio di una consulenza, come AAAA-MM-GG. */
export function scadenzaAudio(inizio: number, giorni = GIORNI_AUDIO): string {
  return new Date(inizio + giorni * 86400000).toISOString().slice(0, 10);
}
