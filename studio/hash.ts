// Browser preview adapter for long deterministic task identifiers.
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
export function createHash(algorithm: string) {
  if (algorithm !== "sha256") throw Error("Unsupported algorithm");
  return {
    update(value: string) {
      return {
        digest() {
          return bytesToHex(sha256(new TextEncoder().encode(value)));
        },
      };
    },
  };
}
