import { test } from "node:test";
import assert from "node:assert/strict";
import { parseGenerate, parseParts, emptyMeta, GeminiError } from "../src/gemini.ts";
import { parseCookieInput } from "../src/session.ts";

function frame(parts: unknown[]): string {
  const s = JSON.stringify(parts);
  return `${s.length}\n${s}\n`;
}
function genPart(body: unknown) {
  return ["wrb.fr", null, JSON.stringify(body)];
}

test("parseGenerate keeps the longest streamed text and the chat ids", () => {
  const cand = (t: string) => ["rc_1", [t]];
  const text =
    ")]}'\n\n" +
    frame([genPart([null, ["c_abc", "r_def"], null, null, [cand("Hal")]])]) +
    frame([genPart([null, ["c_abc", "r_def"], null, null, [cand("Hallo Welt")]])]) +
    frame([["e", 4, null, null, 123]]);
  const r = parseGenerate(text, emptyMeta());
  assert.equal(r.text, "Hallo Welt");
  assert.equal(r.chatId, "c_abc");
  assert.equal(r.replyId, "r_def");
  assert.equal(r.candidateId, "rc_1");
  assert.deepEqual(r.meta.slice(0, 3), ["c_abc", "r_def", "rc_1"]);
});

test("parseGenerate strips media placeholders and flags them", () => {
  const body = [null, ["c_1", "r_1"], null, null, [["rc_9", ["Bild: http://googleusercontent.com/image_generation_content/0\n"]]]];
  const r = parseGenerate(")]}'\n" + frame([genPart(body)]), emptyMeta());
  assert.equal(r.text, "Bild:");
  assert.equal(r.droppedMedia, true);
});

test("parseGenerate maps Gemini error codes", () => {
  const errPart = ["wrb.fr", null, null, null, null, [null, null, [[null, [1037]]]]];
  assert.throws(() => parseGenerate(")]}'\n" + frame([errPart]), emptyMeta()), (e: unknown) => e instanceof GeminiError && /1037/.test((e as Error).message));
});

test("parseGenerate without candidates throws", () => {
  assert.throws(() => parseGenerate(")]}'\n" + frame([["di", 12]]), emptyMeta()), GeminiError);
});

test("parseParts skips junk lines", () => {
  assert.equal(parseParts(")]}'\n\n12\n[[\"a\",1]]\nnot json\n").length, 1);
});

test("cookie input formats", () => {
  assert.equal(parseCookieInput("Cookie: __Secure-1PSID=abc; NID=1")["__Secure-1PSID"], "abc");
  assert.equal(parseCookieInput('[{"name":"__Secure-1PSID","value":"x","domain":".google.com"}]')["__Secure-1PSID"], "x");
  assert.equal(parseCookieInput(".google.com\tTRUE\t/\tTRUE\t0\t__Secure-1PSID\tz")["__Secure-1PSID"], "z");
  assert.throws(() => parseCookieInput("NID=1"));
});
