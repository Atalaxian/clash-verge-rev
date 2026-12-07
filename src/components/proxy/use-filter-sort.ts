import type { ProxyCheckMode } from '@/services/check-mode'
import delayManager from '@/services/delay'
import trafficManager, {
  BLOCKED_SPEED,
  speedSortValue,
  UNTESTED_SPEED,
} from '@/services/traffic'
import { memberDetails } from '@/types/proxy-view'
import {
  classifyDelay,
  compareByDelay,
  DEFAULT_DELAY_TIMEOUT,
} from '@/utils/delay'
import { compileStringMatcher } from '@/utils/search-matcher'

import type { ResolvedMemberOccurrence } from './use-render-list'

export type ProxySortType = 0 | 1 | 2 | 3 | 4

export type ProxySearchState = {
  matchCase?: boolean
  matchWholeWord?: boolean
  useRegularExpression?: boolean
}

export function filterSort(
  proxies: ResolvedMemberOccurrence[],
  groupName: string,
  filterText: string,
  sortType: ProxySortType,
  latencyTimeout?: number,
  searchState?: ProxySearchState,
) {
  const fp = filterProxies(proxies, groupName, filterText, searchState)
  const sp = sortProxies(fp, groupName, sortType, latencyTimeout)
  return sp
}

const regex1 = /delay([=<>])(\d+|timeout|error)/i
const regex2 = /type=(.*)/i

/// Both halves of the composite sort weigh the same.
const DELAY_SORT_WEIGHT = 0.5
const SPEED_SORT_WEIGHT = 0.5

/// Borderline answers cost points on top of the rank halves, so a node that only
/// answers marginally drops below the nodes that answer cleanly.
const DELAY_MODERATE_MS = 100
const DELAY_STRONG_MS = 200
const SPEED_MODERATE_MBPS = 2
const SPEED_STRONG_MBPS = 1

export const isDelayFilter = (filterText: string) =>
  regex1.test(filterText.trim())

/// Sorting on an axis no run measures would order nodes by values nothing collects, so
/// each check mode offers only the sorts its own batch fills in.
const SORT_TYPES_BY_MODE: Record<ProxyCheckMode, readonly ProxySortType[]> = {
  delay: [0, 1, 2],
  speed: [0, 3, 2],
  'delay-speed': [0, 1, 2, 3, 4],
}

export const sortTypesForMode = (
  mode: ProxyCheckMode,
): readonly ProxySortType[] => SORT_TYPES_BY_MODE[mode]

/// A stored sort the current mode hides falls back to the default order.
export const effectiveSortType = (
  mode: ProxyCheckMode,
  sortType: ProxySortType,
): ProxySortType => (sortTypesForMode(mode).includes(sortType) ? sortType : 0)

/// The sort the button steps to, wrapping inside the allowed set for the mode.
export const nextSortType = (
  mode: ProxyCheckMode,
  sortType: ProxySortType,
): ProxySortType => {
  const allowed = sortTypesForMode(mode)
  const position = allowed.indexOf(effectiveSortType(mode, sortType))
  return allowed[(position + 1) % allowed.length]
}

function filterProxies(
  proxies: ResolvedMemberOccurrence[],
  groupName: string,
  filterText: string,
  searchState?: ProxySearchState,
) {
  const query = filterText.trim()
  if (!query) return proxies

  const res1 = regex1.exec(query)
  if (res1) {
    const symbol = res1[1]
    const symbol2 = res1[2].toLowerCase()
    const value =
      symbol2 === 'error' ? 1e5 : symbol2 === 'timeout' ? 3000 : +symbol2

    return proxies.filter(({ member }) => {
      const delay = delayManager.getDelayFix(member, groupName)

      if (delay < 0) return false
      if (symbol === '=' && symbol2 === 'error') return delay >= 1e5
      if (symbol === '=' && symbol2 === 'timeout')
        return delay < 1e5 && delay >= 3000
      if (symbol === '=') return delay == value
      if (symbol === '<') return delay <= value
      if (symbol === '>') return delay >= value
      return false
    })
  }

  const res2 = regex2.exec(query)
  if (res2) {
    const type = res2[1].toLowerCase()
    return proxies.filter(({ member }) =>
      (memberDetails(member)?.type ?? '').toLowerCase().includes(type),
    )
  }

  const {
    matchCase = false,
    matchWholeWord = false,
    useRegularExpression = false,
  } = searchState ?? {}
  const compiled = compileStringMatcher(query, {
    matchCase,
    matchWholeWord,
    useRegularExpression,
  })

  if (!compiled.isValid) return []
  return proxies.filter(({ member }) => compiled.matcher(member.ref.name))
}

