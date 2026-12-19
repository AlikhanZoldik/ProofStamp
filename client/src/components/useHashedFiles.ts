import { useCallback, useRef, useState } from "react";
import { MAX_BATCH_FILES } from "../../../shared/src/merkle.js";
import { HashError, sha256File } from "../lib/hashFile";

export interface HashedEntry {
  file: File;
  digest: string;
}

export type HashedFiles =
  | { state: "empty" }
  | { state: "hashing"; files: File[]; done: number }
  | { state: "ready"; entries: HashedEntry[] }
  | { state: "error"; files: File[]; message: string };

/**
 * Holds the files chosen for stamping and their in-browser SHA-256 digests,
 * hashed one after another to keep memory use flat. One file is a normal
 * stamp; two or more become a batch. Stale results are ignored.
 */
export function useHashedFiles() {
  const [value, setValue] = useState<HashedFiles>({ state: "empty" });
  const latest = useRef(0);

  const choose = useCallback(async (files: File[]) => {
    const ticket = ++latest.current;
    if (files.length === 0) return setValue({ state: "empty" });
    if (files.length > MAX_BATCH_FILES) {
      return setValue({ state: "error", files, message: `Choose up to ${MAX_BATCH_FILES} files for one stamp. You chose ${files.length}.` });
    }
    setValue({ state: "hashing", files, done: 0 });
    const entries: HashedEntry[] = [];
    try {
      for (const file of files) {
        const digest = await sha256File(file);
        if (ticket !== latest.current) return;
        const twin = entries.find((e) => e.digest === digest);
        if (twin) {
          return setValue({
            state: "error",
            files,
            message: `"${file.name}" has exactly the same content as "${twin.file.name}". Remove one of them: a batch needs distinct files.`,
          });
        }
        entries.push({ file, digest });
        setValue({ state: "hashing", files, done: entries.length });
      }
      setValue({ state: "ready", entries });
    } catch (error) {
      const message = error instanceof HashError ? error.message : "A file could not be hashed. Try again.";
      if (ticket === latest.current) setValue({ state: "error", files, message });
    }
  }, []);

  return [value, choose] as const;
}
