<script lang="ts">
  import MessageSquare from "@lucide/svelte/icons/message-square";
  import { openFileFromList } from "../screens";
  import { st } from "../state.svelte";
  import { counts } from "../ui.svelte";

  const countOf = (f: { id: string; path: string }) => (f.path === st.currentPath ? st.anns.length : counts[f.id]);
  const countTitle = (n: number) => `${n} open comment${n === 1 ? "" : "s"} and suggestion${n === 1 ? "" : "s"}`;
  const split = (path: string) => {
    const i = path.lastIndexOf("/");
    return { folder: i >= 0 ? path.slice(0, i) : "", name: path.slice(i + 1) };
  };
</script>

<div class="file-list">
  {#each st.files as f (f.path)}
    <button class={{ current: f.path === st.currentPath }} onclick={() => openFileFromList(f.path)}>
      <span class="name">
        {#if split(f.path).folder}<span class="folder">{split(f.path).folder}</span>{/if}
        {split(f.path).name}
      </span>
      {#if countOf(f)}
        <span class="count" title={countTitle(countOf(f))}><MessageSquare size={11} />{countOf(f)}</span>
      {/if}
    </button>
  {:else}
    <div class="none">No Markdown files on this branch.</div>
  {/each}
</div>
