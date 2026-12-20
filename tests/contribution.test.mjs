import { test } from "node:test";
import assert from "node:assert/strict";
import { contributionLink, readPrefill, copyReceipt } from "../src/contribution.ts";
const fromSearch = (q, color) => readPrefill(new URL(contributionLink(q, color), "https://obm.test").search);

test("part and color survive search and form navigation", () => {
  for (const part of ["2780", "1234c01", "x123-4"]) {
    assert.deepEqual(fromSearch(" " + part + " ", "Light Bluish Gray"),
      { part, color: "Light Bluish Gray" });
  }
});
test("name or color-only search keeps color without turning text into an ID", () => {
  for (const q of ["タイヤ", "gear", "", "beam 15", "1&color=Red", "9".repeat(65)]) {
    assert.deepEqual(fromSearch(q, "Blue"), { part: "", color: "Blue" });
  }
  assert.deepEqual(readPrefill("?part=タイヤ&color=invalid"), {part:"",color:"unknown"});
});
test("clipboard success, fallback denial, exceptions and cleanup", async (t) => {
  const original = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  t.after(() => {
    if (original) Object.defineProperty(navigator, "clipboard", original);
    else delete navigator.clipboard;
    delete globalThis.document;
    delete globalThis.HTMLElement;
  });
  let copied;
  const clipboard = {writeText: async value => {copied = value}};
  Object.defineProperty(navigator, "clipboard", {configurable:true, value:clipboard});
  assert.equal(await copyReceipt("sample"), true);
  assert.equal(copied, "sample");
  clipboard.writeText = async () => { throw Error("blocked") };
  globalThis.HTMLElement = class {};
  let removed = 0;
  globalThis.document = {
    body: { appendChild() {} },
    createElement: () => ({style:{}, select(){}, remove(){removed++}}),
  };
  for (const result of [true, false, null]) {
    document.execCommand = () => { if (result === null) throw Error("blocked"); return result };
    assert.equal(await copyReceipt("sample"), result === true);
  }
  assert.equal(removed, 3);
});
