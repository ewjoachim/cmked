<script lang="ts">
  import ExternalLink from "@lucide/svelte/icons/external-link";
  import * as gl from "../gitlab";
  import { createBranch, go, openMergeRequest } from "../screens";
  import { st } from "../state.svelte";
  import { ui } from "../ui.svelte";
  import FileList from "./FileList.svelte";

  const view = $derived(ui.screen.kind === "branches" ? ui.screen : null);
  const base = $derived(view ? (view.project.default_branch ?? view.branches?.[0]?.name) : undefined);

  let newBranch = $state("");
  let creating = $state(false);

  async function create(e: SubmitEvent) {
    e.preventDefault();
    if (!view || !base) return;
    creating = true;
    if (!(await createBranch(view.project, newBranch.trim(), base))) creating = false;
  }
</script>

{#if ui.screen.kind === "message"}
  <section class="home">
    <h1>{ui.screen.title}</h1>
    <p>{ui.screen.hint}</p>
  </section>
{:else if ui.screen.kind === "signin"}
  <section class="home">
    <h1>cmked</h1>
    <p>Review Markdown files in a GitLab repository. Comments and suggestions are saved in the files as CriticMarkup, committed to a branch.</p>
    <button class="primary" onclick={() => gl.signIn(location.hash)}>Sign in with GitLab</button>
  </section>
{:else if ui.screen.kind === "projects"}
  <section class="home">
    <h1>Projects</h1>
    {#if !ui.screen.projects}
      <p>Loading your projects…</p>
    {:else}
      <p>Pick the repository to review. Only projects you can push to are listed.</p>
      <div class="file-list">
        {#each ui.screen.projects as p (p.id)}
          <button onclick={() => go({ p: p.path_with_namespace })}>{p.name_with_namespace}</button>
        {:else}
          <div class="none">No projects you can push to.</div>
        {/each}
      </div>
    {/if}
  </section>
{:else if view}
  <section class="home">
    <h1>{view.project.name_with_namespace}</h1>
    {#if !view.branches}
      <p>Loading branches…</p>
    {:else}
      <p>Pick the branch to review on, or start a new one. Each save is a commit on that branch; open the merge request on GitLab when you're ready.</p>
      {#if base}
        <form class="new-branch" onsubmit={create}>
          <input bind:value={newBranch} placeholder="new-branch-name" required />
          <button class="primary" disabled={creating}>Create from {base}</button>
        </form>
      {/if}
      <div class="file-list">
        {#each view.branches as br (br.name)}
          <button onclick={() => go({ p: view.project.path_with_namespace, b: br.name })}>
            <span class="name">{br.name}</span>
            {#if br.default}<span class="tag">default</span>{/if}
          </button>
        {:else}
          <div class="none">No branches yet.</div>
        {/each}
      </div>
    {/if}
    <div class="home-links"><button class="link" onclick={() => go({})}>← Projects</button></div>
  </section>
{:else if ui.screen.kind === "files"}
  <section class="home">
    <h1>{st.project?.name_with_namespace} · {st.branch}</h1>
    {#if ui.screen.loading}
      <p>Loading files…</p>
    {:else}
      <p>Pick a file to review.</p>
      <FileList />
    {/if}
    <div class="home-links">
      <button class="link" onclick={() => go({ p: st.project!.path_with_namespace })}>← Branches</button>
      <button class="link ic" onclick={openMergeRequest}>Merge request <ExternalLink size={13} /></button>
    </div>
  </section>
{/if}
