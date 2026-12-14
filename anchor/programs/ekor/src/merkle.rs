use solana_sha256_hasher::hashv;

// Must match server/src/merkle.ts:
// leaf = sha256(0x00 || entry || amount_le), node = sha256(0x01 || min || max).
pub fn leaf(entry: &[u8; 32], amount: u64) -> [u8; 32] {
    hashv(&[&[0u8], entry, &amount.to_le_bytes()]).to_bytes()
}

pub fn node(a: &[u8; 32], b: &[u8; 32]) -> [u8; 32] {
    let (lo, hi) = if a <= b { (a, b) } else { (b, a) };
    hashv(&[&[1u8], lo, hi]).to_bytes()
}

pub fn verify(proof: &[[u8; 32]], root: &[u8; 32], leaf: [u8; 32]) -> bool {
    proof.iter().fold(leaf, |acc, p| node(&acc, p)) == *root
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn three_leaf_tree() {
        let l: Vec<[u8; 32]> = (1u8..=3).map(|i| leaf(&[i; 32], i as u64 * 100)).collect();
        let n01 = node(&l[0], &l[1]);
        let root = node(&n01, &l[2]); // odd leaf is promoted, as in the server
        assert!(verify(&[l[1], l[2]], &root, l[0]));
        assert!(verify(&[n01], &root, l[2]));
        assert!(!verify(&[l[1], l[2]], &root, leaf(&[1; 32], 999)));
        // Same tree built by server/src/merkle.ts: the two sides must agree byte for byte.
        let hex: String = root.iter().map(|b| format!("{b:02x}")).collect();
        assert_eq!(hex, "da7b734a4f72d188356c8db0ee3ab07671f48fd2e901fc4599be9c9572fddb6e");
    }
}
