import { memo } from 'react'
import { R_BOARD_EDGE, R_DOUBLE_BULL, R_DOUBLE_OUTER, R_SINGLE_BULL } from '../engine/board'
import { CREAM_BEDS, GREEN_BEDS, MAP_NUMBERS, NUMBERS, RED_BEDS, RING_WIRES, SECTOR_WIRES } from './shapes'

// Promień ciemnego obrzeża na ekranie startowym. Tarcza kończy się dalej, na R_BOARD_EDGE.
const R_NUMBERS = 209

/** Obrzeże: tylko pierścień z numerami albo tarcza do samej krawędzi. */
export type Rim = 'numbers' | 'edge'

/** Nieruchomy rysunek tarczy w milimetrach. Nie odświeża się, gdy zmieniają się znaczniki albo lupa. */
export const Face = memo(function Face({ rim, numbers = true }: { rim: Rim; numbers?: boolean }) {
  return (
    <g className="face">
      {rim === 'edge' ? (
        <circle r={R_BOARD_EDGE} className="dark" />
      ) : (
        <>
          <circle r={R_NUMBERS} className="pit" />
          <circle r={R_DOUBLE_OUTER} className="dark" />
        </>
      )}
      <path d={CREAM_BEDS} className="cream" />
      <path d={RED_BEDS} className="red" />
      <path d={GREEN_BEDS} className="green" />
      <circle r={R_SINGLE_BULL} className="green" />
      <circle r={R_DOUBLE_BULL} className="red" />
      <Wires />
      {numbers && <Numbers at={NUMBERS} />}
    </g>
  )
})

/** Tarcza mapy celowania: same druty i numery, bo kolory są pod spodem. */
export const MapFace = memo(function MapFace() {
  return (
    <g className="face face-map">
      <circle r={R_DOUBLE_BULL} className="wires" />
      <Wires />
      <Numbers at={MAP_NUMBERS} />
    </g>
  )
})

const Wires = () => (
  <g className="wires">
    <path d={SECTOR_WIRES} />
    {RING_WIRES.map((r) => (
      <circle key={r} r={r} />
    ))}
  </g>
)

const Numbers = ({ at }: { at: typeof NUMBERS }) => (
  <g className="numbers">
    {at.map(({ number, x, y }) => (
      <text key={number} x={x} y={y}>
        {number}
      </text>
    ))}
  </g>
)
