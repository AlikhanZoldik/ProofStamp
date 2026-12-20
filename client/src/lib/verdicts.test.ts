import { describe, expect, it } from "vitest";
import { receiptFileName } from "./format";
import { VERDICTS, verdictFor } from "./verdicts";

describe("VERDICTS", () => {
  it("shows Valid, and the valid tone, for the valid status only", () => {
    for (const [status, verdict] of Object.entries(VERDICTS)) {
      const isValid = status === "valid";
      expect(verdict.word === "Valid", status).toBe(isValid);
      expect(verdict.tone === "valid", status).toBe(isValid);
      if (!isValid) expect(verdict.word.toLowerCase(), status).not.toContain("valid");
    }
  });

  it("uses the four headline words the check page promises", () => {
    expect(VERDICTS.valid.word).toBe("Valid");
    expect(VERDICTS.modified.word).toBe("Modified");
    expect(VERDICTS.not_found.word).toBe("Not found");
    expect(VERDICTS.error.word).toBe("Error");
  });
});

describe("verdictFor", () => {
  it("never shows a plain Valid for a simulated result", () => {
    expect(verdictFor("valid", true).word).toBe("Valid (simulated)");
    expect(verdictFor("valid", true).next).toContain("proves nothing");
    expect(verdictFor("valid", false)).toBe(VERDICTS.valid);
    expect(verdictFor("modified", true)).toBe(VERDICTS.modified);
  });

  it("marks every headline that comes from the fake zots as simulated", () => {
    for (const status of ["not_found", "cannot_verify", "error"] as const) {
      expect(verdictFor(status, true).word, status).toMatch(/\(simulated\)$/);
      expect(verdictFor(status, false).word, status).not.toContain("simulated");
    }
    expect(verdictFor("cannot_verify", true, true).word).toBe("Key does not match (simulated)");
    expect(verdictFor("cannot_verify", false, true).word).toBe("Key does not match");
    expect(verdictFor("not_found", true).word).toBe("Not found (simulated)");
  });

  it("never says Valid for a non-valid status, simulated or not", () => {
    for (const status of Object.keys(VERDICTS) as (keyof typeof VERDICTS)[]) {
      if (status === "valid") continue;
      for (const simulated of [true, false]) {
        expect(verdictFor(status, simulated).word.toLowerCase(), status).not.toMatch(/\bvalid\b/);
      }
    }
  });
});

describe("receiptFileName", () => {
  it("marks simulated receipts in the file name", () => {
    expect(receiptFileName("diploma.pdf", false)).toBe("diploma.pdf.zots");
    expect(receiptFileName("diploma.pdf", true)).toBe("diploma.pdf.SIMULATED.zots");
  });

  it("names batch receipts as ProofStamp files, not .zots", () => {
    expect(receiptFileName("diploma.pdf", false, true)).toBe("diploma.pdf.proofstamp.json");
    expect(receiptFileName("diploma.pdf", true, true)).toBe("diploma.pdf.SIMULATED.proofstamp.json");
  });
});
