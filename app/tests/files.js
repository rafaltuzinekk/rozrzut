// Pliki i Python w testach. JavaScript, bo projekt nie ma typów Node.
import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'

const ENGINE = join(import.meta.dirname, '../../engine')

/** Ścieżka małego pliku syntetycznego z testów silnika. */
export const dataFile = (/** @type {string} */ name) => join(ENGINE, 'tests/data', name)

/** @returns {Promise<string[]>} */
export const linesOf = async (/** @type {string} */ path) => (await readFile(path, 'utf8')).trim().split(/\r?\n/)

/** Plik do wczytania w aplikacji, z podaną treścią. */
export const csvFile = (/** @type {string} */ name, /** @type {string} */ text) => ({
  name,
  mimeType: 'text/csv',
  buffer: Buffer.from(text),
})

const SCRIPT = `
import json, sys
from rozrzut.throws import read_throws
print(json.dumps([[s.session_id, s.target, [[t.x_mm, t.y_mm, t.segment] for t in s.throws]] for s in read_throws(sys.argv[1])]))`

/** Serie, które z pliku wczytuje silnik w Pythonie. */
export async function readInPython(/** @type {string} */ path) {
  const { stdout } = await promisify(execFile)('uv', ['run', 'python', '-c', SCRIPT, path], { cwd: ENGINE })
  return JSON.parse(stdout)
}
