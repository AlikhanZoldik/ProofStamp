---
name: zots
description: Verified source behavior and safe integration notes for the local zOpenTimestamps CLI checkout.
---

# zOpenTimestamps CLI integration

Read `CLAUDE.md` for the current verified command semantics and security constraints. The source checkout is in `zopentimestamps/` and is a separate upstream repository.

The installed `zots 0.1.1` binary's general, stamp, verify, and wallet help were checked on this machine. Rust/Cargo are not on PATH, so the source checkout cannot currently be rebuilt here. Re-check the help if the binary or upstream revision changes.

Critical caveats:

- A 64-hex `--hash` value is used directly as the 32-byte digest; 40-hex inputs have a separate Git hash interpretation.
- Verification output is human-readable. Exit code 0 does not mean valid: some failure paths return success after printing a negative result.
- `--no-wait` writes an unattested proof and leaves the txid outside the proof; no completion command was found in the current source.
- Confirmation is a tip-advance heuristic and its timestamp is local wall-clock time in the current implementation.

Do not expose wallet seeds, run on mainnet, or treat these current implementation details as audited security guarantees.
