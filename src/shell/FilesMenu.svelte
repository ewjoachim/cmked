<script lang="ts">
  import { ui } from "../ui.svelte";
  import FileList from "./FileList.svelte";

  let el: HTMLElement;
  const anchor = document.getElementById("file-crumb")?.getBoundingClientRect();
  const left = Math.max(8, Math.min((anchor?.left ?? 8) - 6, innerWidth - 348));
  const top = (anchor?.bottom ?? 40) + 6;

  function outside(e: MouseEvent) {
    const t = e.target as Element;
    if (!el.contains(t) && !t.closest("#file-crumb")) ui.filesOpen = false;
  }
</script>

<svelte:document onmousedown={outside} />
<div class="popover files-pop" bind:this={el} style:left="{left}px" style:top="{top}px">
  <FileList />
</div>
