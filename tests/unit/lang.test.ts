// Which language the assistant answers in: English for English, Mongolian for
// Cyrillic and for Mongolian typed in Latin letters, sticky between messages.
import { describe, expect, it } from 'vitest'
import { detectLang } from '@/lib/chat/lang'

describe('detectLang', () => {
  it('English questions are English', () => {
    for (const s of [
      'What colours does the cashmere sweater come in?',
      'Is size L available?',
      'How much is it?',
      'price?',
      'Hi, what do you sell?',
      'Hello, do you have the black hoodie in stock?',
      'talk to a person',
      'I want a human',
      'Which sizes are available?',
      'How many days is delivery?',
      'staff please',
      'agent',
    ]) expect(detectLang(s), s).toBe('en')
  })

  it('Mongolian in Cyrillic is Mongolian', () => {
    for (const s of ['Үнэ хэд вэ?', 'Хар hoodie L размер байгаа юу?', 'Сайн байна уу', 'Ажилтантай холбогдох']) expect(detectLang(s), s).toBe('mn')
    expect(detectLang('Үнэ хэд вэ?', 'en')).toBe('mn')
  })

  it('Mongolian in Latin letters stays Mongolian', () => {
    for (const s of ['une hed ve', 'bga yu', 'hed ve', 'Sn bnuu', 'har hoodie L razmer bga yu', 'hurgelt hed honog ve', 'ene tsamts hed ve', 'ajiltantai holbogdmoor bn', 'une?', 'bayrlalaa']) expect(detectLang(s), s).toBe('mn')
    expect(detectLang('une hed ve', 'en')).toBe('mn')
  })

  it('Latin-typed Mongolian is never English ("we"/"ve" is вэ)', () => {
    for (const s of ['haana we', 'ymar ungu bn we', 'hezee hurgeh we', 'order ogmoor bn', 'location haana bn', 'hello bnuu', 'size L baigaa yu', 'we', 'yaj zahialga ogoh ve']) {
      expect(detectLang(s), s).toBe('mn')
      expect(detectLang(s, 'en'), s).toBe('mn')
    }
  })

  it('a bare greeting or thanks keeps the conversation language', () => {
    for (const s of ['hi', 'Hello', 'thanks', 'ok', 'yes', 'hey']) {
      expect(detectLang(s), s).toBe('mn')
      expect(detectLang(s, 'mn'), s).toBe('mn')
      expect(detectLang(s, 'en'), s).toBe('en')
    }
  })

  it('a message with no signal keeps the conversation language', () => {
    for (const s of ['L', '2', 'Oversized hoodie', '👍']) {
      expect(detectLang(s, 'en'), s).toBe('en')
      expect(detectLang(s, 'mn'), s).toBe('mn')
    }
    expect(detectLang('L')).toBe('mn')
  })

  it('an English sentence around a Cyrillic product name is English', () => {
    expect(detectLang('Is the Оксфорд цамц in stock?')).toBe('en')
  })
})
