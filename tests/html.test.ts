import { describe, expect, it } from "vitest";
import { decodeEntities, metaRefresh, readForms } from "../scripts/catalog/html";

describe("readForms", () => {
  const page = `<form method="post" action="./Search.aspx?x=1&amp;y=2">
    <input type="hidden" name="__VIEWSTATE" value="a&#x2b;b&#x3d;"/>
    <input type="text" name="q" value="hello &amp; bye">
    <input type="text" name="empty">
    <input type="checkbox" name="off">
    <input type="checkbox" name="on" value="yes" checked>
    <input type="radio" name="r" value="1"><input type="radio" name="r" value="2" checked>
    <input type="submit" name="go" value="Go">
    <input type="image" name="img" src="x.png">
    <input type="button" name="b" value="B">
    <input type="password" name="password">
    <input value="no name">
  </form>`;

  it("reads action, method and decodes values", () => {
    const [f] = readForms(page);
    expect(f?.action).toBe("./Search.aspx?x=1&y=2");
    expect(f?.method).toBe("post");
    expect(f?.fields.__VIEWSTATE).toBe("a+b=");
    expect(f?.fields.q).toBe("hello & bye");
  });

  it("sends what a browser would send: no unchecked boxes, no buttons or images", () => {
    const [f] = readForms(page);
    expect(Object.keys(f?.fields ?? {}).sort()).toEqual([
      "__VIEWSTATE",
      "empty",
      "on",
      "password",
      "q",
      "r",
    ]);
    expect(f?.fields.on).toBe("yes");
    expect(f?.fields.r).toBe("2");
  });

  it("gives a checked box with no value the value on", () => {
    expect(readForms(`<form><input type="checkbox" name="c" checked></form>`)[0]?.fields.c).toBe(
      "on",
    );
  });
});

describe("decodeEntities and metaRefresh", () => {
  it("decodes named, decimal and hex entities and leaves unknown ones", () => {
    expect(decodeEntities("&lt;a&gt; &#65;&#x42; &bogus; &#99999999;")).toBe(
      "<a> AB &bogus; &#99999999;",
    );
  });
  it("finds a refresh in either attribute order", () => {
    expect(metaRefresh(`<meta content="0;URL=https://x.test/a?b=1" http-equiv="refresh" />`)).toBe(
      "https://x.test/a?b=1",
    );
    expect(metaRefresh(`<meta http-equiv="Refresh" content="5; url=/next">`)).toBe("/next");
    expect(metaRefresh("<meta charset='utf-8'>")).toBeNull();
  });
});
