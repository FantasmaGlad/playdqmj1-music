import { expect, test } from "./studio.ts";

const WIDTHS = [2_560, 1_920, 1_600, 1_440, 1_400, 1_380, 1_366, 1_345, 1_344, 1_280, 1_200, 1_121, 1_120, 1_024, 960, 900, 897, 896, 768, 600, 412, 390];

for (const [language, path] of [["English", ""], ["French", "fr/"], ["Japanese", "ja/"]] as const) {
  test(`no control of a bar hides another one or leaves the page, at any width, in ${language}`, async ({ studio }) => {
    await studio.page.emulateMedia({ reducedMotion: "reduce" });
    await studio.open(path);
    await studio.request("view.set", { settings: true });
    const hidden: string[] = [];
    for (const width of WIDTHS) {
      await studio.page.setViewportSize({ width, height: 800 });
      await studio.drawn();
      const found = await studio.page.evaluate(() => [...document.querySelectorAll<HTMLElement>("[role=toolbar] :is(button, input, select)")].flatMap((control) => {
        if (control.closest(".menu") || !control.checkVisibility()) return [];
        control.scrollIntoView({ block: "center" });
        const { left, right, top, height } = control.getBoundingClientRect();
        const hit = [left + 3, (left + right) / 2, right - 3].map((x) => document.elementFromPoint(x, top + height / 2));
        return hit.every((element) => element && (control.contains(element) || element.closest("label")?.contains(control))) ? [] : [`${control.id} under ${hit.map((element) => element?.closest("[id]")?.id).join(" ")}`];
      }));
      hidden.push(...found.map((each) => `${width}: ${each}`));
      const extra = await studio.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (extra > 0) hidden.push(`${width}: the page is ${extra} px too wide`);
    }
    expect(hidden).toEqual([]);
  });
}

for (const path of ["", "fr/", "ja/"]) {
  test(`no dialog of the page /${path} cuts its fields on a phone`, async ({ studio }) => {
    await studio.page.setViewportSize({ width: 390, height: 844 });
    await studio.open(path);
    for (const dialog of ["new", "export", "help", "replace", "delete"]) {
      await studio.request("view.set", { dialog });
      await expect(studio.page.locator(`#${dialog}-dialog`)).toBeVisible();
      const cut = await studio.page.locator(`#${dialog}-dialog .body`).evaluate((body) => {
        const { left, right } = body.getBoundingClientRect();
        const out = [...body.querySelectorAll("*")].filter((each) => each.checkVisibility()).filter((each) => {
          const box = each.getBoundingClientRect();
          return box.left < left || box.right > right;
        });
        return [...(body.scrollWidth > body.clientWidth ? [`${body.scrollWidth} px in ${body.clientWidth}`] : []), ...out.map((each) => each.id || each.localName)];
      });
      expect(cut, dialog).toEqual([]);
    }
  });
}

test("a button that is on shows it by more than its color", async ({ studio }) => {
  await studio.open();
  const [track] = (await studio.request<{ tracks: { id: number }[] }>("song.get")).tracks;
  await studio.request("track.update", { track: track?.id, solo: false });
  const look = (id: string): Promise<string> => studio.page.locator(id).evaluate((button) => {
    const { boxShadow, backgroundColor } = getComputedStyle(button);
    const drawing = [...button.querySelectorAll("svg")].findIndex((each) => each.checkVisibility());
    return JSON.stringify([boxShadow === "none", backgroundColor, drawing]);
  });
  for (const id of ["#loop", `#track-${track?.id}-solo`, `#track-${track?.id}-mute`, "#show-settings", "#tool-select", "#play"]) {
    const button = studio.page.locator(id);
    const looks = new Map<string | null, string>();
    for (let turn = 0; turn < 2; turn += 1) {
      await studio.page.mouse.move(1, 1);
      await studio.drawn();
      looks.set(await button.getAttribute("aria-pressed"), await look(id));
      const before = await button.getAttribute("aria-pressed");
      if (id === "#tool-select" && before === "true") await studio.page.locator("#tool-draw").click();
      else await button.click();
      await expect(button).not.toHaveAttribute("aria-pressed", before ?? "");
    }
    expect([...looks.keys()].sort(), id).toEqual(["false", "true"]);
    expect(looks.get("true"), id).not.toBe(looks.get("false"));
  }
});
