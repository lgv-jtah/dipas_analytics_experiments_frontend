// Tests for the VotesStance page wiring added for the per-contribution cards:
// on mount it loads the overview AND the contribution titles in parallel, builds
// a makeTitle map keyed by String(id), routes to a contribution on @select, and
// keeps working when the contributions request fails (titles just stay empty).
// The API, the router and the language composable are mocked; the heavy children
// (summary, scatter, overview, the cards section itself) are stubbed.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'

import VotesStance from '../VotesStance.vue'
import {
  getVotesStanceSnapshotInfo,
  getVotesStanceOverview,
  getContributions,
} from '../../services/api.js'
import { makeTitle } from '../../i18n/votesStanceExtra.js'

// Router push spy + a place to capture the onBeforeRouteLeave guard the page
// registers, both hoisted so the vi.mock factory can close over them.
const { push, leaveGuards } = vi.hoisted(() => ({ push: vi.fn(), leaveGuards: [] }))
vi.mock('vue-router', () => ({
  useRouter: () => ({ push }),
  onBeforeRouteLeave: (fn) => {
    leaveGuards.push(fn)
  },
}))

vi.mock('../../services/api.js', () => ({
  getVotesStanceSnapshotInfo: vi.fn(),
  getVotesStanceOverview: vi.fn(),
  getContributions: vi.fn(),
}))

// Resolve every id to a valid URL so the table's external-link atom renders
// deterministically, independent of the shipped id -> URL map.
vi.mock('../../utils/contributionLink.js', () => ({
  getContributionLink: (id) => `https://sub.beteiligung.hamburg/#/contribution/${id}`,
}))

// Pin English and hand the page the real string set so its template renders. The
// refs must be real so the template auto-unwraps `t.tableHelp.title` etc.
vi.mock('../../composables/useVotesStanceLang.js', async () => {
  const { ref, computed } = await vi.importActual('vue')
  const actual = await vi.importActual('../../i18n/votesStance.js')
  const lang = ref('en')
  const strings = computed(() => actual.getVotesStanceStrings('en'))
  return { useVotesStanceStrings: () => ({ lang, strings }) }
})

// A functional stub for the cards section: it exposes rows/titles and emits a
// select with the first row's id so the page's routing can be exercised.
const CardsStub = {
  name: 'ContributionCardsSection',
  // `sort` is bound via v-model:sort from the page, so capturing it here lets the
  // restore tests assert the mirrored card-sort value.
  props: ['rows', 'titles', 'sort'],
  emits: ['select', 'update:sort'],
  template:
    '<button class="cards" @click="$emit(\'select\', rows[0].contribution_id)"></button>',
}

// The summary and key-message-overview blocks fetch their own data and emit
// 'loaded' when that settles; the page waits for both before restoring scroll.
// The default stubs emit on mount so the restore completes within flushPromises;
// the "manual" variants never auto-emit, so a test can control the timing (or
// withhold the signal to exercise the timeout fallback).
const SummaryStub = {
  name: 'VotesStanceSummary',
  emits: ['loaded'],
  mounted() {
    this.$emit('loaded')
  },
  template: '<div class="summary-stub"></div>',
}
const KmStub = {
  name: 'KeyMessageOverview',
  emits: ['loaded'],
  mounted() {
    this.$emit('loaded')
  },
  template: '<div class="km-stub"></div>',
}
const SummaryStubManual = {
  name: 'VotesStanceSummary',
  emits: ['loaded'],
  template: '<div class="summary-stub"></div>',
}
const KmStubManual = {
  name: 'KeyMessageOverview',
  emits: ['loaded'],
  template: '<div class="km-stub"></div>',
}

const stubs = {
  AppShell: { template: '<div><slot /></div>' },
  HhCard: { template: '<div><slot /></div>' },
  HhText: { template: '<span><slot /></span>' },
  PageHeader: true,
  LanguageToggle: true,
  StanceScatter: true,
  VotesStanceSummary: SummaryStub,
  KeyMessageOverview: KmStub,
  ContributionCardsSection: CardsStub,
}

