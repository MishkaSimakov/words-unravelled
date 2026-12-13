<script>
  // "Look it up": the entry's pages on other references (Wiktionary, Wikipedia, Etymonline), as
  // stored in its `refs`. A Wiktionary link names its language section unless it is English.
  import { REF_SOURCES, refPage } from '#toolkit/model/refs.js'

  let { entry } = $props()

  // A small mark for each source, like a favicon but in the site's type.
  const MARKS = { wiktionary: 'Wt', wikipedia: 'W', etymonline: 'e' }

  const links = $derived(
    REF_SOURCES.filter((s) => entry.refs?.[s.id]).map((s) => {
      const url = entry.refs[s.id]
      const { title, section } = refPage(url)
      return { source: s, url, title, section }
    }),
  )
</script>

{#if links.length}
  <p class="lookup">
    <span class="lookup-label">Look it up</span>
    {#each links as l (l.source.id)}
      <a class="ref" href={l.url} target="_blank" rel="noopener" title="{l.source.name}: {l.title}{l.section ? `, ${l.section}` : ''}"
        ><span class="mark" aria-hidden="true">{MARKS[l.source.id] ?? l.source.name[0]}</span><span class="ref-name">{l.source.name}</span
        >{#if l.section && l.section !== 'English'}<span class="ref-where">{l.section}</span>{/if}<span class="arrow" aria-hidden="true">↗</span></a
      >
    {/each}
  </p>
{/if}

<style>
  .lookup {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 8px 18px;
    margin: 18px 0 0;
  }
  .lookup-label {
    font-variant-caps: all-small-caps;
    letter-spacing: 0.07em;
    color: var(--muted);
    font-size: 0.95rem;
    margin-right: -4px;
  }
  .ref {
    display: inline-flex;
    align-items: baseline;
    gap: 7px;
    text-decoration: none;
    font-size: 1.02rem;
  }
  .ref:hover .ref-name {
    text-decoration: underline;
  }
  .mark {
    display: inline-grid;
    place-items: center;
    min-width: 1.35em;
    height: 1.35em;
    padding: 0 2px;
    border: 1px solid var(--rule);
    border-radius: 4px;
    background: var(--card);
    font: 600 0.8rem/1 var(--serif-display);
    color: var(--ink-soft);
    transform: translateY(-1px);
  }
  .ref-where {
    color: var(--muted);
    font-size: 0.92rem;
  }
  .arrow {
    font-size: 0.8em;
    color: var(--muted);
  }
</style>
