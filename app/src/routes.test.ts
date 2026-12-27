import { expect, it } from 'vitest'
import { draftLink, legLink, parseRoute, seriesLink } from './routes'

it('link do serii prowadzi do niej przy każdej nazwie z pliku', () => {
  for (const id of ['smxxf6dfxsq66', 'a/b', 'nowa', 'ą #?%', '"b,\n2"']) {
    expect(parseRoute(seriesLink(id))).toEqual({ screen: 'series', id })
    expect(parseRoute(draftLink(id, 'D16'))).toEqual({ screen: 'series', id, draft: 'D16' })
  }
})

it('wybór rywala i każdy leg mają swój adres', () => {
  expect(parseRoute('#gra')).toEqual({ screen: 'rival' })
  for (const id of ['0b1c-22', 'a/b', 'ą #?%']) expect(parseRoute(legLink(id))).toEqual({ screen: 'leg', id })
})

it('nieznany albo uszkodzony adres prowadzi na start', () => {
  for (const hash of ['', '#', '#seria', '#seria/', '#seria/%E0%A4%A', '#seria/nowa/S20/a', '#seria/nowa/T20', '#leg', '#leg/', '#leg/a/b', '#inne']) {
    expect(parseRoute(hash), hash).toEqual({ screen: 'start' })
  }
})
