<!--
  VotesStance page: descriptive per-contribution comparison of the thumbs-up
  share among votes and the favor share among comment stances. Source selector
  (gold / live / model), a scatter and a sortable table. Clicking a scatter
  point or a table row opens that contribution's detail page. The page also
  carries plain-language explanations for a general audience (intro, source
  help, scatter hint, and a collapsible column legend); their wording lives in
  src/i18n/votesStance.js.
-->
<template>
  <AppShell>
    <PageHeader :title="t.pageTitle" icon="stance" :description="t.pageDescription" />

    <!-- DE/EN language switch, shared with the contribution-page panel -->
    <div class="vs-langbar">
      <LanguageToggle />
    </div>

    <!-- Plain-language introduction -->
    <HhCard variant="subtle" class="vs-intro">
      <HhText tag="p" variant="body">{{ t.pageIntro }}</HhText>
    </HhCard>

    <!-- Descriptive-only caveat + snapshot time -->
    <HhCard variant="subtle" class="vs-note">
      <HhText tag="p" variant="caption" color="secondary" class="vs-note__text">
        {{ displayNote }}
      </HhText>
      <HhText tag="p" variant="caption" color="secondary">
        {{ t.descriptiveNotePlain }}
      </HhText>
      <HhText v-if="snapshotUtc" tag="p" variant="caption" color="secondary">
        {{ t.snapshotPrefix }}: {{ snapshotUtc }}
      </HhText>
    </HhCard>

    <!-- Headline summary (gold only), over the shared contributions -->
    <VotesStanceSummary @loaded="onSummaryLoaded" />

    <!-- Per-contribution cards (the shared contributions from the backend): one
         thumbs bar + one comment-stance bar each -->
    <ContributionCardsSection
      v-if="!loading && !error"
      v-model:sort="cardSort"
      :rows="rows"
      :titles="titles"
      @select="goToContribution"
    />

    <!-- Most agreed-with / most rejected gold key messages -->
    <KeyMessageOverview @loaded="onKmLoaded" />

    <!-- States -->
    <div v-if="loading" class="vs-state">
      <HhText variant="body" color="secondary">{{ t.loading }}</HhText>
    </div>
    <div v-else-if="error" class="vs-state vs-state--error">
      <HhText variant="body" color="accent">{{ t.error }}</HhText>
    </div>

    <template v-else>
      <!-- Scatter -->
      <HhCard :title="t.scatterTitle" class="vs-scatter">
        <StanceScatter :rows="rows" :strings="t" @select="goToContribution" />
      </HhCard>

      <!-- Table -->
      <HhCard class="vs-table-card">
        <div class="vs-table-wrap">
          <table class="vs-table">
            <thead>
              <tr>
                <th
                  v-for="col in activeColumns"
                  :key="col.key"
                  :class="{ 'vs-th--active': sortKey === col.key }"
                  @click="setSort(col.key)"
                >
                  {{ col.label }}
                  <span v-if="sortKey === col.key" class="vs-th__arrow">
                    {{ sortDir === 'asc' ? '▲' : '▼' }}
                  </span>
                </th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="row in sortedRows"
                :key="row.contribution_id"
                class="vs-tr"
                @click="goToContribution(row.contribution_id)"
              >
                <td class="vs-id-cell">
                  <span>#{{ row.contribution_id }}</span>
                  <ContributionLink :contribution-id="row.contribution_id" :label="t.openOriginal" />
                </td>
                <td>{{ fmt(row.thumbs_up_share) }}</td>
                <td>{{ fmt(row.comment_favor_share) }}</td>
                <td>{{ fmtDiff(row) }}</td>
                <td>{{ row.n_comments }}</td>
                <td class="vs-counts">
                  {{ row.counts.favor }} / {{ row.counts.against }} /
                  {{ row.counts.neutral }} / {{ row.counts.mixed }}
                </td>
                <td v-if="source === 'live'" class="vs-counts">
                  {{ row.live_pairs_verified }} / {{ row.live_pairs_total }}
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <!-- Collapsible, plain-language legend explaining each table column -->
        <details class="vs-help">
          <summary class="vs-help__summary">{{ t.tableHelp.title }}</summary>
          <HhText tag="p" variant="caption" color="secondary">{{ t.tableHelp.contribution }}</HhText>
          <HhText tag="p" variant="caption" color="secondary">{{ t.tableHelp.thumbsUpShare }}</HhText>
          <HhText tag="p" variant="caption" color="secondary">{{ t.tableHelp.favorShare }}</HhText>
          <HhText tag="p" variant="caption" color="secondary">{{ t.tableHelp.difference }}</HhText>
          <HhText tag="p" variant="caption" color="secondary">{{ t.tableHelp.nComments }}</HhText>
          <HhText tag="p" variant="caption" color="secondary">{{ t.tableHelp.counts }}</HhText>
          <HhText tag="p" variant="caption" color="secondary">{{ t.tableHelp.na }}</HhText>
        </details>
      </HhCard>
    </template>
  </AppShell>
