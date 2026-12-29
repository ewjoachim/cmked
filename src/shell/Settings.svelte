<script lang="ts">
  import Monitor from "@lucide/svelte/icons/monitor";
  import Moon from "@lucide/svelte/icons/moon";
  import Sun from "@lucide/svelte/icons/sun";
  import { render } from "../editing";
  import { signOut } from "../screens";
  import { loaded } from "../state.svelte";
  import { type Font, type Size, type Theme, prefs, setPref, ui } from "../ui.svelte";

  let el: HTMLElement;
  function setName(name: string) {
    setPref("name", name);
    if (loaded()) render();
  }
  function outside(e: MouseEvent) {
    const t = e.target as Element;
    if (!el.contains(t) && !t.closest("#settings-btn")) ui.settingsOpen = false;
  }
  const themes: [Theme, string, typeof Sun][] = [
    ["auto", "Auto", Monitor],
    ["light", "Light", Sun],
    ["dark", "Dark", Moon],
  ];
  const fonts: [Font, string][] = [
    ["serif", "Serif"],
    ["sans", "Sans"],
  ];
  const sizes: [Size, string][] = [
    ["s", "Small"],
    ["m", "Medium"],
    ["l", "Large"],
  ];
</script>

<svelte:document onmousedown={outside} />
<div class="popover settings" bind:this={el}>
  <label class="field">
    <span class="label">Your name</span>
    <input value={prefs.name ?? ""} placeholder="Shown on your comments" oninput={e => setName(e.currentTarget.value.trim())} />
  </label>
  <div class="field">
    <span class="label">Reading font</span>
    <span class="seg">
      {#each fonts as [value, label]}
        <button aria-pressed={prefs.font === value} class={{ serif: value === "serif" }} onclick={() => setPref("font", value)}>{label}</button>
      {/each}
    </span>
  </div>
  <div class="field">
    <span class="label">Text size</span>
    <span class="seg">
      {#each sizes as [value, label]}
        <button aria-pressed={prefs.size === value} onclick={() => setPref("size", value)}>{label}</button>
      {/each}
    </span>
  </div>
  <div class="field">
    <span class="label">Theme</span>
    <span class="seg">
      {#each themes as [value, label, Icon]}
        <button class="ic" aria-pressed={prefs.theme === value} onclick={() => setPref("theme", value)}><Icon size={13} />{label}</button>
      {/each}
    </span>
  </div>
  <div class="account">
    {#if ui.user}
      <span>Signed in to GitLab as <b>{ui.user.name}</b> <span class="muted">@{ui.user.username}</span></span>
      <button onclick={signOut}>Sign out</button>
    {:else}
      <span class="muted">Not signed in</span>
    {/if}
  </div>
</div>
