type RecipeHerb = { name: string; dailyGrams: number };

/** Check the final recipe after additions and removals, including named antler grades. */
export function recipeContainsDeerAntler(herbs: readonly RecipeHerb[]): boolean {
  return herbs.some(herb => herb.dailyGrams > 0
    && herb.name.normalize('NFKC').replace(/\s+/g, '').includes('녹용'));
}

/** The clinic's Excel water formula, rounded up to the next 500 mL. */
export function getRecipeWaterMl(days: number, totalGrams: number, hasDeerAntler: boolean): number {
  // Match the six-decimal gram display so floating-point sums cannot add 500 mL.
  const displayedGrams = Number(totalGrams.toFixed(6));
  const waterMl = (days * 2 + 2) * 100 + (hasDeerAntler ? 3 : 2) * 800 + 2 * displayedGrams;
  return Math.ceil(waterMl / 500) * 500;
}
