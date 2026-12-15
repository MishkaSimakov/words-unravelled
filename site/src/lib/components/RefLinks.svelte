<script>
  // "Look it up": the entry's pages on other references (Wiktionary, Wikipedia, Etymonline), as
  // stored in its `refs`. A Wiktionary link names its language section unless it is English.
  import { REF_SOURCES, refPage } from '#toolkit/model/refs.js'

  let { entry } = $props()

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
        ><span class="ref-name">{l.source.name}</span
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
    gap: 5px;
    text-decoration: none;
    font-size: 1.02rem;
  }
  .ref:hover .ref-name {
    text-decoration: underline;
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
