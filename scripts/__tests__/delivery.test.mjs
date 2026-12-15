import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import { buildZip } from '../../core/zip'
import { checkDelivery } from '../check-delivery.mjs'
import { requireMainCI, validateRelease } from '../require-main-ci.mjs'

const read = file => readFileSync(new URL('../../' + file, import.meta.url), 'utf8')
const workflow = name => parse(read(`.github/workflows/${name}.yml`)).jobs
const sha = 'a'.repeat(40)
const passed = { id: 12, head_sha: sha, head_branch: 'main', event: 'push', status: 'completed', conclusion: 'success' }
const skipDelay = async () => {}

describe('the release gate', () => {
  it('accepts only an exact version tag and full SHA', () => {
    validateRelease('v1.2.3', '1.2.3', sha)
    for (const tag of ['v1.2.2', '1.2.3', 'v1.2.3-beta', 'v1.2.3/other']) expect(() => validateRelease(tag, '1.2.3', sha)).toThrow('release tag')
    expect(() => validateRelease('v1.2.3', '1.2.3', 'abc')).toThrow('full commit SHA')
  })

  it('waits for the matching main push to finish, including the initial indexing delay', async () => {
    const results = [[], [{ ...passed, status: 'in_progress', conclusion: null }], [passed]]
    await expect(requireMainCI(sha, () => results.shift(), skipDelay)).resolves.toBe(passed.id)
  })

  it('rejects success on another commit, branch or event and times out on a stuck run', async () => {
    const others = [
      { ...passed, head_sha: 'b'.repeat(40) },
      { ...passed, head_branch: 'topic' },
      { ...passed, event: 'workflow_dispatch' },
    ]
    await expect(requireMainCI(sha, () => others, skipDelay)).rejects.toThrow('No main CI')
    await expect(requireMainCI(sha, () => [{ ...passed, status: 'queued' }], skipDelay)).rejects.toThrow('Timed out')
  })

  it.each(['failure', 'cancelled', 'skipped'])('rejects a newer %s even if an older run passed', async conclusion => {
    await expect(requireMainCI(sha, () => [passed, { ...passed, id: 13, conclusion }], skipDelay)).rejects.toThrow(`13 ended with ${conclusion}`)
  })
})

describe('workflow contracts', () => {
  it.each([
    ['ci', "github.event_name == 'push' && github.ref == 'refs/heads/main'", 'always()', 'require unit only'],
    ['ci', 'pnpm run build', 'pnpm run zip', 'reserve packaging'],
    ['build-extension', 'archive: false', 'archive: true', 'without a wrapper'],
    ['build-extension', 'workflow_call:', 'workflow_dispatch:', 'only a release tag'],
    ['release', 'skip-decompress: true', 'skip-decompress: false', 'ZIP intact'],
    ['release', 'needs: verify', 'needs: []', 'after verifying'],
    ['release', 'annhub-release', 'other-event', 'enabled, published releases'],
    ['deploy-website', 'repository_dispatch:', 'push:', 'only enabled production releases'],
    ['deploy-website', 'node scripts/require-main-ci.mjs', 'true', 'validate the release'],
    ['deploy-website', 'needs: published', 'needs: []', 'only after release validation'],
  ])('rejects drift in %s at %s', (name, before, after, problem) => {
    const problems = []
    checkDelivery(
      file => (file === `.github/workflows/${name}.yml` ? read(file).replace(before, after) : read(file)),
      (_, msg) => problems.push(msg),
      'website/',
    )
    expect(problems.join('\n')).toContain(problem)
  })

  const gate = workflow('ci')['ci-pass'].steps[0].run
  function check(event, result, overrides = {}) {
    const env = { GITHUB_EVENT_NAME: event, GITHUB_REF: 'refs/heads/main', STATIC: 'success', UNIT: result, BROWSER: result, WEBSITE: result, ...overrides }
    return spawnSync('bash', ['-c', gate], { env }).status
  }
  it.each(['pull_request', 'merge_group', 'workflow_dispatch'])('accepts only successful lightweight checks for %s', event => {
    expect(check(event, 'skipped')).toBe(0)
    expect(check(event, 'skipped', { STATIC: 'failure' })).toBe(1)
    expect(check(event, 'skipped', { UNIT: 'cancelled' })).toBe(1)
  })
  it('requires every full job for main, even when a job was skipped', () => {
    expect(check('push', 'success')).toBe(0)
    for (const job of ['STATIC', 'UNIT', 'BROWSER', 'WEBSITE']) expect(check('push', 'success', { [job]: 'skipped' })).toBe(1)
  })

  it('checks the real ZIP root and manifest version before attesting the release', async () => {
    const steps = workflow('release').release.steps
    const verify = steps.find(step => step.run?.includes('unzip -tq'))
    expect(steps.indexOf(verify)).toBeLessThan(steps.findIndex(step => step.uses?.startsWith('actions/attest@')))
    const folder = mkdtempSync(join(tmpdir(), 'annhub-release-'))
    try {
      const file = join(folder, 'store.zip')
      const verifyAsset = tag => spawnSync('bash', ['-c', verify.run], { env: { PATH: process.env.PATH, ZIP_PATH: file, TAG_NAME: tag } }).status
      const zip = await buildZip([{ name: 'manifest.json', data: new TextEncoder().encode('{"version":"1.2.3"}') }])
      writeFileSync(file, await zip.bytes())
      expect(verifyAsset('v1.2.3')).toBe(0)
      expect(verifyAsset('v1.2.4')).not.toBe(0)
      const wrapper = await buildZip([{ name: 'store.zip', data: zip }])
      writeFileSync(file, await wrapper.bytes())
      expect(verifyAsset('v1.2.3')).not.toBe(0)
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  })
})
