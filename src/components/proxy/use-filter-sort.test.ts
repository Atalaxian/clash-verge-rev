import { afterEach, expect, test, vi } from 'vitest'

import type { TrafficProbe } from '@/services/bindings'
import delayManager from '@/services/delay'
import trafficManager, { type TrafficUpdate } from '@/services/traffic'

import {
  defaultSortType,
  effectiveSortType,
  filterSort,
  nextSortType,
  sortTypesForMode,
} from './use-filter-sort'
import type { ResolvedMemberOccurrence } from './use-render-list'

const node = (
  memberIndex: number,
  delay: number,
  name = `${memberIndex}`,
  type = 'hysteria2',
) =>
  ({
    memberIndex,
    member: {
      kind: 'node',
      ref: { kind: 'node', name, recordId: `${memberIndex}` },
      node: {
        type,
        history: [{ delay }],
        source: { kind: 'provider', providerName: `${memberIndex}` },
      },
    },
  }) as ResolvedMemberOccurrence

const probe = (verdict: TrafficProbe['verdict'], mbps: number | null) => ({
  probe: {
    verdict,
    bytes: 0,
    elapsed_ms: 0,
    mbps,
    mb: 0,
    seconds: 0,
    detail: null,
    direct_route: false,
  },
  updatedAt: 1000,
})

const names = (list: ResolvedMemberOccurrence[]) =>
  list.map(({ member }) => member.ref.name)

afterEach(() => vi.restoreAllMocks())

test('ranks every node that answered above timeout and error nodes', () => {
  vi.spyOn(Date, 'now').mockReturnValue(1000)
  const group = 'tiers'
  const values: Array<[string, number, string?]> = [
    ['error', 1e6],
    ['timeout-2', 10000],
    ['untested', -1],
    ['timeout-1', 0],
    ['answer', 30],
    ['DIRECT', 1, 'direct'],
  ]
  const list = values.map(([name, delay, type], i) => {
    delayManager.setDelay(name, group, delay)
    return node(i, delay, name, type ?? 'hysteria2')
  })

  expect(names(filterSort(list, group, '', 1))).toEqual([
    'answer',
    'untested',
    'timeout-1',
    'timeout-2',
    'error',
    'DIRECT',
  ])
})

test('ranks measured nodes, then queued nodes ahead of failures', () => {
  vi.spyOn(Date, 'now').mockReturnValue(1000)
  const group = 'traffic-tiers'
  const values: Array<[string, number, TrafficUpdate | undefined, string?]> = [
    ['error', 1e6, probe('alive', 30)],
    ['blocked', 30, probe('blocked', null)],
    ['timeout', 0, probe('alive', 20)],
    ['fast', 120, probe('alive', 40)],
    ['slow', 20, probe('alive', 5)],
    ['weak', 60, probe('alive', 0.6)],
    ['queued', 40, undefined],
    ['pending', -1, undefined],
    ['DIRECT', 1, probe('alive', 99), 'direct'],
    ['REJECT', 2, probe('blocked', null), 'reject'],
  ]
  const results = new Map(values.map(([name, , traffic]) => [name, traffic]))
  const list = values.map(([name, delay, , type], i) => {
    delayManager.setDelay(name, group, delay)
    return node(i, delay, name, type ?? 'hysteria2')
  })
  vi.spyOn(trafficManager, 'getTraffic').mockImplementation((name) =>
    results.get(name),
  )

  const expected = [
    'fast',
    'slow',
    'weak',
    'queued',
    'blocked',
    'pending',
    'timeout',
    'error',
    'DIRECT',
    'REJECT',
  ]
  expect(names(filterSort(list, group, '', 3))).toEqual(expected)
  // The composite sort demotes the 120 ms node for its borderline ping and the
  // 0.6 Mb/s node for its throughput.
  expect(names(filterSort(list, group, '', 4))).toEqual([
    'slow',
    'fast',
    'weak',
    'queued',
    'blocked',
    'pending',
    'timeout',
    'error',
    'DIRECT',
    'REJECT',
  ])
  // The ping sort ignores throughput, so the weak node ranks on its delay alone.
  expect(names(filterSort(list, group, '', 1))).toEqual([
    'slow',
    'blocked',
    'queued',
    'weak',
    'fast',
    'pending',
    'timeout',
    'error',
    'DIRECT',
    'REJECT',
  ])
})

