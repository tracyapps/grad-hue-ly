import { describe, expect, it } from "vitest";
import { bilinearField, hexToLab, type Lab } from "./index";
import { checkRecipe, defaultRecipe, fixRecipe, recipeField, surpriseRecipe, verdictOk, type RecipeShape } from "./studioRecipe";

const SIZES = [
  { cols: 5, rows: 6 },
  { cols: 7, rows: 9 },
  { cols: 9, rows: 12 },
  { cols: 10, rows: 14 },
];

describe("studio recipes", () => {
  it("plain four corners paint exactly the classic blend (what the server rebuilds)", () => {
    const colors = ["#e5b95c", "#b48cd9", "#7fb99b", "#4e6fb8"];
    const a = recipeField(defaultRecipe("corners", colors), 7, 9);
    const b = bilinearField(colors.map(hexToLab) as [Lab, Lab, Lab, Lab], 7, 9);
    expect(a).toEqual(b);
  });

  it.each(["corners", "warped", "twotone", "rainbow", "ribbon"] as RecipeShape[])(
    "surprise me (%s) passes at every preview size",
    (shape) => {
      let all = 0;
      for (let s = 0; s < 12; s++) {
        const r = surpriseRecipe(shape, s, SIZES);
        if (SIZES.every((g) => verdictOk(checkRecipe(r, g.cols, g.rows)))) all++;
      }
      expect(all).toBeGreaterThanOrEqual(11);
    },
  );

  it("fix it rescues the lime / blue / rose / green board with the blend alone", () => {
    const r = defaultRecipe("corners", ["#c5e35f", "#3c7dc4", "#b84a5c", "#2fa457"]);
    expect(checkRecipe(r, 10, 14)).toBe("faint");
    const fx = fixRecipe(r, { cols: 10, rows: 14 }, SIZES);
    expect(fx).not.toBeNull();
    expect(fx!.recipe.colors).toEqual(r.colors);
    for (const g of SIZES) expect(verdictOk(checkRecipe(fx!.recipe, g.cols, g.rows))).toBe(true);
  });
});
