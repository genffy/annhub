import { parse as parseYaml } from 'yaml'

const mainPush = "github.event_name == 'push' && github.ref == 'refs/heads/main'"
const enabled = "vars.CLOUDFLARE_DEPLOY_ENABLED == 'true'"
const publishedOnMain = `github.event_name == 'repository_dispatch' && github.ref == 'refs/heads/main' && github.event.client_payload.sha == github.sha && ${enabled}`
const runs = job => (job?.steps ?? []).map(step => step.run ?? '').join('\n')
const action = (job, name) => job?.steps?.find(step => step.uses?.startsWith(`actions/${name}@`))

// Keep PR checks cheap, require the full suite on main and publish only the verified release.
export function checkDelivery(read, fail, prefix) {
  const ciFile = '.github/workflows/ci.yml'
  const releaseFile = '.github/workflows/release.yml'
  const buildFile = '.github/workflows/build-extension.yml'
  const deployFile = '.github/workflows/deploy-website.yml'
  function workflow(file) {
    try {
      const workflow = parseYaml(read(file) ?? '')
      if (workflow?.jobs) return workflow
    } catch {
      fail(file, 'cannot be parsed')
    }
    fail(file, 'expected a workflow with jobs')
    return { jobs: {} }
  }

  const ci = workflow(ciFile)
  const { 'static': checks, unit, 'website': preview, 'ci-pass': gate } = ci.jobs
  if (!Object.hasOwn(ci.on ?? {}, 'pull_request') || ci.on?.push?.branches?.join() !== 'main' || 'workflow_call' in (ci.on ?? {}))
    fail(ciFile, 'CI must check pull requests and pushes to main without a second run on release')
  if (!preview?.steps?.some(step => step.run === 'pnpm run typecheck')) fail(ciFile, 'website must use pnpm run typecheck for clean-checkout declarations')
  if (!gate?.needs?.includes('static') || checks?.if || gate?.if !== 'always()') fail(ciFile, 'ci-pass must always require the static checks')
  for (const job of ['unit', 'e2e', 'website']) {
    if (ci.jobs[job]?.if !== mainPush || !gate?.needs?.includes(job)) fail(ciFile, `require ${job} only on pushes to main`)
  }
  const unitStep = unit?.steps?.find(step => step.run === 'pnpm test')
  if (!unitStep || unitStep.if || unit.steps.some(step => step.uses === './.github/actions/docs-only')) fail(ciFile, 'run all unit tests on main, including docs-only changes')
  // These tests read README.md and docs/ so a docs-only PR still needs them.
  const contracts = checks?.steps?.find(step => step.run?.startsWith('pnpm exec vitest run tests/website '))
  if (contracts?.if !== "github.event_name != 'push'" || !contracts.run.includes('scripts/__tests__/delivery.test.mjs'))
    fail(ciFile, 'check public copy and release contracts on every pull request')
  for (const [name, job] of Object.entries(ci.jobs)) {
    if (job.environment === 'website-production' || /pnpm run (zip|build --production)|wrangler.* deploy/.test(runs(job)))
      fail(ciFile, 'reserve packaging and production deployment for releases')
    if (job.if !== mainPush && /pnpm (test|run (verify|build)|exec playwright test)\b/.test(runs(job))) fail(ciFile, `job ${name} runs full checks outside main`)
  }

  const release = workflow(releaseFile)
  const { verify, build: call, release: publish } = release.jobs
  if (
    Object.keys(release.on ?? {}).join() !== 'push' ||
    release.on?.push?.tags?.join() !== 'v*' ||
    release.on.push.branches ||
    !runs(verify).includes('node scripts/require-main-ci.mjs') ||
    call?.needs !== 'verify' ||
    call.uses !== `./${buildFile}` ||
    !publish?.needs?.includes('build')
  )
    fail(releaseFile, 'only build a version tag after verifying the main CI run for its commit')
  const build = workflow(buildFile)
  const zip = build.jobs.build
  if (
    Object.keys(build.on ?? {}).join() !== 'workflow_call' ||
    zip?.if !== "github.event_name == 'push' && startsWith(github.ref, 'refs/tags/v')" ||
    !runs(zip).includes('pnpm run zip')
  )
    fail(buildFile, 'only a release tag can package the extension')
  const store = action(zip, 'upload-artifact')?.with
  const asset = action(publish, 'download-artifact')?.with
  if (store?.archive !== false || store.path !== '.output/${{ steps.package_meta.outputs.zip-name }}') fail(buildFile, 'upload the original store ZIP without a wrapper')
  if (asset?.name !== '${{ needs.build.outputs.zip-name }}' || asset['skip-decompress'] !== true) fail(releaseFile, 'download the original store ZIP intact')
  const request = publish?.steps?.find(step => step.run?.includes('annhub-release'))
  if (request?.if !== enabled || !request.run.includes('isDraft,isPrerelease') || !request.run.includes('/dispatches'))
    fail(releaseFile, 'request website deployment only for enabled, published releases')

  const site = workflow(deployFile)
  const { published, website, 'deploy-website': deploy } = site.jobs
  if (
    Object.keys(site.on ?? {}).join() !== 'repository_dispatch' ||
    site.on?.repository_dispatch?.types?.join() !== 'annhub-release' ||
    published?.if !== publishedOnMain ||
    deploy?.if !== publishedOnMain ||
    deploy?.environment !== 'website-production'
  )
    fail(deployFile, 'deploy only enabled production releases on main')
  for (const required of ['node scripts/require-main-ci.mjs', 'isDraft,isPrerelease', 'commits/$TAG_NAME']) {
    if (!runs(published).includes(required)) fail(deployFile, `validate the release before building: ${required}`)
  }
  if (website?.needs !== 'published' || !runs(website).includes('pnpm run build --production') || !runs(website).includes('preview-website.sh'))
    fail(deployFile, 'build and smoke-test production files only after release validation')
  if (!Array.isArray(deploy?.needs) || !['published', 'website'].every(job => deploy.needs.includes(job)))
    fail(deployFile, 'website deployment must wait for published release validation and the website artifact')
  const upload = website?.steps?.find(step => step.uses?.startsWith('actions/upload-artifact@'))
  const download = deploy?.steps?.find(step => step.uses?.startsWith('actions/download-artifact@'))
  if (!upload || upload.with?.path !== `${prefix}out/` || upload.with?.['retention-days'] !== 1) fail(deployFile, 'upload the website/out/ artifact with one-day retention')
  if (!upload?.with?.name?.includes('github.sha') || download?.with?.name !== upload?.with?.name || download?.with?.path !== `${prefix}out/`)
    fail(deployFile, 'download the artifact for the same commit into website/out/')
  if (deploy?.['runs-on'] !== 'ubuntu-24.04' || deploy?.concurrency?.group !== 'website-production' || deploy?.concurrency?.['cancel-in-progress'] !== false)
    fail(deployFile, 'deploy on the standard Linux runner and serialize production deployments')
  const commands = runs(deploy)
  if (/\bpnpm run (build|website:build|verify)\b/.test(commands)) fail(deployFile, 'deployment must reuse the verified artifact, not rebuild it')
  for (const command of ['node scripts/check-website-export.mjs', 'node scripts/cloudflare-rules.mjs --apply', 'node scripts/smoke-website.mjs']) {
    if (!commands.includes(command)) fail(deployFile, `deployment must run ${command}`)
  }
  if (!commands.includes('devDependencies.wrangler')) fail(deployFile, 'deployment must read the pinned Wrangler version from website/package.json')
}
