// Kwantyl rozkładu t Studenta dla całkowitych stopni swobody.

/** P(|T| ≤ √dof · tan θ). Dla całkowitych stopni swobody to skończona suma. */
function within(theta: number, dof: number): number {
  const [sin, cos] = [Math.sin(theta), Math.cos(theta)]
  const odd = dof % 2
  let term = odd ? cos : 1
  let sum = 0
  for (let k = 1; 2 * k <= dof; k++) {
    sum += term
    term *= (cos * cos * (2 * k - 1 + odd)) / (2 * k + odd)
  }
  return odd ? (2 / Math.PI) * (theta + sin * sum) : sin * sum
}

/** t(0,975; dof): tyle błędów standardowych w każdą stronę ma przedział 95%. */
export function studentQuantile(dof: number): number {
  if (!(Number.isInteger(dof) && dof >= 1)) throw new Error(`stopnie swobody mają być dodatnią liczbą całkowitą: ${dof}`)
  let [low, high] = [0, Math.PI / 2]
  // Połowienie przedziału aż do granicy dokładności liczb.
  for (let i = 0; i < 60; i++) {
    const middle = (low + high) / 2
    if (within(middle, dof) < 0.95) low = middle
    else high = middle
  }
  return Math.sqrt(dof) * Math.tan((low + high) / 2)
}
