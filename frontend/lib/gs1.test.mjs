// node --test lib/gs1.test.mjs   (Node 24 strips the TypeScript types itself; no test framework)
import assert from "node:assert/strict"
import test from "node:test"
import { parseDeliveryCsv } from "./delivery-csv.ts"
import { parseGs1, sameGtin, scanGtin } from "./gs1.ts"

const GS = "\x1d"
const want = { gtin: "03400930000120", batch: "AB12C", expiry: "2027-06-30", serial: "SN99" }

test("GS1 DataMatrix: raw with GS, ]d2 prefix, human-readable", () => {
  assert.deepEqual(parseGs1(`010340093000012017270630` + `10AB12C${GS}21SN99`), want)
  assert.deepEqual(parseGs1(`]d20103400930000120` + `21SN99${GS}17270630` + `10AB12C`), want)
  assert.deepEqual(parseGs1("(01)03400930000120(17)270630(10)AB12C(21)SN99"), want)
  // DD = 00 → last day of the month (leap year too); unknown/other AIs (11, 15) are skipped
  assert.equal(parseGs1(`010340093000012011250101` + `15280200` + `17280200` + `10X1`).expiry, "2028-02-29")
  // leading FNC1, batch at the very end
  assert.deepEqual(parseGs1(`${GS}0103400930000120` + `10LOT-7`), { gtin: "03400930000120", batch: "LOT-7" })
})

test("plain barcodes are not GS1; GTIN-14 matches the EAN-13 on file", () => {
  assert.equal(parseGs1("3400930000120"), null)
  assert.equal(scanGtin(" 3400930000120 "), "3400930000120")
  assert.equal(scanGtin("(01)03400930000120(10)A"), "03400930000120")
  assert.ok(sameGtin("03400930000120", "3400930000120"))
  assert.ok(!sameGtin("03400930000120", "3400930000121"))
  assert.ok(!sameGtin(null, "3400930000120"))
})

test("delivery CSV: ; or , separators, quotes, European dates and decimals", () => {
  const rows = parseDeliveryCsv('﻿GTIN;Product;Lot;Expiry date;Qty;Unit cost\r\n3400930000120;"Doliprane; 1g";AB12C;30/06/2027;20;1,25\r\n\r\n')
  assert.deepEqual(rows, [{ gtin: "3400930000120", name: "Doliprane; 1g", batch: "AB12C", expiry: "2027-06-30", quantity: "20", unitCost: "1.25" }])
  assert.equal(parseDeliveryCsv('name,batch,expiry,quantity\n"Ibuprofen ""400""",B1,2027-01-31,5')[0].name, 'Ibuprofen "400"')
  assert.throws(() => parseDeliveryCsv("batch,qty\nB1,5"), /GTIN/)
})
