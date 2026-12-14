import { expect, test } from 'claude-code/testing'

const BAND = {
  plugin: 'usage-band',
  component: 'AbovePrompt',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 3,
    bodyColumns: 120,
    scroll: { offset: 0, bodyRows: 3 },
    view: {},
  },
} as const

const FILE = '/data/usage-band/latest.json'
const NOW = Date.parse('2026-12-14T12:00:00.000Z')

const norm = (p: string) => p.replace(/\\/g, '/').replace(/^[A-Za-z]:/, '')

// A shared reading of 64% whose window resets `msLeft` from NOW (negative: already passed).
function engine(on: any, limits: { kind: string; percentUsed: number; msLeft: number }[]) {
  const reading = {
    limits: limits.map(l => ({
      kind: l.kind,
      percentUsed: l.percentUsed,
      resetsAt: new Date(NOW + l.msLeft).toISOString(),
    })),
    at: NOW - 60_000,
  }
  const files = new Map([[FILE, JSON.stringify(reading)]])
  on('process.hookEnv', () => ({ value: { CLAUDE_PLUGIN_DATA: '/data/usage-band' } }))
  on('fs.read', (_: unknown, e: { path: string }) => {
    const text = files.get(norm(e.path))
    if (text === undefined) throw new Error('ENOENT')
    return { value: text }
  })
  on('fs.write', (_: unknown, e: { path: string; text: string }) => {
    files.set(norm(e.path), e.text)
    return { value: undefined }
  })
  on('clock.now', () => ({ value: NOW }))
  on('clock.every', () => ({ value: undefined }))
  on('session.usage', () => ({ value: { startedAt: 0, context: { window: 200_000 }, rateLimits: [] } }))
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
}

async function band($: any) {
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  const percent = (await ui.find({ type: 'Text', text: /%$/ }))?.text
  const reset = (await ui.find({ type: 'Text', text: /초기화$/ }))?.text
  await ui.unmount()
  return { percent, reset }
}

test('초기화 1초 전에는 이전 사용량과 "1분 미만"을 보여준다', async ($, on) => {
  engine(on, [{ kind: 'five_hour', percentUsed: 64, msLeft: 1_000 }])
  expect(await band($)).toEqual({ percent: '64%', reset: '1분 미만 후 초기화' })
})

test('남은 시간이 59초면 "1분 미만"으로 보여준다', async ($, on) => {
  engine(on, [{ kind: 'five_hour', percentUsed: 64, msLeft: 59_000 }])
  expect((await band($)).reset).toBe('1분 미만 후 초기화')
})

test('남은 시간이 정확히 1분이면 "1분"으로 보여준다', async ($, on) => {
  engine(on, [{ kind: 'five_hour', percentUsed: 64, msLeft: 60_000 }])
  expect((await band($)).reset).toBe('1분 후 초기화')
})

test('남은 시간은 올림해서 실제보다 짧게 보이지 않는다', async ($, on) => {
  engine(on, [{ kind: 'five_hour', percentUsed: 64, msLeft: 90_000 }])
  expect((await band($)).reset).toBe('2분 후 초기화')
})

test('초기화 시각 정각에는 0%로 바꾸고 초기화 문구를 숨긴다', async ($, on) => {
  engine(on, [{ kind: 'five_hour', percentUsed: 64, msLeft: 0 }])
  expect(await band($)).toEqual({ percent: '0%', reset: undefined })
})

test('초기화 1초 후에도 0%이고 초기화 문구가 없다', async ($, on) => {
  engine(on, [{ kind: 'five_hour', percentUsed: 95, msLeft: -1_000 }])
  expect(await band($)).toEqual({ percent: '0%', reset: undefined })
})

test('초기화된 한도만 0%가 되고 다른 한도는 그대로다', async ($, on) => {
  engine(on, [
    { kind: 'five_hour', percentUsed: 80, msLeft: -5_000 },
    { kind: 'seven_day', percentUsed: 51, msLeft: 2 * 86_400_000 + 4 * 3_600_000 },
  ])
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  const reset = await ui.find({ type: 'Text', text: /^0%$/ })
  const weekly = await ui.find({ type: 'Text', text: /^51%$/ })
  const weeklyReset = await ui.find({ type: 'Text', text: /초기화$/ })
  await ui.unmount()
  expect(reset?.text).toBe('0%')
  expect(weekly?.text).toBe('51%')
  expect(weeklyReset?.text).toBe('2일 4시간 후 초기화')
})