</template>

<script setup>
import { ref, computed, onMounted, onBeforeUnmount, watch, nextTick } from 'vue'
import { useRouter, onBeforeRouteLeave } from 'vue-router'
import AppShell from '../components/templates/AppShell.vue'
import PageHeader from '../components/molecules/PageHeader.vue'
import HhCard from '../components/molecules/HhCard.vue'
import HhText from '../components/atoms/HhText.vue'
import StanceScatter from '../components/molecules/StanceScatter.vue'
import LanguageToggle from '../components/molecules/LanguageToggle.vue'
import VotesStanceSummary from '../components/molecules/VotesStanceSummary.vue'
import KeyMessageOverview from '../components/molecules/KeyMessageOverview.vue'
import ContributionCardsSection from '../components/molecules/ContributionCardsSection.vue'
import ContributionLink from '../components/atoms/ContributionLink.vue'
import {
  getVotesStanceSnapshotInfo,
  getVotesStanceOverview,
  getContributions,
} from '../services/api.js'
import { formatShare } from '../i18n/votesStance.js'
import { makeTitle } from '../i18n/votesStanceExtra.js'
import { useVotesStanceStrings } from '../composables/useVotesStanceLang.js'

// `t` is a computed ref of the active-language strings: use t.value in <script>,
// while templates auto-unwrap it. `lang` drives the English-only backend note below.
const { lang, strings: t } = useVotesStanceStrings()
const router = useRouter()

const loading = ref(true)
const error = ref(false)
const rows = ref([])
// Short per-contribution titles, keyed by String(contribution_id). Populated from
// the /contributions list; a failure here leaves it empty (cards fall back to the
// id alone) and must NOT turn into a page-level error.
const titles = ref({})

// Hand labels only: source is pinned to 'gold' and never changes (the selectors
// were removed). model and evaluator stay inert placeholders so the live/model
// request paths below keep compiling without being reachable from the UI.
const source = ref('gold')
const model = ref('')
const evaluator = ref('')

const snapshotUtc = ref('')

const columns = computed(() => [
  { key: 'contribution_id', label: t.value.table.contribution },
  { key: 'thumbs_up_share', label: t.value.table.thumbsUpShare },
  { key: 'comment_favor_share', label: t.value.table.favorShare },
  { key: 'difference', label: t.value.table.difference },
  { key: 'n_comments', label: t.value.table.nComments },
  { key: 'counts', label: t.value.table.counts },
])

// The "Pairs verified" column only applies to the live source.
const activeColumns = computed(() =>
  source.value === 'live'
    ? [...columns.value, { key: 'live_pairs_verified', label: t.value.pairsVerified }]
    : columns.value
)

const sortKey = ref('contribution_id')
const sortDir = ref('asc')

// The per-contribution cards own their own sort control; we mirror it here (via
// v-model:sort) only so it can be saved and restored across a detail-page round
// trip. 'gap' is the cards section's own default.
const cardSort = ref('gap')

