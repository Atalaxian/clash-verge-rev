import { afterEach, expect, test, vi } from 'vitest'

import type { ResolvedProxyMember } from '@/types/proxy-view'

import delayManager from './delay'

const node = (name: string): ResolvedProxyMember =>
  ({
    kind: 'node',
    ref: { kind: 'node', name, recordId: name },
    node: {
      type: 'hysteria2',
      source: { kind: 'provider', providerName: name },
    },
  }) as ResolvedProxyMember

afterEach(() => {
  delayManager.reset(['node'], 'Rule')
  delayManager.reset(['node'], 'GLOBAL')
})

test('the newer ping stands in every group, whichever group measured the node', () => {
  vi.spyOn(Date, 'now').mockReturnValue(1000)
  delayManager.setDelay('node', 'Rule', 0)
  vi.spyOn(Date, 'now').mockReturnValue(2000)
  delayManager.setDelay('node', 'GLOBAL', 40)

  expect(delayManager.getAnswer('node', 'Rule')?.delay).toBe(40)
  expect(delayManager.getDelayFix(node('node'), 'Rule')).toBe(40)
})
