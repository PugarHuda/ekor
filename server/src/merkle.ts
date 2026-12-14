import { createHash } from 'node:crypto'

// Must match programs/tail_league/src/merkle.rs exactly:
// leaf = sha256(0x00 || entry(32) || amount u64 LE), node = sha256(0x01 || min || max).
const sha = (...parts: Uint8Array[]) => {
  const h = createHash('sha256')
  for (const p of parts) h.update(p)
  return new Uint8Array(h.digest())
}
const cmp = (a: Uint8Array, b: Uint8Array) => {
  for (let i = 0; i < 32; i++) if (a[i] !== b[i]) return a[i] - b[i]
  return 0
}

export function leaf(entry: Uint8Array, amount: bigint) {
  const amt = new Uint8Array(8)
  new DataView(amt.buffer).setBigUint64(0, amount, true)
  return sha(Uint8Array.of(0), entry, amt)
}
export const node = (a: Uint8Array, b: Uint8Array) => (cmp(a, b) <= 0 ? sha(Uint8Array.of(1), a, b) : sha(Uint8Array.of(1), b, a))

export function build(leaves: Uint8Array[]) {
  const layers = [leaves]
  while (layers.at(-1)!.length > 1) {
    const l = layers.at(-1)!
    const next: Uint8Array[] = []
    for (let i = 0; i < l.length; i += 2) next.push(i + 1 < l.length ? node(l[i], l[i + 1]) : l[i])
    layers.push(next)
  }
  const root = layers.at(-1)![0] ?? new Uint8Array(32)
  const proof = (index: number) => {
    const p: Uint8Array[] = []
    for (let d = 0, i = index; d < layers.length - 1; d++, i >>= 1) {
      const sib = i ^ 1
      if (sib < layers[d].length) p.push(layers[d][sib])
    }
    return p
  }
  return { root, proof }
}

export const verify = (proof: Uint8Array[], root: Uint8Array, lf: Uint8Array) => cmp(proof.reduce(node, lf), root) === 0
