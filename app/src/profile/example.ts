// Przykład: rzuty autora z danych publicznych, wbudowane w aplikację.

import csv from '../../../data/public/rzuty.csv?raw'
import { parseThrows, type Series } from '../engine/throws'

let series: readonly Series[] | null = null

/** Rzuty autora. Czyta je dopiero pierwsze otwarcie przykładu. */
export const exampleSeries = () => (series ??= parseThrows(csv))

/**
 * Punkty z trzech lotek w serii 99 lotek w T20 z 23 grudnia 2026. Tych rzutów nie ma jeszcze w danych
 * publicznych. W etapie 5 zastąpi tę stałą wartość policzona z danych.
 */
export const NEW_T20_SERIES = 50.2
