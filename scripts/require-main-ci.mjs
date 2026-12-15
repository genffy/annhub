// A release can arrive while the corresponding main push is still running.
// Only the latest push run of ci.yml for this exact SHA can authorize it.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

export function validateRelease(tag, version, sha) {
  if (!/^v\d+\.\d+\.\d+$/.test(tag) || tag !== `v${version}`) throw new Error('The release tag must match the extension version')
  if (!/^[a-f0-9]{40}$/.test(sha)) throw new Error('Expected the full commit SHA')
}

export async function requireMainCI(sha, list, wait = delay) {
  for (let attempt = 0; attempt < 72; attempt++) {
    const run = list()
      .filter(r => r.head_sha === sha && r.head_branch === 'main' && r.event === 'push')
      .sort((a, b) => b.id - a.id)[0]
    if (!run && attempt >= 3) throw new Error(`No main CI push found for ${sha}`)
    if (run?.status === 'completed') {
      if (run.conclusion !== 'success') throw new Error(`Main CI run ${run.id} ended with ${run.conclusion}`)
      return run.id
    }
    await wait(15_000)
  }
  throw new Error(`Timed out waiting for main CI for ${sha}`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { TAG_NAME, GITHUB_SHA, GITHUB_REPOSITORY } = process.env
  validateRelease(TAG_NAME, JSON.parse(readFileSync('package.json', 'utf8')).version, GITHUB_SHA)
  const path = `repos/${GITHUB_REPOSITORY}/actions/workflows/ci.yml/runs?branch=main&event=push&head_sha=${GITHUB_SHA}`
  const id = await requireMainCI(GITHUB_SHA, () => JSON.parse(execFileSync('gh', ['api', path, '--jq', '.workflow_runs'], { encoding: 'utf8' })))
  console.log(`Verified main CI run ${id} for ${TAG_NAME} (${GITHUB_SHA})`)
}
