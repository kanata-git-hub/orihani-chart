import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getRecipeWaterMl, recipeContainsDeerAntler } from '../src/recipeWater.ts';

test('daily and course water amounts match the supplied Excel examples', () => {
  const cases = [
    [1, 24.5, 2500, 3000],
    [7, 171.5, 4000, 4500],
    [15, 367.5, 6000, 6500],
    [30, 735, 9500, 10500],
  ];
  for (const [days, totalGrams, withoutAntler, withAntler] of cases) {
    assert.equal(getRecipeWaterMl(days, totalGrams, false), withoutAntler);
    assert.equal(getRecipeWaterMl(days, totalGrams, true), withAntler);
  }
});

test('500 mL boundaries stay inclusive and gram sum noise cannot increase the result', () => {
  assert.equal(getRecipeWaterMl(15, 349.999999, false), 5500);
  assert.equal(getRecipeWaterMl(15, 350, false), 5500);
  assert.equal(getRecipeWaterMl(15, 350.000001, false), 6000);
  const sum = Array.from({ length: 3500 }, () => 0.1).reduce((total, grams) => total + grams, 0);
  assert.equal(getRecipeWaterMl(15, sum, false), 5500);
  assert.equal(getRecipeWaterMl(15, 200, true), 6000);
});

test('antler is determined by positive final ingredients, including grade labels', () => {
  for (const name of ['녹용', ' 녹 용 ', '녹용(상대)', '녹용（분골）', '러시아 녹용']) {
    assert.equal(recipeContainsDeerAntler([{ name, dailyGrams: 5 }]), true, name);
  }
  for (const name of ['녹각', '녹각교', '감초']) {
    assert.equal(recipeContainsDeerAntler([{ name, dailyGrams: 5 }]), false, name);
  }
  assert.equal(recipeContainsDeerAntler([{ name: '녹용', dailyGrams: 0 }]), false);
  assert.equal(recipeContainsDeerAntler([]), false);
  const finalRecipe = [{ name: '감초', dailyGrams: 2 }, { name: '녹용', dailyGrams: 5 }];
  assert.equal(getRecipeWaterMl(15, 105, recipeContainsDeerAntler(finalRecipe)), 6000);
  const withoutAntler = finalRecipe.filter(herb => herb.name !== '녹용');
  assert.equal(getRecipeWaterMl(15, 30, recipeContainsDeerAntler(withoutAntler)), 5000);
});
