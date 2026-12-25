// Profil, strategia i mapa poza głównym wątkiem, żeby strona w tym czasie reagowała na dotyk.

import { type AimingRequest, createEngine } from './aimingEngine'

const handle = createEngine((message) => postMessage(message))
addEventListener('message', ({ data }: MessageEvent<AimingRequest>) => handle(data))
