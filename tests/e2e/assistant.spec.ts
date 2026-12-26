// The chatbot admin pages in a real browser. The public site has no chat bubble.
// Run against a local server on the local development database (npm run db:dev).
import { expect, test } from '@playwright/test'

test('the AI Chatbot admin pages open for the public demo, read-only where they must be', async ({ page }) => {
  for (const [path, heading] of [
    ['/admin/assistant', 'AI чатбот'],
    ['/admin/assistant/conversations', 'Яриа'],
    ['/admin/assistant/inquiries', 'Харилцагчийн асуулт'],
    ['/admin/assistant/handover', 'Ажилтанд шилжүүлэх'],
    ['/admin/assistant/knowledge', 'Мэдлэг'],
    ['/admin/assistant/settings', 'Чатботын тохиргоо'],
    ['/admin/assistant/analytics', 'Шинжилгээ'],
    ['/admin/assistant/usage', 'AI хэрэглээ, зардал'],
    ['/admin/assistant/activity', 'Үйл явдлын түүх'],
    ['/admin/assistant/problems', 'Асуудал, алдаа'],
    ['/admin/assistant/try', 'Чатбот турших'],
  ]) {
    await page.goto(path)
    await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible()
  }
  await page.goto('/admin/assistant/settings')
  await expect(page.getByText('Жишээ админд тохиргоог зөвхөн харна.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Хадгалах' })).toHaveCount(0)
  await page.goto('/admin/assistant/try')
  await page.getByLabel('Туршилтын асуулт').fill('har hoodie L razmer bga yu')
  await page.getByRole('button', { name: 'Илгээх' }).click()
  await expect(page.getByText(/Хар \/ L/).first()).toBeVisible({ timeout: 20_000 })
})
