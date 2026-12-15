<script>
  // Editing an entry's own fields on its page. A new term or gloss renames the entry (and so
  // its slug); a name that is another entry's leads to a merge instead. Its reference links are
  // edited here too: an emptied field means the source has no page ("none").
  import { goto } from '$app/navigation'
  import { REF_SOURCES, refUrlValid } from '#toolkit/model/refs.js'
  import { CATEGORIES, entryName } from '#toolkit/model/schema.js'
  import { entrySlug } from '#toolkit/model/slugs.js'
  import { entry as entryBySlug } from '#toolkit/query/index.js'
  import { db } from '../db.js'
  import { entryHref, href } from '../paths.js'
  import { openMerge, propose } from './edits.svelte.js'

  let { entry } = $props()

  const FIELDS = ['term', 'gloss', 'original', 'translation', 'language', 'category']
  const OPTIONAL = ['gloss', 'original', 'translation', 'language']

  let open = $state(false)
  let draft = $state({})
  // Reference links by source id; `none` marks a source not looked up yet as having no page.
  let refs = $state({})
  let none = $state({})
  const start = () => {
    draft = Object.fromEntries(FIELDS.map((f) => [f, entry[f] ?? '']))
    refs = Object.fromEntries(REF_SOURCES.map((s) => [s.id, entry.refs?.[s.id] ?? '']))
    none = {}
    open = true
  }
  const value = (f) => (OPTIONAL.includes(f) && !draft[f].trim() ? null : draft[f].trim())
  const lookedUp = (id) => Object.hasOwn(entry.refs ?? {}, id)
  const refValue = (id) => refs[id].trim() || null
  const refChanged = (id) => (lookedUp(id) ? refValue(id) !== entry.refs[id] : refValue(id) !== null || Boolean(none[id]))
  const badRefs = $derived(open ? REF_SOURCES.filter((s) => refValue(s.id) && !refUrlValid(s.id, refValue(s.id))) : [])
  const markNone = (id) => {
    refs[id] = ''
    none[id] = true
  }

  const slug = $derived(open ? entrySlug(value('term'), value('gloss')) : entry.slug)
  const taken = $derived(slug !== entry.slug ? entryBySlug(db.index, slug) : null)

  function save() {
    const ops = []
    const fields = Object.fromEntries(['original', 'translation', 'language', 'category'].filter((f) => value(f) !== (entry[f] ?? null)).map((f) => [f, value(f)]))
    if (Object.keys(fields).length) ops.push({ op: 'setFields', args: [entry.slug, fields] })
    const refChanges = Object.fromEntries(REF_SOURCES.filter((s) => refChanged(s.id)).map((s) => [s.id, refValue(s.id)]))
    if (Object.keys(refChanges).length) ops.push({ op: 'setRefs', args: [entry.slug, refChanges] })
    let current = entry.slug
    if (value('term') !== entry.term) {
      ops.push({ op: 'renameEntry', args: [current, value('term')] })
      current = entrySlug(value('term'), entry.gloss)
    }
    if (value('gloss') !== (entry.gloss ?? null)) ops.push({ op: 'setGloss', args: [current, value('gloss')] })
    if (!ops.length) return (open = false)
    const target = slug
    propose(`Edit ${entryName(entry)}`, ops, { then: target !== entry.slug ? () => goto(entryHref({ slug: target })) : null })
    open = false
  }

  function mergeInto(target) {
    open = false
    openMerge(entry.slug, target)
  }

  const remove = () => propose(`Delete ${entryName(entry)}`, [{ op: 'deleteEntry', args: [entry.slug] }], { then: () => goto(href()) })
</script>

{#if !open}
  <div class="edit-actions">
    <button type="button" onclick={start}>Edit entry</button>
    <button type="button" onclick={() => openMerge(entry.slug)}>Merge into…</button>
    <button type="button" class="danger" onclick={remove}>Delete entry</button>
  </div>
{:else}
  <form class="edit-panel" onsubmit={(ev) => (ev.preventDefault(), save())}>
    <div class="edit-fields">
      <label>Term<input bind:value={draft.term} required /></label>
      <label>Gloss<input bind:value={draft.gloss} placeholder="only for homographs" /></label>
      <label>Original form<input bind:value={draft.original} /></label>
      <label>Literally<input bind:value={draft.translation} /></label>
      <label>Language<input bind:value={draft.language} /></label>
      <label>Category
        <select bind:value={draft.category}>{#each CATEGORIES as c}<option value={c}>{c}</option>{/each}</select>
      </label>
    </div>
    <fieldset class="edit-refs">
      <legend>Reference links</legend>
      {#each REF_SOURCES as s (s.id)}
        <label class="edit-ref">
          <span>{s.name}</span>
          <input
            type="url"
            bind:value={refs[s.id]}
            oninput={() => (none[s.id] = false)}
            placeholder={lookedUp(s.id) || none[s.id] ? 'none' : 'not looked up yet'}
            aria-invalid={badRefs.includes(s)}
          />
          {#if refs[s.id] || (!lookedUp(s.id) && !none[s.id])}<button type="button" class="edit-btn" onclick={() => markNone(s.id)}>None</button>{/if}
          {#if refValue(s.id) && !badRefs.includes(s)}<a href={refValue(s.id)} target="_blank" rel="noopener" title="Open the page">↗</a>{/if}
        </label>
      {/each}
      {#if badRefs.length}
        <p class="edit-hint">{badRefs.map((s) => s.name).join(', ')}: an address must start with https://{badRefs[0].host}/.</p>
      {/if}
    </fieldset>
    {#if taken}
      <p class="edit-hint">
        {entryName(taken)} is already an entry ({slug}), so this would be a merge.
        <button type="button" class="edit-btn" onclick={() => mergeInto(taken.slug)}>Merge into {entryName(taken)}…</button>
      </p>
    {:else if slug !== entry.slug}
      <p class="edit-hint">The slug becomes {slug}; links that name the entry are rewritten.</p>
    {/if}
    <div class="edit-actions">
      <button type="button" onclick={() => (open = false)}>Cancel</button>
      <button type="submit" class="primary" disabled={Boolean(taken) || !draft.term.trim() || badRefs.length > 0}>Preview the change</button>
    </div>
  </form>
{/if}

<style>
  .edit-refs {
    margin: 12px 0 0;
    padding: 0;
    border: 0;
    display: grid;
    gap: 6px;
  }
  .edit-refs legend {
    padding: 0;
    margin-bottom: 4px;
    font-size: 0.8rem;
    font-variant-caps: all-small-caps;
    letter-spacing: 0.06em;
    color: var(--muted);
  }
  .edit-ref {
    display: grid;
    grid-template-columns: 7em 1fr auto auto;
    align-items: center;
    gap: 8px;
    font-size: 0.9rem;
  }
  .edit-ref a {
    text-decoration: none;
  }
  .edit-ref input[aria-invalid='true'] {
    border-color: var(--rubric);
  }
</style>