// Stubs whose summary/KM blocks do NOT auto-emit 'loaded', for timing control.
const manualStubs = {
  ...stubs,
  VotesStanceSummary: SummaryStubManual,
  KeyMessageOverview: KmStubManual,
}

const overviewRows = [
  {
    contribution_id: 22159,
    thumbs_up_share: 0.9264,
    comment_favor_share: 0.3333,
    n_comments: 4,
    votes_pro: 63,
    votes_contra: 5,
    counts: { favor: 1, against: 2, neutral: 1, mixed: 0 },
  },
  {
    contribution_id: 83,
    thumbs_up_share: 0.7777,
    comment_favor_share: 1.0,
    n_comments: 7,
    votes_pro: 7,
    votes_contra: 2,
    counts: { favor: 7, against: 0, neutral: 0, mixed: 0 },
  },
]

const contributionList = [
  { contribution_id: 83, contribution_content: '  Ein neuer   Spielplatz\nfür alle  ' },
  { contribution_id: 22159, contribution_content: 'Mehr Sitzbänke entlang des Weges' },
]

async function mountPage() {
  const wrapper = mount(VotesStance, { global: { stubs } })
  await flushPromises()
  await wrapper.vm.$nextTick()
  return wrapper
}

beforeEach(() => {
  vi.clearAllMocks()
  // Each mount registers a fresh leave guard; start from an empty list.
  leaveGuards.length = 0
  sessionStorage.clear()
  // Deterministic, resettable scroll position for the save/restore tests.
  Object.defineProperty(window, 'scrollY', { value: 0, configurable: true })
  getVotesStanceSnapshotInfo.mockResolvedValue({ snapshot_utc: '2024-01-01', note: '' })
  getVotesStanceOverview.mockResolvedValue(overviewRows)
  getContributions.mockResolvedValue(contributionList)
})

// Invoke the most recently registered onBeforeRouteLeave guard as the router would.
function triggerLeave(to) {
  leaveGuards[leaveGuards.length - 1](to, {}, () => {})
}

// Index of the active (sorted) table-header column, or -1 if none is active.
function activeThIndex(wrapper) {
  return wrapper.findAll('th').findIndex((th) => th.classes().includes('vs-th--active'))
}

describe('VotesStance per-contribution cards wiring', () => {
  it('loads the overview and the contribution titles on mount', async () => {
    await mountPage()
    expect(getVotesStanceOverview).toHaveBeenCalledTimes(1)
    expect(getContributions).toHaveBeenCalledTimes(1)
  })

  it('builds the title map keyed by String(id) via makeTitle', async () => {
    const wrapper = await mountPage()
    const cards = wrapper.findComponent(CardsStub)
    const titles = cards.props('titles')
    // Whitespace is collapsed by makeTitle, and keys are strings.
    expect(titles['83']).toBe(makeTitle('  Ein neuer   Spielplatz\nfür alle  '))
    expect(titles['83']).toBe('Ein neuer Spielplatz für alle')
    expect(titles['22159']).toBe('Mehr Sitzbänke entlang des Weges')
    // The cards receive the full overview row set.
    expect(cards.props('rows')).toHaveLength(2)
  })

  it('routes to the contribution detail page on select, tagged from votes-stance', async () => {
    const wrapper = await mountPage()
    await wrapper.find('.cards').trigger('click')
    expect(push).toHaveBeenCalledWith({
      name: 'contribution-detail',
      params: { id: 22159 },
      query: { from: 'votes-stance' },
    })
  })

  it('keeps working when the contributions request fails (empty titles)', async () => {
    getContributions.mockRejectedValue(new Error('boom'))
    const wrapper = await mountPage()
    const cards = wrapper.findComponent(CardsStub)
    // Page did not error out: the cards still render.
    expect(cards.exists()).toBe(true)
    expect(cards.props('titles')).toEqual({})
    expect(cards.props('rows')).toHaveLength(2)
  })

  it('renders an original-contribution link in each table id cell', async () => {
    const wrapper = await mountPage()
    const links = wrapper.findAll('.vs-id-cell a.contribution-link')
    // One row per overview entry.
    expect(links).toHaveLength(overviewRows.length)
    // English default label (the page passes t.openOriginal in English).
    expect(links[0].attributes('aria-label')).toBe(
      'Open the original contribution on beteiligung.hamburg'
    )
    const hrefs = links.map((l) => l.attributes('href'))
    expect(hrefs.some((h) => h.includes('/contribution/22159'))).toBe(true)
    expect(hrefs.some((h) => h.includes('/contribution/83'))).toBe(true)
  })
})

