import { expect, PATTIE, startAsGuest, test } from './app';

// Every result says where it came from: the trained model or the keyword rules.

test('the snack page and a checked label name the trained model as the grade source @key', async ({ page }) => {
  await startAsGuest(page);
  await page.goto(`/snack/${PATTIE.code}`);
  await expect(page.getByRole('link', { name: 'Grade: Trained model' })).toBeVisible();
  await expect(page.getByText('Health grades: trained model. Moods: keyword rules + trained model.')).toBeVisible();
});

test('the mood journal says whether keyword rules or the model read the mood', async ({ page }) => {
  await startAsGuest(page);
  await page.goto('/journal');
  const ask = async (text: string) => {
    await page.getByLabel('How are you feeling today?').fill(text);
    await page.getByRole('button', { name: 'Suggest a snack' }).click();
    await expect(page.getByRole('heading', { name: /^You sound / })).toBeVisible();
  };
  // The model has no Tired class, so "tired" is always the keyword rules' call (models.py MOOD_WORDS).
  await ask('So tired after work today, I barely slept last night');
  await expect(page.getByRole('link', { name: 'Mood: Keyword rules' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Snack grade: Trained model' })).toBeVisible();

  await ask('What a wonderful afternoon with my friends, we laughed so much'); // no keyword: the model decides
  await expect(page.getByRole('link', { name: 'Mood: Trained model' })).toBeVisible();
  await page.getByRole('link', { name: 'Mood: Trained model' }).click();
  await expect(page).toHaveURL(/\/about$/);
});
