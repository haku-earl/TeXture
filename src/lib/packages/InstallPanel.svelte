<!-- パッケージのインストールの確認・進み具合・結果（SPEC.md §4.9「インストール」）。 -->
<script lang="ts">
  import type { InstallPlan } from '../ipc'
  import type { InstallState, PackagesController } from './packages.svelte'

  interface Props {
    packages: PackagesController
    install: InstallState
  }

  let { packages, install }: Props = $props()

  const size = (bytes: number) =>
    bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`
</script>

{#snippet unavailableList(list: InstallPlan['unavailable'])}
  {#if list.length > 0}
    <h4>入れられないもの（{list.length} 件）</h4>
    <ul>
      {#each list as item (item.name)}
        <li>
          <strong>{item.name}</strong> <span class="muted">{item.reason}</span>
          <button type="button" title="ブラウザーで CTAN のページを開く" onclick={() => packages.openCtanPage(item.name)}
            >CTAN</button
          >
        </li>
      {/each}
    </ul>
  {/if}
{/snippet}

<section class="install" aria-label="パッケージのインストール">
  {#if install.phase === 'checking'}
    <p role="status">TeX Live の取得元を調べています…（初めは 30 秒ほどかかることがあります）</p>
    <div class="buttons"><button type="button" onclick={() => packages.cancelInstall()}>やめる</button></div>
  {:else if install.phase === 'confirm'}
    {const plan = $derived(install.plan)}
    {#if plan.targets.length > 0}
      <h4>入れるもの（{plan.targets.length} 件、{size(plan.targets.reduce((sum, t) => sum + t.bytes, 0))}）</h4>
      <ul>
        {#each plan.targets as target (target.name)}
          <li>
            <strong>{target.name}</strong>
            <span class="muted">{size(target.bytes)}{target.requested ? '' : '・ほかのパッケージに必要'}</span>
          </li>
        {/each}
      </ul>
    {/if}
    {@render unavailableList(plan.unavailable)}
    {#if plan.targets.length > 0}
      <p class="muted">
        行き先: {plan.destination}<br />取得元: {plan.repository}
        {#if plan.archived}<br />この年版の TeX Live は配布が終わっているので、最終版の保管庫から取得します。{/if}
      </p>
    {/if}
    <div class="buttons">
      {#if plan.targets.length > 0}
        <button type="button" class="primary" onclick={() => packages.runInstall()}>インストール</button>
      {/if}
      <button type="button" onclick={() => packages.closeInstall()}>{plan.targets.length > 0 ? 'やめる' : '閉じる'}</button>
    </div>
  {:else if install.phase === 'running'}
    <p role="status">
      {install.progress
        ? `${install.progress.name} を入れています…（${install.progress.index}/${install.progress.total}）`
        : 'インストールを始めています…'}
    </p>
    <progress max={install.progress?.total ?? 1} value={install.progress ? install.progress.index - 1 : undefined}></progress>
    <div class="buttons">
      <button type="button" disabled={install.cancelling} onclick={() => packages.cancelInstall()}
        >{install.cancelling ? '今のパッケージが終わったら止めます…' : '中止'}</button
      >
    </div>
  {:else if install.phase === 'done'}
    {const result = $derived(install.result)}
    {#if result.cancelled}<p role="status">中止しました</p>{/if}
    {#if result.installed.length > 0}
      <h4>入ったもの（{result.installed.length} 件）</h4>
      <p>{result.installed.map((t) => t.name).join('、')}</p>
    {/if}
    {#if result.failed.length > 0}
      <h4 class="failed">{result.cancelled ? '入れなかったもの' : '失敗したもの'}（{result.failed.length} 件）</h4>
      <p>{result.failed.map((t) => t.name).join('、')}</p>
    {/if}
    {#if result.output}<pre>{result.output}</pre>{/if}
    {@render unavailableList(install.unavailable)}
    <div class="buttons"><button type="button" onclick={() => packages.closeInstall()}>閉じる</button></div>
  {:else}
    <p class="failed" role="alert">{install.text}</p>
    <div class="buttons"><button type="button" onclick={() => packages.closeInstall()}>閉じる</button></div>
  {/if}
</section>

<style>
  .install {
    flex: none;
    max-height: 60%;
    padding: 8px 10px;
    overflow: auto;
    border-top: 1px solid var(--border);
    background: var(--bg-toolbar);
    font-family: var(--font-mixed);
    font-size: 12px;
  }
  h4,
  p {
    margin: 0 0 4px;
    white-space: pre-line;
    overflow-wrap: anywhere;
  }
  h4 {
    font-size: 12px;
  }
  ul {
    margin: 0 0 8px;
    padding: 0;
    list-style: none;
  }
  li {
    padding: 2px 0;
  }
  .muted {
    color: var(--fg-muted);
  }
  .failed {
    color: var(--error);
  }
  pre {
    max-height: 120px;
    margin: 0 0 6px;
    overflow: auto;
    color: var(--fg-muted);
    font-size: 11px;
    white-space: pre-wrap;
  }
  progress {
    width: 100%;
  }
  .buttons {
    display: flex;
    gap: 6px;
    margin-top: 4px;
  }
  button {
    height: 22px;
    padding: 0 8px;
    border: 1px solid var(--border);
    border-radius: 3px;
    background: var(--bg-pane);
    color: var(--fg);
    font-size: 12px;
  }
  button:not(:disabled) {
    cursor: pointer;
  }
  button:not(:disabled):hover {
    background: var(--bg-hover);
  }
  button:disabled {
    opacity: 0.6;
  }
  .primary {
    border-color: var(--accent);
  }
</style>