test('applies the mode default sort and falls back to it when the mode hides one', () => {
  expect(sortTypesForMode('delay')).toEqual([0, 1, 2])
  expect(sortTypesForMode('speed')).toEqual([0, 3, 2])
  expect(sortTypesForMode('delay-speed')).toEqual([0, 1, 2, 3, 4])
  expect(defaultSortType('delay')).toBe(1)
  expect(defaultSortType('speed')).toBe(3)
  expect(defaultSortType('delay-speed')).toBe(4)
  expect(effectiveSortType('delay', undefined)).toBe(1)
  expect(effectiveSortType('speed', undefined)).toBe(3)
  expect(effectiveSortType('delay-speed', undefined)).toBe(4)
  expect(effectiveSortType('speed', 1)).toBe(3)
  expect(effectiveSortType('delay', 3)).toBe(1)
  expect(effectiveSortType('delay', 1)).toBe(1)
  expect(nextSortType('delay', 1)).toBe(2)
  expect(nextSortType('delay', 3)).toBe(2)
  expect(nextSortType('speed', 0)).toBe(3)
  expect(nextSortType('delay-speed', 4)).toBe(0)
})

test('reads each occurrence once and keeps cached values on the next call', () => {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(1000)
  const list = [
    node(0, 50),
    node(1, 15, 'same'),
    node(2, 5, 'same'),
    node(3, 25),
  ]
  const cachedOrder = [list[0], list[2], list[1], list[3]]
  delayManager.setDelay('0', 'expiry', 1)
  const get = vi.spyOn(delayManager, 'getDelayFix')
  expect(filterSort(list, 'expiry', '', 1)).toEqual(cachedOrder)
  expect(get).toHaveBeenCalledTimes(list.length)
  list.forEach((item, i) => expect(get.mock.calls[i][0]).toBe(item.member))
  clock.mockReturnValue(1001 + 30 * 60 * 1000)
  expect(filterSort(list, 'expiry', '', 1)).toEqual(cachedOrder)
  delayManager.setDelay('0', 'expiry', 2)
  expect(filterSort(list, 'expiry', '', 1)).toEqual(cachedOrder)
  get.mockClear()
  filterSort([], 'expiry', '', 1)
  filterSort([list[0]], 'expiry', '', 1)
  expect(filterSort(list, 'expiry', '', 0)).toBe(list)
  filterSort(list, 'expiry', '', 2)
  expect(get).not.toHaveBeenCalled()
})

test('demotes borderline pings and throughput on the composite sort', () => {
  const group = 'penalties'
  const values: Array<[string, number, number]> = [
    ['clean', 30, 50],
    ['delay-moderate', 150, 50],
    ['speed-moderate', 40, 1.5],
    ['delay-strong', 250, 50],
    ['speed-strong', 50, 0.5],
  ]
  const results = new Map(
    values.map(([name, , mbps]) => [name, probe('alive', mbps)]),
  )
  const list = values.map(([name, delay], i) => {
    delayManager.setDelay(name, group, delay)
    return node(i, delay, name)
  })
  vi.spyOn(trafficManager, 'getTraffic').mockImplementation((name) =>
    results.get(name),
  )

  expect(names(filterSort(list, group, '', 4))).toEqual([
    'clean',
    'delay-moderate',
    'speed-moderate',
    'delay-strong',
    'speed-strong',
  ])
  // Neither axis alone carries the penalty: a slow ping still ranks on its ping.
  expect(names(filterSort(list, group, '', 1))).toEqual([
    'clean',
    'speed-moderate',
    'speed-strong',
    'delay-moderate',
    'delay-strong',
  ])
  expect(names(filterSort(list, group, '', 3))).toEqual([
    'clean',
    'delay-moderate',
    'delay-strong',
    'speed-moderate',
    'speed-strong',
  ])
})

test('treats an unfinished core test as untested instead of an error', () => {
  const group = 'history'
  const list = [node(0, 0, 'core-failed'), node(1, 1e6, 'errored')]
  expect(names(filterSort(list, group, '', 1))).toEqual([
    'core-failed',
    'errored',
  ])
})
