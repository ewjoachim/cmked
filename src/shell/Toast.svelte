<script lang="ts">
  import { ui } from "../ui.svelte";

  let last = $state("");
  $effect(() => {
    if (ui.toast) last = ui.toast;
  });
</script>

<div id="toast" class={{ show: !!ui.toast }} role="status">{last}</div>
