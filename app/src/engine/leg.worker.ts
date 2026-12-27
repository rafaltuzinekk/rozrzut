// Szansa na lega, droga i plan B poza głównym wątkiem, żeby strona w tym czasie reagowała na dotyk.

import { createLegEngine, type LegRequest } from './legEngine'

const handle = createLegEngine((message) => postMessage(message))
addEventListener('message', ({ data }: MessageEvent<LegRequest>) => handle(data))