/// A node ranks only where both of its measurements exist. Anything still queued for a
/// check, or that failed one, forms the fixed tail below, so a slow value can never sit
/// under a failure. Nodes that answer pings yet carry traffic below the shaping threshold
/// keep a tier of their own, just under the nodes that carry it.
const TIER_RANKED = 0
const TIER_SPEED_SHAPED = 1
const TIER_SPEED_QUEUE = 2
const TIER_SPEED_BLOCKED = 3
const TIER_DELAY_QUEUE = 4
const TIER_TIMEOUT = 5
const TIER_ERROR = 6
/// The core's built-in endpoints answer any ping and carry no node traffic, so they sit
/// after every real node instead of in front of it.
const TIER_ENDPOINT = 7

const isEndpoint = (member: ResolvedMemberOccurrence['member']) => {
  const type = memberDetails(member)?.type.toLowerCase()
  return type === 'direct' || type === 'reject'
}

function sortProxies(
  proxies: ResolvedMemberOccurrence[],
  groupName: string,
  sortType: ProxySortType,
  latencyTimeout?: number,
) {
  if (!proxies) return []
  if (sortType === 0) return proxies

  const effectiveTimeout =
    typeof latencyTimeout === 'number' && latencyTimeout > 0
      ? latencyTimeout
      : DEFAULT_DELAY_TIMEOUT

  if (sortType !== 2 && proxies.length > 1) {
    const delays = proxies.map((proxy) =>
      delayManager.getDelayFix(proxy.member, groupName),
    )
    const probes = proxies.map(
      (proxy) => trafficManager.getTraffic(proxy.member.ref.name)?.probe,
    )
    const speeds = probes.map(speedSortValue)
    const nameOf = (index: number) => proxies[index].member.ref.name
    const byName = (a: number, b: number) => nameOf(a).localeCompare(nameOf(b))
    const byDelayThenName = (a: number, b: number) =>
      compareByDelay(delays[a], delays[b], effectiveTimeout) || byName(a, b)

    const tiers: number[][] = Array.from(
      { length: TIER_ENDPOINT + 1 },
      () => [],
    )
    proxies.forEach((_, index) => {
      if (isEndpoint(proxies[index].member)) tiers[TIER_ENDPOINT].push(index)
      else {
        const state = classifyDelay(delays[index], effectiveTimeout)
        if (state === 'error') tiers[TIER_ERROR].push(index)
        else if (state === 'timeout') tiers[TIER_TIMEOUT].push(index)
        else if (state !== 'measured') tiers[TIER_DELAY_QUEUE].push(index)
        else if (sortType !== 1 && probes[index]?.verdict === 'shaped')
          tiers[TIER_SPEED_SHAPED].push(index)
        else if (sortType !== 1 && speeds[index] === BLOCKED_SPEED)
          tiers[TIER_SPEED_BLOCKED].push(index)
        else if (sortType !== 1 && speeds[index] === UNTESTED_SPEED)
          tiers[TIER_SPEED_QUEUE].push(index)
        else tiers[TIER_RANKED].push(index)
      }
    })

    const rankTier = (tier: number[]) => {
      if (tier.length === 0) return tier
      if (sortType === 1) return tier.sort(byDelayThenName)
      if (sortType === 3)
        return tier.sort((a, b) => speeds[b] - speeds[a] || byName(a, b))

      // Rank on each axis rather than mixing milliseconds with Mb/s, so the two halves
      // carry their configured weight no matter how the values are scaled.
      const byRank = (sorted: number[]) => {
        const ranks = new Map<number, number>()
        sorted.forEach((index, position) => {
          ranks.set(index, position)
        })
        return ranks
      }

      const delayRanks = byRank([...tier].sort(byDelayThenName))
      const speedRanks = byRank(
        [...tier].sort((a, b) => speeds[b] - speeds[a] || byName(a, b)),
      )
      // A strong penalty outweighs every rank in the tier, a moderate one half of it,
      // so penalties demote without erasing the rank order among penalized nodes.
      const demote = (hit: boolean, moderate: boolean) =>
        hit ? tier.length : moderate ? tier.length / 2 : 0
      const score = (index: number) =>
        DELAY_SORT_WEIGHT * (delayRanks.get(index) ?? 0) +
        SPEED_SORT_WEIGHT * (speedRanks.get(index) ?? 0) +
        demote(
          delays[index] >= DELAY_STRONG_MS,
          delays[index] >= DELAY_MODERATE_MS,
        ) +
        demote(
          speeds[index] <= SPEED_STRONG_MBPS,
          speeds[index] <= SPEED_MODERATE_MBPS,
        )

      return tier.sort((a, b) => score(a) - score(b) || byName(a, b))
    }

    const order = [
      ...rankTier(tiers[TIER_RANKED]),
      ...rankTier(tiers[TIER_SPEED_SHAPED]),
    ]

    const tail = tiers
      .slice(TIER_SPEED_QUEUE)
      .flatMap((tier) => tier.sort(byDelayThenName))
    return [...order, ...tail].map((index) => proxies[index])
  }

  const list = proxies.slice()
  list.sort((a, b) => a.member.ref.name.localeCompare(b.member.ref.name))

  return list
}
