import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'

import { renderSync, Text } from '@hermes/ink'
import React from 'react'
import stripAnsi from 'strip-ansi'
import { expect, it } from 'vitest'

import { mdInlineRows } from '../components/markdown.js'
import { ClarifyPrompt } from '../components/prompts.js'
import { DEFAULT_THEME } from '../theme.js'

// Minimal raw-mode TTY stdin: the prompt's useInput needs setRawMode to mount.
class FakeInput extends EventEmitter {
  isRaw = false
  isTTY = true
  readableLength = 0
  read = () => null
  ref = () => {}
  setEncoding = () => {}
  setRawMode = (enabled: boolean) => {
    this.isRaw = enabled
  }
  unref = () => {}
}

const raw = (node: React.ReactElement) => {
  const stdout = Object.assign(new PassThrough(), { columns: 100, isTTY: false, rows: 30 })
  const frames: string[] = []
  stdout.on('data', chunk => frames.push(chunk.toString()))

  const view = renderSync(node, {
    patchConsole: false,
    stdin: new FakeInput() as unknown as NodeJS.ReadStream,
    stdout: stdout as unknown as NodeJS.WriteStream
  })

  view.unmount()
  view.cleanup()

  return frames.join('')
}

const paint = (node: React.ReactElement) => stripAnsi(raw(node))

it('renders clarify questions and choices as Markdown, not literal markers', () => {
  const req = {
    questions: [
      {
        choices: ['**Rebase** onto `main`', 'Merge'],
        qid: 'q1',
        question: 'Which **branch strategy**\nfor `feature/x`?'
      }
    ],
    requestId: 'r1'
  }

  const out = paint(
    <ClarifyPrompt onCancel={() => {}} onQuestionAnswer={() => {}} req={req as never} t={DEFAULT_THEME} />
  )

  expect(out).toContain('Which branch strategy')
  expect(out).toContain('for feature/x?')
  expect(out).toContain('1. Rebase onto main')
  expect(out).not.toContain('**')
  expect(out).not.toContain('`')
})

it('keeps bold and links whole when the question wraps', () => {
  const words = 'alpha bravo charlie delta echo foxtrot golf hotel india juliett kilo lima'
  const url = 'https://docs.example.dev/' + 'deep/'.repeat(8) + 'page'
  const question = `**${words} ${words}** see ${url}, then [the long guide to ${words}](https://guide.example.dev/x)`

  const out = raw(
    <ClarifyPrompt
      cols={60}
      onCancel={() => {}}
      onQuestionAnswer={() => {}}
      req={{ questions: [{ choices: ['a', 'b'], qid: 'q1', question }], requestId: 'r1' } as never}
      t={DEFAULT_THEME}
    />
  )

  const text = stripAnsi(out)
  expect(text).not.toContain('**')
  expect(text).not.toContain('](')
  expect(text.replace(/\s+/g, '')).toContain(`${words}${words}see${url},thenthelongguideto${words}`.replace(/\s+/g, ''))
  // Every piece of a wrapped link opens the whole address (OSC 8 is ESC ] 8 ; params ; url BEL).
  // eslint-disable-next-line no-control-regex -- the assertion is about raw escape bytes
  const targets = new Set([...out.matchAll(/\u001b\]8;[^;]*;([^\u0007]+)\u0007/g)].map(m => m[1]))
  expect(targets).toEqual(new Set([url, 'https://guide.example.dev/x']))
})

it('wraps without losing or repeating a character', () => {
  const line = '- a **b `c` 日本語** _it_ 👩‍👩‍👧 caf\u0065\u0301 $\\alpha$ [x](https://e.dev/y) one<br>two  ~~gone~~ snake_case_name end'

  const whole = mdInlineRows(line, Infinity, DEFAULT_THEME).map(row => row.text).join('')

  for (let width = 4; width < 60; width++) {
    const rows = mdInlineRows(line, width, DEFAULT_THEME)
    expect(rows.map(row => row.text).join('')).toBe(whole)

    for (const row of rows) {
      // Ink paints the row and may repaint it on unmount: nothing but the row is on screen.
      const painted = paint(<Text>{row.node}</Text>)
      expect(painted).toContain(row.text.trimEnd())
      expect(painted.replaceAll(row.text.trimEnd(), '').trim()).toBe('')
    }
  }
})
