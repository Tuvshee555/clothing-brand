// The answer door through the real handler and catalogue, with a stub door (no paid call).
import { createServer } from 'node:http'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { createTestDb, type TestDb } from './helpers'
import { lastMeta, startChat } from './chat-helpers'

let db: TestDb
let cleanup: () => Promise<void>
const asked: string[] = []
const door = createServer((req, res) => {
  let body = ''
  req.on('data', (c) => (body += c))
  req.on('end', () => {
    asked.push((JSON.parse(body) as { text: string }).text)
    res.end(JSON.stringify({ text: 'Хаалганы хариу', items: [] }))
  })
})
beforeAll(async () => {
  delete process.env.OPENAI_API_KEY
  await new Promise<void>((done) => door.listen(0, '127.0.0.1', done))
  process.env.SAMPLE_ANSWER_URL = `http://127.0.0.1:${(door.address() as { port: number }).port}`
  ;({ db, cleanup } = await createTestDb())
})
afterAll(async () => {
  delete process.env.SAMPLE_ANSWER_URL
  door.close()
  await cleanup()
})

it.each(['naiz ohindoo 150 myangad beleg avmaar bn ter ni noos umsdeggui yu avah ve', '170sm 70kg hun yamar razmer umsuh ve hoodie, ugaahad agshih uu'])('«%s» reaches the door', async (text) => {
  const chat = startChat(db)
  const reply = await chat.say(text)
  const meta = await lastMeta(db, chat.conversationId!)
  expect(asked, `${reply?.text} ${JSON.stringify(meta.events)}`).toContain(text)
  expect(reply?.text).toBe('Хаалганы хариу')
})
