import { describe, it, expect } from "vitest";
import { classifyText } from "../src/providers/ocr";

describe("OCR text classifier", () => {
  it("recognises a specimen Udyam certificate", () => {
    expect(classifyText("UDYAM REGISTRATION CERTIFICATE Ministry of Micro Small and Medium Enterprises Name: Meena Weaves SPECIMEN").type).toBe("udyam");
  });
  it("recognises a passbook and extracts account details", () => {
    const r = classifyText("STATE BANK OF INDIA\nBranch: Varanasi Main\nIFSC Code: SBIN0001234\nAccount Statement\nAccount Holder Name: Meena Devi\nAccount Number: 123456789012\nStatement Period: 01/06/2026 to 30/06/2026");
    expect(r.type).toBe("bank");
    expect(r.name).toBe("Meena Devi");
    expect(r.last4).toBe("9012");
    expect(r.period).toBe("01/06/2026 to 30/06/2026");
    expect(r.fields?.bank_name).toBe("STATE BANK OF INDIA");
    expect(r.fields?.branch).toBe("Varanasi Main");
    expect(r.fields?.ifsc).toBe("SBIN0001234");
  });

  it("extracts Udyam registration, industry and enterprise type", () => {
    const r = classifyText("UDYAM REGISTRATION CERTIFICATE Ministry of Micro Small and Medium Enterprises\nName: Meena Weaves\nUdyam Registration Number: UDYAM-UP-50-0001234\nMajor Activity: Manufacturing\nType of Organisation: Proprietorship");
    expect(r.type).toBe("udyam");
    expect(r.name).toBe("Meena Weaves");
    expect(r.last4).toBe("1234");
    expect(r.fields).toMatchObject({ industry: "Manufacturing", enterprise_type: "Proprietorship" });
  });

  it("extracts GST details and GSTIN last 4", () => {
    const r = classifyText("GST Registration Certificate\nGSTIN: 09ABCDE1234F1Z5\nLegal Name: Meena Weaves\nTrade Name: Meena Handloom\nDate of Registration: 01/04/2021");
    expect(r.type).toBe("gstc");
    expect(r.last4).toBe("F1Z5");
    expect(r.fields).toMatchObject({ legal_name: "Meena Weaves", trade_name: "Meena Handloom", registration_date: "01/04/2021" });
  });

  it("extracts KYC and ITR details", () => {
    const kyc = classifyText("Aadhaar Card\nName: Meena Devi\nAadhaar Number: 1234 5678 9012");
    expect(kyc.type).toBe("kyc");
    expect(kyc.name).toBe("Meena Devi");
    expect(kyc.last4).toBe("9012");
    expect(kyc.fields?.document_type).toBe("Aadhaar");

    const itr = classifyText("INCOME TAX RETURN Acknowledgement\nAssessment Year: 2024-25\nName: Meena Devi\nPAN: ABCDE1234F\nITR-1");
    expect(itr.type).toBe("itr");
    expect(itr.name).toBe("Meena Devi");
    expect(itr.period).toBe("2024-25");
    expect(itr.last4).toBe("234F");
    expect(itr.fields?.document_type).toBe("ITR-1");
  });
});
