import { expect, it } from 'vitest'
import { draftLink, parseRoute, seriesLink } from './routes'

it('link do serii prowadzi do niej przy każdej nazwie z pliku', () => {
  for (const id of ['smxxf6dfxsq66', 'a/b', 'nowa', 'ą #?%', '"b,\n2"']) {
    expect(parseRoute(seriesLink(id))).toEqual({ screen: 'series', id })
    expect(parseRoute(draftLink(id, 'D16'))).toEqual({ screen: 'series', id, draft: 'D16' })
  }
})

it('nieznany albo uszkodzony adres prowadzi na start', () => {
  for (const hash of ['', '#', '#seria', '#seria/', '#seria/%E0%A4%A', '#seria/nowa/S20/a', '#seria/nowa/T20', '#inne']) {
    expect(parseRoute(hash), hash).toEqual({ screen: 'start' })
  }
})
