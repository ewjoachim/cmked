<script lang="ts">
  import Delete from "@lucide/svelte/icons/delete";
  import MessageSquare from "@lucide/svelte/icons/message-square";
  import Pencil from "@lucide/svelte/icons/pencil";
</script>

<button class="ic" data-act="comment" title="Comment (⌘⌥M)"><MessageSquare size={14} /> Comment</button>
<button class="ic" data-act="suggest" title="Suggest a replacement (or just start typing)"><Pencil size={14} /> Suggest</button>
<button class="ic" data-act="delete" title="Suggest deleting (⌫)"><Delete size={14} /> Delete</button>
