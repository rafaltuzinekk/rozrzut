// Liczby po polsku.

const ONE_PLACE = new Intl.NumberFormat('pl-PL', { minimumFractionDigits: 1, maximumFractionDigits: 1 })

export const points = (value: number) => ONE_PLACE.format(value)

export const millimetres = (value: number) => `${Math.round(value)} mm`