// --- Return-position restore (scoped to this page) ------------------------------
// When the user opens a contribution detail from here and comes back, native
// scroll restoration lands at the top because the page re-mounts and refetches.
// We save a small snapshot on the way out and replay it once the data is back.
// Everything is best-effort: a missing/blocked/corrupt store is simply ignored and
// the page behaves exactly as before.
const RETURN_KEY = 'votesStance.returnState'
// Upper bound on how long the scroll restore waits for the self-fetching blocks
// above the table (summary, key-message overview) before giving up, so a hung
// request can never block the restore.
const RESTORE_TIMEOUT_MS = 3000
const CARD_SORTS = ['gap', 'thumbs', 'id']
const TABLE_SORT_KEYS = [
  'contribution_id',
  'thumbs_up_share',
  'comment_favor_share',
  'difference',
  'n_comments',
  'counts',
  'live_pairs_verified',
]
const SORT_DIRS = ['asc', 'desc']

/**
 * Persist the current scroll position and sort state so a return to this page can
 * restore them. Any failure (storage unavailable, quota, serialization) is
 * swallowed: saving is a convenience, never required for the page to work.
 */
function saveReturnState() {
  try {
    const state = {
      scrollY: window.scrollY,
      cardSort: cardSort.value,
      tableSortKey: sortKey.value,
      tableSortDir: sortDir.value,
    }
    sessionStorage.setItem(RETURN_KEY, JSON.stringify(state))
  } catch {
    // Ignore: storage may be unavailable (private mode, blocked, full).
  }
}

/**
 * Read the saved snapshot and remove it immediately (restore-once semantics), so a
 * later fresh visit does not re-apply a stale position. Returns a plain object or
 * null; parsing/storage errors yield null.
 *
 * @returns {object|null}
 */
function readAndClearReturnState() {
  let raw
  try {
    raw = sessionStorage.getItem(RETURN_KEY)
    sessionStorage.removeItem(RETURN_KEY)
  } catch {
    return null
  }
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}

/**
 * Apply the sort parts of a saved snapshot, validating each field against its
 * known value set. Unknown or malformed values are ignored, leaving the default.
 *
 * @param {object} state - A snapshot from readAndClearReturnState.
 */
function applySortState(state) {
  if (CARD_SORTS.includes(state.cardSort)) cardSort.value = state.cardSort
  if (TABLE_SORT_KEYS.includes(state.tableSortKey)) sortKey.value = state.tableSortKey
  if (SORT_DIRS.includes(state.tableSortDir)) sortDir.value = state.tableSortDir
}

// The summary and key-message-overview blocks render ABOVE the table and fetch
// their own data in their own onMounted, growing the page after this page's own
// loads settle. To restore scroll accurately we must wait for them too. Each block
// emits 'loaded' when its fetch settles; we resolve a promise per block on that
// event. The promises are created here (before mount) so an 'loaded' emitted during
// the children's mount is never missed.
/**
 * Build a deferred promise: a promise plus its own `resolve`, so code elsewhere
 * (the child's 'loaded' handler) can settle it later.
 *
 * @returns {{promise: Promise<void>, resolve: () => void}}
 */
function createLoadedSignal() {
  let resolve
  const promise = new Promise((r) => {
    resolve = r
  })
  return { promise, resolve }
}
const summarySignal = createLoadedSignal()
const kmSignal = createLoadedSignal()
function onSummaryLoaded() {
  summarySignal.resolve()
}
function onKmLoaded() {
  kmSignal.resolve()
}

// Save on the way to a contribution detail page, whatever triggered it (a card, a
// scatter point, a table row, or a key-message link). Covers every exit path, so
// goToContribution does not need to save separately.
onBeforeRouteLeave((to) => {
  if (to.name === 'contribution-detail') saveReturnState()
})

// The descriptive-only caveat, always from the per-language strings. (The
// backend also returns a note, but it is deliberately not shown here: the whole
// page is now the shared-contributions view and must not reference the earlier
// planned test.)
const displayNote = computed(() => t.value.descriptiveNote)

function fmt(value) {
  return formatShare(value, t.value)
}

// The signed gap between the comment favor share and the thumbs-up share (favor minus thumbs), in percentage points.
// This direction (favor minus vote) deliberately matches the stakeholder slides, so don't flip it on its own.
function difference(row) {
  if (
    row.thumbs_up_share === null ||
    row.thumbs_up_share === undefined ||
    row.comment_favor_share === null ||
    row.comment_favor_share === undefined
  ) {
    return null
  }
  return (row.comment_favor_share - row.thumbs_up_share) * 100
}

