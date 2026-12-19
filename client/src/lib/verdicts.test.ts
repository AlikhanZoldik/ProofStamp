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
