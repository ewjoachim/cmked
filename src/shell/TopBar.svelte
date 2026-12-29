<script lang="ts">
  import ChevronDown from "@lucide/svelte/icons/chevron-down";
  import ChevronUp from "@lucide/svelte/icons/chevron-up";
  import ExternalLink from "@lucide/svelte/icons/external-link";
  import Redo2 from "@lucide/svelte/icons/redo-2";
  import SettingsIcon from "@lucide/svelte/icons/settings";
  import Undo2 from "@lucide/svelte/icons/undo-2";
  import { setSourceMode } from "../chrome";
  import { isSuggestion } from "../critic";
  import { redo, undo } from "../editing";
  import { AUTOSAVE_MS, cancelSave, flushSave, scheduleSave } from "../save";
  import { go, openMergeRequest, toggleFiles } from "../screens";
  import { dirty, st } from "../state.svelte";
  import { step } from "../sync";
  import { prefs, setPref, ui } from "../ui.svelte";
  import FilesMenu from "./FilesMenu.svelte";
  import Settings from "./Settings.svelte";

  const inProject = $derived(!!(st.project && ui.route?.p));
  const onBranch = $derived(inProject && !!(st.branch && ui.route?.b));
  const nSugg = $derived(st.anns.filter(isSuggestion).length);
  const nComm = $derived(st.anns.length - nSugg);
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

  $effect(() => {
    document.title = (dirty() ? "• " : "") + (st.currentPath ? st.currentPath + " — " : "") + "cmked";
  });

  function toggleAutosave(on: boolean) {
    setPref("autosave", on);
    if (on && dirty()) scheduleSave(AUTOSAVE_MS);
    else cancelSave();
  }
</script>

<div class="row">
  <span class="brand">cmked</span>
  <nav class="crumbs">
    {#if inProject}
      <button onclick={() => go({})} title="Switch project">{st.project!.path_with_namespace}</button>
      {#if onBranch}
        <span class="sepr">›</span>
        <button onclick={() => go({ p: st.project!.path_with_namespace })} title="Switch branch">{st.branch}</button>
        {#if st.currentPath}
          <span class="sepr">›</span>
          <button class="file" id="file-crumb" onclick={toggleFiles} title="Switch file (⌘O)">
            <span class="ell">{st.currentPath}</span><ChevronDown size={14} />
          </button>
        {/if}
      {/if}
    {/if}
  </nav>
  <span class="spacer"></span>
  {#if onBranch}
    <button class="ic" onclick={openMergeRequest} title="Open or create the merge request for this branch on GitLab">
      Merge request <ExternalLink size={13} />
    </button>
    <span class="sep"></span>
  {/if}
  <button class="ic glyph" id="settings-btn" title="Settings" aria-expanded={ui.settingsOpen} onclick={() => (ui.settingsOpen = !ui.settingsOpen)}>
    <SettingsIcon size={17} />
  </button>
</div>

{#if st.currentPath}
  <div class="row">
    <button class="ic glyph" title="Undo (⌘Z)" disabled={!st.undoStack.length} onclick={undo}><Undo2 size={16} /></button>
    <button class="ic glyph" title="Redo (⇧⌘Z)" disabled={!st.redoStack.length} onclick={redo}><Redo2 size={16} /></button>
    <span class="sep"></span>
    <span class="seg">
      <button aria-pressed={!st.sourceMode} title="Read the rendered text; typing suggests changes" onclick={() => setSourceMode(false)}>Review</button>
      <button aria-pressed={st.sourceMode} title="Edit the Markdown directly" onclick={() => setSourceMode(true)}>Author</button>
    </span>
    <span class="spacer"></span>
    <button class="ic glyph" title="Previous comment or suggestion (⌥↑)" disabled={!st.anns.length} onclick={() => step(-1)}><ChevronUp size={16} /></button>
    <span class="counts">{plural(nSugg, "suggestion")} · {plural(nComm, "comment")}</span>
    <button class="ic glyph" title="Next comment or suggestion (⌥↓)" disabled={!st.anns.length} onclick={() => step(1)}><ChevronDown size={16} /></button>
    <span class="spacer"></span>
    {#if dirty()}<span class="dirty" title="Unsaved changes">●</span>{/if}
    <button id="btn-save" title="Commit your changes (⌘S)" disabled={!dirty() || st.savingNow} onclick={() => flushSave()}>
      {st.savingNow ? "Saving…" : dirty() ? "Save" : "Saved"}
    </button>
    <label class="autosave" title="Commit automatically 10 seconds after your last change">
      <input type="checkbox" checked={prefs.autosave} onchange={e => toggleAutosave(e.currentTarget.checked)} /> Autosave
    </label>
  </div>
{/if}

{#if ui.filesOpen}<FilesMenu />{/if}
{#if ui.settingsOpen}<Settings />{/if}
