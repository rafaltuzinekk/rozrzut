/** Prosi, żeby przeglądarka nie usuwała rzutów sama. Odmowa niczego nie blokuje, bo jest kopia w pliku. */
export function askToKeepData(): void {
  navigator.storage?.persist?.().catch(() => {})
}