// Format the difference with the locale's own sign glyphs. toFixed() always emits
// an ASCII hyphen "-", but German shows the minus as U+2212 (via diffMinus), so we
// strip the hyphen and re-prepend the locale minus; positives get the locale plus.
function fmtDiff(row) {
  const d = difference(row)
  if (d === null) return t.value.na
  const s = d.toFixed(0)
  if (s.startsWith('-')) {
    return `${t.value.diffMinus}${s.slice(1)}${t.value.diffSuffix}`
  }
  return `${d > 0 ? t.value.diffPlus : ''}${s}${t.value.diffSuffix}`
}

function sortValue(row, key) {
  if (key === 'difference') return difference(row)
  if (key === 'counts') return row.n_comments
  return row[key]
}

const sortedRows = computed(() => {
  const dir = sortDir.value === 'asc' ? 1 : -1
  return [...rows.value].sort((a, b) => {
    const av = sortValue(a, sortKey.value)
    const bv = sortValue(b, sortKey.value)
    // Nulls always sort last, regardless of direction.
    if (av === null || av === undefined) return 1
    if (bv === null || bv === undefined) return -1
    if (av < bv) return -1 * dir
    if (av > bv) return 1 * dir
    return 0
  })
})

function setSort(key) {
  if (sortKey.value === key) {
    sortDir.value = sortDir.value === 'asc' ? 'desc' : 'asc'
  } else {
    sortKey.value = key
    sortDir.value = 'asc'
  }
}

function goToContribution(id) {
  // Tag the navigation with from=votes-stance so the detail page shows a "Back to
  // Votes vs. Stance" button that returns here. The return-position snapshot is
  // taken by the onBeforeRouteLeave guard above.
  router.push({
    name: 'contribution-detail',
    params: { id },
    query: { from: 'votes-stance' },
  })
}

/**
 * Load the contribution list and build the String(id) -> short title map used by
 * the cards. Best-effort enrichment: any failure is swallowed and leaves `titles`
 * empty, so the cards still render with the contribution id alone and the page
 * does not surface an error. Called in parallel with loadOverview from onMounted.
 *
 * @returns {Promise<void>}
 */
async function loadTitles() {
  try {
    const list = await getContributions()
    const map = {}
    for (const c of list) {
      map[String(c.contribution_id)] = makeTitle(c.contribution_content)
    }
    titles.value = map
  } catch {
    titles.value = {}
  }
}

async function loadOverview() {
  loading.value = true
  error.value = false
  try {
    const params = { source: source.value }
    // Inert while source is pinned to 'gold': these branches only fire for the
    // live/model sources, which the UI no longer offers. Kept so re-enabling the
    // selectors later needs no change here.
    if (source.value === 'model') params.model = model.value
    if (source.value === 'live' && evaluator.value) params.evaluator = evaluator.value
    rows.value = await getVotesStanceOverview(params)
  } catch {
    error.value = true
    rows.value = []
  } finally {
    loading.value = false
  }
}

// Guards for the deferred scroll restore: `active` goes false once this page is
// torn down, so a restore that is still waiting (for the child blocks or the
// timeout) never scrolls the NEXT page; `restoreTimer` holds the pending timeout
// id so it can be cleared on teardown and when the wait settles.
let active = true
let restoreTimer = null
onBeforeUnmount(() => {
  active = false
  if (restoreTimer !== null) {
    clearTimeout(restoreTimer)
    restoreTimer = null
  }
})

