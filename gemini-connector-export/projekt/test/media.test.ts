import { test } from "node:test";
import assert from "node:assert/strict";
import { extractMedia, getField, parseGenerate, emptyMeta, sizedImageUrl } from "../src/gemini.ts";

const IMG = "https://lh3.googleusercontent.com/gg/AAA";

/** Candidate with a rich block [12] whose field `idx` holds `value` (positional or sparse). */
function cand(fields: Record<number, unknown>, sparse = false, text = "Text") {
  const rich: any[] = [];
  const bundle: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(fields)) {
    const i = Number(k);
    if (sparse) bundle[String(i + 1)] = v;
    else {
      while (rich.length <= i) rich.push(null);
      rich[i] = v;
    }
  }
  if (sparse) rich.push(bundle);
  const c: any[] = new Array(13).fill(null);
  c[0] = "rc_1";
  c[1] = [text];
  c[12] = rich;
  return c;
}

const generatedImage = (url = IMG, id = "img-1") => [[[[null, null, null, [null, null, "ein Würfel", url]], [id]]]];

test("generated image: url, alt and id", () => {
  const m = extractMedia(cand({ 7: generatedImage() }));
  assert.equal(m.length, 1);
  assert.deepEqual([m[0].kind, m[0].url, m[0].alt, m[0].imageId], ["image", IMG, "ein Würfel", "img-1"]);
});

test("same field from the sparse bundle at the end of the array", () => {
  const m = extractMedia(cand({ 7: generatedImage() }, true));
  assert.equal(m.length, 1);
  assert.equal(m[0].kind, "image");
});

test("web images", () => {
  const web = [[[["https://example.com/a.jpg"], null, null, null, "Katze"]]];
  const m = extractMedia(cand({ 1: [[[["https://example.com/a.jpg"], null, null, null, "Katze"]]] }));
  assert.equal(m.length, 1);
  assert.deepEqual([m[0].kind, m[0].url, m[0].alt], ["web_image", "https://example.com/a.jpg", "Katze"]);
  assert.ok(web);
});

test("video with thumbnail", () => {
  const info = [[null, null, null, null, null, null, null, ["https://x.google.com/thumb.jpg", "https://contribution.usercontent.google.com/dl/v.mp4"]]];
  const m = extractMedia(cand({ 59: [[[info]]] }));
  assert.equal(m.length, 1);
  assert.deepEqual([m[0].kind, m[0].url, m[0].thumbnail], ["video", "https://contribution.usercontent.google.com/dl/v.mp4", "https://x.google.com/thumb.jpg"]);
});

test("music: audio and clip", () => {
  const slot = (a: string, b: string) => [null, [null, null, null, null, null, null, null, [a, b]]];
  const m = extractMedia(cand({ 86: [slot("https://t/1.jpg", "https://t/a.mp3"), slot("https://t/2.jpg", "https://t/v.mp4")] }, true));
  assert.deepEqual(m.map((x) => x.kind), ["audio", "video"]);
});

test("non-https urls are ignored", () => {
  assert.equal(extractMedia(cand({ 7: generatedImage("http://evil.example/x.png") })).length, 0);
});

test("plain text reply has no media", () => {
  assert.deepEqual(extractMedia(cand({})), []);
});

test("getField treats empty containers as missing", () => {
  assert.equal(getField([null, [], {}], 1), undefined);
  assert.equal(getField([null, null, { "3": "x" }], 2), "x");
});

test("sizedImageUrl replaces or appends the size suffix", () => {
  assert.equal(sizedImageUrl(IMG, 1536), `${IMG}=s1536-rj`);
  assert.equal(sizedImageUrl(`${IMG}=s1024-rj`, 2048), `${IMG}=s2048-rj`);
  assert.equal(sizedImageUrl(`${IMG}=w800-h600`, 1024), `${IMG}=s1024-rj`);
});

test("parseGenerate returns media of the last frame, even without text", () => {
  const frame = (c: unknown) => {
    const body = JSON.stringify([null, ["c_1", "r_1"], null, null, [c]]);
    const part = JSON.stringify([["wrb.fr", null, body]]);
    return `${part.length}\n${part}\n`;
  };
  const r = parseGenerate(")]}'\n" + frame(cand({}, false, "Moment")) + frame(cand({ 7: generatedImage() }, false, "")), emptyMeta());
  assert.equal(r.media.length, 1);
  assert.equal(r.droppedMedia, false);
  assert.equal(r.text, "Moment");
});

test("placeholder links with compound ids are stripped completely", async () => {
  const { candidateText } = await import("../src/gemini.ts");
  const c: any[] = new Array(13).fill(null);
  c[1] = ["Hier dein Bild:\nhttp://googleusercontent.com/image_generation_content/0_1157\n"];
  assert.equal(candidateText(c).text, "Hier dein Bild:");
});

test("generated image: direct download link from g[3]", () => {
  const dl = "https://contribution-rt.usercontent.google.com/download?x=1";
  const g: any[] = [[null, null, null, [null, null, "alt", IMG]], ["http://googleusercontent.com/image_generation_content/0"], null, [24, ...new Array(21).fill(null), [null, 3, "s", null, null, "s", null, ["", dl, ""]]]];
  const m = extractMedia(cand({ 7: [[g]] }));
  assert.equal(m[0].downloadUrl, dl);
});
