import { describe, expect, it } from "vitest";
import { normalizeVoiceTranscript, parseVoiceCommand } from "@/modules/voice/parser";

describe("Kirana Voice Multilingual Parser (Hindi / Hinglish / English / Marathi)", () => {
  it("parses Hinglish price-hint item command: 'Do ten wale chips add karo.'", () => {
    const parsed = parseVoiceCommand("Do ten wale chips add karo.");
    expect(parsed.intent).toBe("ADD_TO_CART");
    expect(parsed.items).toHaveLength(1);
    expect(parsed.items[0]).toMatchObject({
      qty: 2,
      priceHint: 10,
      searchQuery: "chips",
    });
  });

  it("parses multi-item Cash sale in Hinglish & Marathi", () => {
    const hinglish = parseVoiceCommand("Ek chocolate aur do biscuit cash mein.");
    expect(hinglish.intent).toBe("CREATE_SALE");
    expect(hinglish.paymentMode).toBe("CASH");
    expect(hinglish.items).toHaveLength(2);
    expect(hinglish.items[0]).toMatchObject({ qty: 1, searchQuery: "chocolate" });
    expect(hinglish.items[1]).toMatchObject({ qty: 2, searchQuery: "biscuit" });

    const marathi = parseVoiceCommand("एक चॉकलेट आणि दोन बिस्कीट कॅश मध्ये");
    expect(marathi.intent).toBe("CREATE_SALE");
    expect(marathi.paymentMode).toBe("CASH");
    expect(marathi.items).toHaveLength(2);
    expect(marathi.items[0]?.qty).toBe(1);
    expect(marathi.items[1]?.qty).toBe(2);
  });

  it("parses customer Udhaar addition & customer repayment in Hinglish and Marathi", () => {
    const addCredit = parseVoiceCommand("Rahul ke khate mein 100 rupaye jodo.");
    expect(addCredit.intent).toBe("CUSTOMER_CREDIT");
    expect(addCredit.customerQuery).toBe("Rahul");
    expect(addCredit.amount).toBe(100);
    expect(addCredit.paymentMode).toBe("UDHAAR");

    const repayHinglish = parseVoiceCommand("Rahul ne 200 rupaye diye.");
    expect(repayHinglish.intent).toBe("CUSTOMER_REPAYMENT");
    expect(repayHinglish.customerQuery).toBe("Rahul");
    expect(repayHinglish.amount).toBe(200);

    const repayMarathi = parseVoiceCommand("राहुल ने २०० रुपये दिले");
    expect(repayMarathi.intent).toBe("CUSTOMER_REPAYMENT");
    expect(repayMarathi.customerQuery).toBe("राहुल");
    expect(repayMarathi.amount).toBe(200);
  });

  it("parses expense entry & stock / purchase commands with units", () => {
    const exp = parseVoiceCommand("Aaj 500 rupaye electricity expense.");
    expect(exp.intent).toBe("EXPENSE_ENTRY");
    expect(exp.amount).toBe(500);
    expect(exp.expenseCategoryHint?.toLowerCase()).toBe("electricity");

    const expMarathi = parseVoiceCommand("आज ५०० रुपये वीज खर्च");
    expect(expMarathi.intent).toBe("EXPENSE_ENTRY");
    expect(expMarathi.amount).toBe(500);

    const stock = parseVoiceCommand("10 kg Toor Dal stock badhao");
    expect(stock.intent).toBe("STOCK_ADJUSTMENT");
    expect(stock.stockDirection).toBe("ADJUSTMENT_IN");
    expect(stock.items[0]).toMatchObject({ qty: 10, unitHint: "kg", searchQuery: "Toor Dal" });

    const pur = parseVoiceCommand("Sahyadri se 5 box Tata Salt purchase add karo");
    expect(pur.intent).toBe("PURCHASE_ENTRY");
    expect(pur.supplierQuery).toBe("Sahyadri");
    expect(pur.items[0]).toMatchObject({ qty: 5, unitHint: "box", searchQuery: "Tata Salt" });
  });

  it("parses read-only sales, stock, and Udhaar queries + normalizes Devanagari numerals", () => {
    expect(normalizeVoiceTranscript("५०० रुपये")).toBe("500 रुपये");

    expect(parseVoiceCommand("Aaj kitni sale hui?").intent).toBe("QUERY_SALES");
    expect(parseVoiceCommand("आज किती विक्री झाली?").intent).toBe("QUERY_SALES");

    const stockQ = parseVoiceCommand("Toor Dal kitna stock bacha hai?");
    expect(stockQ.intent).toBe("QUERY_STOCK");
    expect(stockQ.items[0]?.searchQuery).toContain("Toor Dal");

    const udhaarQ = parseVoiceCommand("Rahul ka kitna udhaar baaki hai?");
    expect(udhaarQ.intent).toBe("QUERY_UDHAAR");
    expect(udhaarQ.customerQuery).toBe("Rahul");
  });

  it("extracts run-on multi-item natural speech with units before/after product names & price hints", () => {
    const parsed = parseVoiceCommand(
      "add 1 kilo dal 5kg kilo rice 70 wala and fortune oil 1 litre",
    );
    expect(parsed.intent).toBe("ADD_TO_CART");
    expect(parsed.items).toHaveLength(3);
    expect(parsed.items[0]).toMatchObject({ qty: 1, unitHint: "kg", searchQuery: "dal" });
    expect(parsed.items[1]).toMatchObject({
      qty: 5,
      unitHint: "kg",
      priceHint: 70,
      searchQuery: "rice",
    });
    expect(parsed.items[2]).toMatchObject({
      qty: 1,
      unitHint: "L",
      searchQuery: "fortune oil",
    });

    const singleSpec = parseVoiceCommand("2 Amul Gold Milk 1L cash mein");
    expect(singleSpec.intent).toBe("CREATE_SALE");
    expect(singleSpec.paymentMode).toBe("CASH");
    expect(singleSpec.items).toHaveLength(1);
    expect(singleSpec.items[0]).toMatchObject({ qty: 2, unitHint: "L", searchQuery: "Amul Gold Milk" });
  });

  it("parses loose weight & fraction commands (aadha kilo, 750 gram, ek kilo, 250 gram, Marathi)", () => {
    const chawal = parseVoiceCommand("Aadha kilo chawal");
    expect(chawal.intent).toBe("ADD_TO_CART");
    expect(chawal.items[0]).toMatchObject({ qty: 0.5, unitHint: "kg", searchQuery: "chawal" });

    const dal = parseVoiceCommand("750 gram toor dal");
    expect(dal.intent).toBe("ADD_TO_CART");
    expect(dal.items[0]).toMatchObject({ qty: 750, unitHint: "g", searchQuery: "toor dal" });

    const chini = parseVoiceCommand("Ek kilo chini");
    expect(chini.items[0]).toMatchObject({ qty: 1, unitHint: "kg", searchQuery: "chini" });

    const haldi = parseVoiceCommand("250 gram haldi");
    expect(haldi.items[0]).toMatchObject({ qty: 250, unitHint: "g", searchQuery: "haldi" });

    const marathi = parseVoiceCommand("अर्धा किलो साखर यूपीआय मध्ये");
    expect(marathi.intent).toBe("CREATE_SALE");
    expect(marathi.paymentMode).toBe("UPI");
    expect(marathi.items[0]).toMatchObject({ qty: 0.5, unitHint: "kg" });
  });
});
