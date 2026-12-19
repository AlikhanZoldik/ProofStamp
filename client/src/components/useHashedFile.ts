import { useCallback, useRef, useState } from "react";
import { HashError, sha256File } from "../lib/hashFile";

export type HashedFile =
  | { state: "empty" }
  | { state: "hashing"; file: File }
  | { state: "ready"; file: File; digest: string }
  | { state: "error"; file: File; message: string };

/** Holds one chosen file and its in-browser SHA-256. Stale results are ignored. */
export function useHashedFile() {
  const [value, setValue] = useState<HashedFile>({ state: "empty" });
  const latest = useRef(0);

  const choose = useCallback(async (file: File | null) => {
    const ticket = ++latest.current;
    if (!file) {
      setValue({ state: "empty" });
      return;
    }
    setValue({ state: "hashing", file });
    try {
      const digest = await sha256File(file);
      if (ticket === latest.current) setValue({ state: "ready", file, digest });
    } catch (error) {
      const message = error instanceof HashError ? error.message : "The file could not be hashed. Try again.";
      if (ticket === latest.current) setValue({ state: "error", file, message });
    }
  }, []);

  return [value, choose] as const;
}
