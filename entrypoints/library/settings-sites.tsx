/**
 * The two site rows of the preferences card (extension.md §2.5): the hosts the block clip
 * entry is disabled on, and the hosts it is confined to when the allowed list is not empty
 * (extension.md §2.1). Hosts join the disabled list from the capsule's "更多" menu; the
 * allowed list is edited here, one host per row, removed one by one.
 */
import { useId, useState } from 'react'
import { parseSettingsHost, type ExtensionSettings, type SettingsPatch } from '../../core/settings'
import { uiText } from './ui-text'

export function BlockSitesRows({ settings, patch }: { settings: ExtensionSettings; patch(next: SettingsPatch): Promise<boolean> }) {
  const allowed = settings.blockAllowedSites
  const [draft, setDraft] = useState('')
  const [error, setError] = useState<'invalid' | 'saveFailed' | null>(null)
  const [disabledError, setDisabledError] = useState(false)
  const [saving, setSaving] = useState(false)
  const hintId = useId()
  const errorId = useId()

  const add = async () => {
    if (saving) return
    // the stored host is lower case, www-stripped and punycode when needed (parseSettingsHost); a host already listed adds nothing
    const host = parseSettingsHost(draft)
    if (!host) {
      setError('invalid')
      return
    }
    if (allowed.some(site => parseSettingsHost(site) === host || site === host)) {
      setError(null)
      setDraft('')
      return
    }
    setSaving(true)
    const ok = await patch({ blockAllowedSites: [...allowed, host] })
    setSaving(false)
    if (!ok) {
      setError('saveFailed')
      return
    }
    setError(null)
    setDraft('')
  }

  const removeDisabled = async (site: string) => {
    if (saving) return
    setSaving(true)
    const ok = await patch({ blockDisabledSites: settings.blockDisabledSites.filter(item => item !== site) })
    setSaving(false)
    setDisabledError(!ok)
  }

  const removeAllowed = async (site: string) => {
    if (saving) return
    setSaving(true)
    const ok = await patch({ blockAllowedSites: allowed.filter(item => item !== site) })
    setSaving(false)
    if (!ok) setError('saveFailed')
    else if (error === 'saveFailed') setError(null)
  }

  return (
    <>
      <div className="set-r set-r-block">
        <div className="set-l">
          <b>{uiText('settings.disabledSites')}</b>
        </div>
        <span className="tag">{uiText('settings.count', { count: settings.blockDisabledSites.length })}</span>
        {settings.blockDisabledSites.length > 0 && (
          <ul className="sites" data-testid="disabled-sites-list">
            {settings.blockDisabledSites.map(site => (
              <li key={site}>
                <span className="site-name">{site}</span>
                <button type="button" className="ghost sm" disabled={saving} onClick={() => void removeDisabled(site)}>
                  {uiText('settings.remove')}
                </button>
              </li>
            ))}
          </ul>
        )}
        {disabledError && (
          <p className="sites-error" role="alert">
            {uiText('toast.saveFailed')}
          </p>
        )}
      </div>
      <div className="set-r set-r-block">
        <div className="set-l">
          <b>{uiText('settings.allowedSites')}</b>
          <small id={hintId}>{uiText('settings.allowedSitesHint')}</small>
        </div>
        <span className="tag">{uiText('settings.count', { count: allowed.length })}</span>
        {allowed.length > 0 && (
          <ul className="sites" data-testid="allowed-sites-list">
            {allowed.map(site => (
              <li key={site}>
                <span className="site-name">{site}</span>
                <button type="button" className="ghost sm" disabled={saving} onClick={() => void removeAllowed(site)}>
                  {uiText('settings.remove')}
                </button>
              </li>
            ))}
          </ul>
        )}
        <form
          className="sites-add"
          onSubmit={event => {
            event.preventDefault()
            void add()
          }}
        >
          <input
            className="sites-add-input"
            type="text"
            value={draft}
            onChange={event => {
              setDraft(event.target.value)
              setError(null)
            }}
            onKeyDown={event => {
              if (event.key === 'Enter' && event.nativeEvent.isComposing) event.preventDefault()
            }}
            placeholder={uiText('settings.addSitePlaceholder')}
            aria-label={uiText('settings.addSite')}
            aria-invalid={error === 'invalid' ? true : undefined}
            aria-describedby={error ? errorId : hintId}
            data-testid="allowed-sites-input"
          />
          <button type="submit" className="ghost sm" disabled={saving} data-testid="allowed-sites-add">
            {uiText('settings.addSite')}
          </button>
        </form>
        {error && (
          <p id={errorId} className="sites-error" role="alert" data-testid="allowed-sites-error">
            {error === 'invalid' ? uiText('settings.error.invalidSite') : uiText('toast.saveFailed')}
          </p>
        )}
      </div>
    </>
  )
}
