// Zapisane trafienia lotek z ziarna. Te same mają wyjść w Vitest, w Chromium i w WebKicie.

import type { Point } from '../engine/board'
import { PLAYERS } from '../legCases'
import type { Mark } from '../series/marks'
import type { DartPlace } from './random'
import { levelProfile, simulateDart } from './simulate'

const PROFILES = { author: PLAYERS.author, drift: PLAYERS['9x7_drift'], level: levelProfile(60) }

interface DartCase {
  profile: keyof typeof PROFILES
  aim: Point
  place: DartPlace
  hit: Mark
}

export const DART_CASES: DartCase[] = [
  { profile: 'author', aim: [0, 103], place: { seed: 1, side: 'player', visit: 1, dart: 1 }, hit: { x: 29.7, y: 63.4, segment: 'S1' } },
  { profile: 'author', aim: [0, 103], place: { seed: 1, side: 'rival', visit: 1, dart: 1 }, hit: { x: -26.4, y: 104, segment: 'S5' } },
  { profile: 'author', aim: [0, 103], place: { seed: 1, side: 'rival', visit: 1, dart: 2 }, hit: { x: 32.7, y: 89.9, segment: 'S1' } },
  { profile: 'author', aim: [0, 103], place: { seed: 2, side: 'rival', visit: 1, dart: 1 }, hit: { x: -9.7, y: 119.6, segment: 'S20' } },
  { profile: 'author', aim: [0, 103], place: { seed: 2147483648, side: 'rival', visit: 7, dart: 3 }, hit: { x: -60.8, y: 100.6, segment: 'S12' } },
  { profile: 'author', aim: [0, 103], place: { seed: 4294967295, side: 'player', visit: 40, dart: 2 }, hit: { x: -32.7, y: 106.4, segment: 'S5' } },
  { profile: 'drift', aim: [-137, -99], place: { seed: 1, side: 'player', visit: 1, dart: 1 }, hit: { x: -129.4, y: -99.7, segment: 'D16' } },
  { profile: 'drift', aim: [-137, -99], place: { seed: 1, side: 'rival', visit: 1, dart: 1 }, hit: { x: -148.9, y: -96.8, segment: '0' } },
  { profile: 'drift', aim: [-137, -99], place: { seed: 1, side: 'rival', visit: 1, dart: 2 }, hit: { x: -128.3, y: -94.2, segment: 'S16' } },
  { profile: 'drift', aim: [-137, -99], place: { seed: 2, side: 'rival', visit: 1, dart: 1 }, hit: { x: -143, y: -92.2, segment: '0' } },
  { profile: 'drift', aim: [-137, -99], place: { seed: 2147483648, side: 'rival', visit: 7, dart: 3 }, hit: { x: -160.8, y: -100.7, segment: '0' } },
  { profile: 'drift', aim: [-137, -99], place: { seed: 4294967295, side: 'player', visit: 40, dart: 2 }, hit: { x: -151, y: -96.9, segment: '0' } },
  { profile: 'level', aim: [-160, 40], place: { seed: 1, side: 'player', visit: 1, dart: 1 }, hit: { x: -69, y: -30.8, segment: 'S8' } },
  { profile: 'level', aim: [-160, 40], place: { seed: 1, side: 'rival', visit: 1, dart: 1 }, hit: { x: -199, y: 35.7, segment: '0' } },
  { profile: 'level', aim: [-160, 40], place: { seed: 1, side: 'rival', visit: 1, dart: 2 }, hit: { x: -62.2, y: 16.4, segment: 'S14' } },
  { profile: 'level', aim: [-160, 40], place: { seed: 2, side: 'rival', visit: 1, dart: 1 }, hit: { x: -160.2, y: 65, segment: '0' } },
  { profile: 'level', aim: [-160, 40], place: { seed: 2147483648, side: 'rival', visit: 7, dart: 3 }, hit: { x: null, y: null, segment: '0' } },
  { profile: 'level', aim: [-160, 40], place: { seed: 4294967295, side: 'player', visit: 40, dart: 2 }, hit: { x: -213.4, y: 39.4, segment: '0' } },
]

export const hitsOf = (): Mark[] => DART_CASES.map(({ profile, aim, place }) => simulateDart(PROFILES[profile], aim, place))
