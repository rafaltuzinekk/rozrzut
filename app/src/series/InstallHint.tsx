import type { ReactNode } from 'react'
import { isAndroid, isApple, isInstalled } from '../device'
import { Header } from '../Header'

/** Czy przed pierwszą serią podpowiedzieć ekran główny: tylko na telefonie, w karcie przeglądarki. */
export const needsInstallHint = () => (isApple() || isAndroid()) && !isInstalled()

/** Podpowiedź przed pierwszą serią. Później byłoby za późno: na iPhonie rzuty zostałyby w Safari. */
export function InstallHint({ onSkip }: { onSkip: () => void }) {
  const apple = isApple()
  return (
    <main className="hint">
      <Header>{null}</Header>
      <h1>Najpierw dodaj aplikację do ekranu głównego</h1>
      {apple ? (
        <>
          <p>
            Aplikacja z ekranu głównego ma osobne dane. Rzuty zapisane w przeglądarce tam nie przejdą, a Safari może
            je usunąć, gdy długo tu nie zajrzysz.
          </p>
          <Steps>
            <li>Stuknij „Udostępnij”. Jeśli nie widać tego przycisku, jest pod trzema kropkami.</li>
            <li>Wybierz „Do ekranu początkowego”.</li>
            <li>Otwórz Rozrzut z ekranu głównego i tam zacznij serię.</li>
          </Steps>
        </>
      ) : (
        <>
          <p>Otworzy się wtedy na całym ekranie, a przeglądarka chętniej zachowa zapisane rzuty.</p>
          <Steps>
            <li>Otwórz menu przeglądarki.</li>
            <li>Wybierz „Dodaj do ekranu głównego” albo „Zainstaluj aplikację”.</li>
          </Steps>
        </>
      )}
      <div className="hint-skip">
        <button type="button" className="button" onClick={onSkip}>
          {apple ? 'Zostań w przeglądarce' : 'Nie teraz'}
        </button>
      </div>
    </main>
  )
}

const Steps = ({ children }: { children: ReactNode }) => <ol>{children}</ol>