const RETURN_KEY = 'votesStance.returnState'

describe('VotesStance return-position restore', () => {
  it('saves scroll + sort when leaving to a contribution detail', async () => {
    await mountPage()
    Object.defineProperty(window, 'scrollY', { value: 123, configurable: true })
    triggerLeave({ name: 'contribution-detail' })
    const saved = JSON.parse(sessionStorage.getItem(RETURN_KEY))
    expect(saved).toEqual({
      scrollY: 123,
      cardSort: 'gap',
      tableSortKey: 'contribution_id',
      tableSortDir: 'asc',
    })
  })

  it('does not save when leaving to any other route', async () => {
    await mountPage()
    triggerLeave({ name: 'contribution-list' })
    expect(sessionStorage.getItem(RETURN_KEY)).toBeNull()
  })

  it('restores sort + scroll from a saved snapshot and clears the key', async () => {
    sessionStorage.setItem(
      RETURN_KEY,
      JSON.stringify({
        scrollY: 250,
        cardSort: 'thumbs',
        tableSortKey: 'n_comments',
        tableSortDir: 'desc',
      })
    )
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    const wrapper = await mountPage()
    // Card sort mirrored into the (v-model:sort) cards section.
    expect(wrapper.findComponent(CardsStub).props('sort')).toBe('thumbs')
    // Table sort applied: n_comments is the 5th column (index 4), descending.
    expect(activeThIndex(wrapper)).toBe(4)
    expect(wrapper.find('th.vs-th--active').text()).toContain('▼')
    // Scroll restored once the data rendered.
    expect(scrollTo).toHaveBeenCalledWith(0, 250)
    // Restore-once: the key is consumed.
    expect(sessionStorage.getItem(RETURN_KEY)).toBeNull()
    scrollTo.mockRestore()
  })

  it('ignores a non-JSON saved snapshot and keeps defaults', async () => {
    sessionStorage.setItem(RETURN_KEY, 'not-json{{{')
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    const wrapper = await mountPage()
    expect(wrapper.findComponent(CardsStub).props('sort')).toBe('gap')
    expect(activeThIndex(wrapper)).toBe(0)
    expect(scrollTo).not.toHaveBeenCalled()
    expect(sessionStorage.getItem(RETURN_KEY)).toBeNull()
    scrollTo.mockRestore()
  })

  it('ignores unknown sort values and a non-finite scrollY', async () => {
    sessionStorage.setItem(
      RETURN_KEY,
      JSON.stringify({
        scrollY: 'lots',
        cardSort: 'bogus',
        tableSortKey: 'evil',
        tableSortDir: 'sideways',
      })
    )
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    const wrapper = await mountPage()
    expect(wrapper.findComponent(CardsStub).props('sort')).toBe('gap')
    expect(activeThIndex(wrapper)).toBe(0)
    expect(scrollTo).not.toHaveBeenCalled()
    scrollTo.mockRestore()
  })

  it('does not scroll when there is no saved snapshot', async () => {
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    await mountPage()
    expect(scrollTo).not.toHaveBeenCalled()
    scrollTo.mockRestore()
  })

  it('survives sessionStorage throwing on read, write and remove', async () => {
    const getItem = vi
      .spyOn(Storage.prototype, 'getItem')
      .mockImplementation(() => {
        throw new Error('blocked')
      })
    const setItem = vi
      .spyOn(Storage.prototype, 'setItem')
      .mockImplementation(() => {
        throw new Error('blocked')
      })
    const removeItem = vi
      .spyOn(Storage.prototype, 'removeItem')
      .mockImplementation(() => {
        throw new Error('blocked')
      })
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})

    const wrapper = await mountPage()
    // The page still renders normally despite storage being unavailable.
    expect(wrapper.findComponent(CardsStub).exists()).toBe(true)
    expect(scrollTo).not.toHaveBeenCalled()
    // Leaving to a detail page must not throw even though the write fails.
    expect(() => triggerLeave({ name: 'contribution-detail' })).not.toThrow()

    getItem.mockRestore()
    setItem.mockRestore()
    removeItem.mockRestore()
    scrollTo.mockRestore()
  })

  it('waits for the summary and key-message blocks (which render above the table) before restoring scroll', async () => {
    sessionStorage.setItem(
      RETURN_KEY,
      JSON.stringify({
        scrollY: 200,
        cardSort: 'gap',
        tableSortKey: 'contribution_id',
        tableSortDir: 'asc',
      })
    )
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    // Summary/KM stubs that do not auto-emit: this page's own loads settle first.
    const wrapper = mount(VotesStance, { global: { stubs: manualStubs } })
    await flushPromises()
    await wrapper.vm.$nextTick()
    // Page's own data is ready, but neither block above the table has settled yet.
    expect(scrollTo).not.toHaveBeenCalled()

    // Only the summary has settled -> still waiting on the key-message overview.
    wrapper.findComponent({ name: 'VotesStanceSummary' }).vm.$emit('loaded')
    await flushPromises()
    expect(scrollTo).not.toHaveBeenCalled()

    // Both blocks settled -> the page has its full height, so scroll is restored.
    wrapper.findComponent({ name: 'KeyMessageOverview' }).vm.$emit('loaded')
    await flushPromises()
    await wrapper.vm.$nextTick()
    expect(scrollTo).toHaveBeenCalledWith(0, 200)
    scrollTo.mockRestore()
  })

  it('restores scroll via the timeout fallback when a block never settles', async () => {
    vi.useFakeTimers()
    try {
      sessionStorage.setItem(
        RETURN_KEY,
        JSON.stringify({
          scrollY: 300,
          cardSort: 'gap',
          tableSortKey: 'contribution_id',
          tableSortDir: 'asc',
        })
      )
      const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
      // Neither block ever emits 'loaded'.
      mount(VotesStance, { global: { stubs: manualStubs } })
      // Let the page's own async loads resolve, without firing the timeout yet.
      await vi.advanceTimersByTimeAsync(0)
      expect(scrollTo).not.toHaveBeenCalled()
      // Advance past the restore timeout: the hung blocks are given up on.
      await vi.advanceTimersByTimeAsync(3000)
      expect(scrollTo).toHaveBeenCalledWith(0, 300)
      scrollTo.mockRestore()
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not scroll (and clears its timer) when the page is left before the wait settles', async () => {
    vi.useFakeTimers()
    try {
      sessionStorage.setItem(
        RETURN_KEY,
        JSON.stringify({
          scrollY: 400,
          cardSort: 'gap',
          tableSortKey: 'contribution_id',
          tableSortDir: 'asc',
        })
      )
      const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
      // Blocks never settle, so the restore is still waiting on the timeout.
      const wrapper = mount(VotesStance, { global: { stubs: manualStubs } })
      // Page's own loads resolve and the restore timer gets scheduled (not fired).
      await vi.advanceTimersByTimeAsync(0)
      expect(vi.getTimerCount()).toBe(1)
      expect(scrollTo).not.toHaveBeenCalled()

      // User leaves the page before the wait settles.
      wrapper.unmount()
      // The pending restore timeout is cleared on teardown (no leak).
      expect(vi.getTimerCount()).toBe(0)

      // Even past the timeout, and even if a late 'loaded' arrived, nothing scrolls
      // the now-unmounted page.
      await vi.advanceTimersByTimeAsync(3000)
      expect(scrollTo).not.toHaveBeenCalled()
      scrollTo.mockRestore()
    } finally {
      vi.useRealTimers()
    }
  })
})