onMounted(async () => {
  // Read (and clear) any saved return state first, then restore the sort state
  // synchronously so the table/cards render in the right order straight away.
  const returnState = readAndClearReturnState()
  if (returnState) applySortState(returnState)

  try {
    const info = await getVotesStanceSnapshotInfo()
    snapshotUtc.value = info.snapshot_utc || ''
    // Hand labels only: the scatter and table always use the gold source, and
    // the source/model/evaluator selectors are intentionally not shown.
    source.value = 'gold'
  } catch {
    error.value = true
  }
  // Load the overview and the contribution titles in parallel. The titles loader
  // never rejects (it swallows its own errors), so the overview still governs the
  // page's loading/error state on its own.
  await Promise.all([loadOverview(), loadTitles()])

  // Restore the scroll position only after the page has reached its full height,
  // so the target offset exists. Besides this page's own loads (already awaited
  // above), wait for the summary and key-message-overview blocks that render above
  // the table and settle independently. Bound the wait with a timeout so a hung
  // request can never block the restore. Guard the value and the call: a malformed
  // scrollY or a missing scrollTo must not break the page.
  if (returnState && Number.isFinite(returnState.scrollY)) {
    await Promise.race([
      Promise.all([summarySignal.promise, kmSignal.promise]),
      new Promise((resolve) => {
        restoreTimer = setTimeout(resolve, RESTORE_TIMEOUT_MS)
      }),
    ])
    // The wait is over: drop the timer so it can neither fire nor leak.
    if (restoreTimer !== null) {
      clearTimeout(restoreTimer)
      restoreTimer = null
    }
    // If the user has navigated away while we were waiting, do nothing: scrolling
    // now would move the next page. Re-check after nextTick for the same reason.
    if (!active) return
    await nextTick()
    if (!active) return
    try {
      window.scrollTo(0, returnState.scrollY)
    } catch {
      // Ignore: scrollTo may be unavailable in some environments.
    }
  }
})

// Reload whenever a control changes; model only matters for source=model and
// evaluator only for source=live, but reloading on any change is simplest.
watch([source, model, evaluator], loadOverview)
</script>

<style scoped>
.vs-langbar {
  display: flex;
  justify-content: flex-end;
  margin-bottom: var(--space-4);
}
.vs-intro {
  margin-bottom: var(--space-4);
}
.vs-note {
  margin-bottom: var(--space-4);
}
.vs-note__text {
  margin: 0 0 var(--space-1);
  font-style: italic;
}
.vs-controls {
  margin-bottom: var(--space-6);
}
.vs-controls__row {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-4);
}
.vs-controls__hint {
  margin: var(--space-3) 0 0;
}
.vs-controls__help {
  margin: var(--space-3) 0 0;
}
.vs-field {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  min-width: 180px;
}
.vs-field__label {
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-semibold);
  color: var(--color-text-secondary);
  text-transform: uppercase;
  letter-spacing: 0.06em;
}
.vs-select {
  padding: var(--space-2) var(--space-3);
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-md);
  background: var(--color-surface);
  color: var(--color-text-primary);
  font-size: var(--font-size-sm);
}
.vs-scatter {
  margin-bottom: var(--space-6);
}
.vs-state {
  padding: var(--space-8);
  text-align: center;
}
.vs-table-wrap {
  overflow-x: auto;
}
.vs-table {
  width: 100%;
  border-collapse: collapse;
  font-size: var(--font-size-sm);
}
.vs-table th {
  text-align: left;
  padding: var(--space-3);
  border-bottom: 2px solid var(--color-border);
  cursor: pointer;
  user-select: none;
  white-space: nowrap;
  color: var(--color-text-secondary);
  font-weight: var(--font-weight-semibold);
}
.vs-table th:hover {
  color: var(--color-text-primary);
}
.vs-th--active {
  color: var(--color-accent) !important;
}
.vs-th__arrow {
  font-size: 0.7em;
}
.vs-table td {
  padding: var(--space-3);
  border-bottom: 1px solid var(--color-border);
}
.vs-tr {
  cursor: pointer;
  transition: background var(--transition-fast);
}
.vs-tr:hover {
  background: var(--color-hh-gray-50);
}
.vs-id-cell {
  white-space: nowrap;
}
.vs-id-cell span {
  margin-right: var(--space-1);
}
.vs-counts {
  color: var(--color-text-secondary);
  white-space: nowrap;
}
.vs-help {
  margin-top: var(--space-4);
  padding-top: var(--space-4);
  border-top: 1px solid var(--color-border);
}
.vs-help__summary {
  cursor: pointer;
  user-select: none;
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-semibold);
  color: var(--color-text-secondary);
}
.vs-help__summary:hover {
  color: var(--color-text-primary);
}
.vs-help > :not(summary) {
  margin: var(--space-3) 0 0;
}
</style>
