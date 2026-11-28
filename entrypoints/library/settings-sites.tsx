/**
 * The two site rows of the preferences card (extension.md §2.5): the hosts the block clip
 * entry is disabled on, and the hosts it is confined to when the allowed list is not empty
 * (extension.md §2.2). Hosts join the disabled list from the capsule's "更多" menu; the
 * allowed list is edited here, one host per row, removed one by one.
 */
import { useState } from 'react'
import { isSettingsHost, type ExtensionSettings, type SettingsPatch } from '../../core/settings'
import { uiText } from './ui-text'

export function BlockSitesRows({ settings, patch }: { settings: ExtensionSettings; patch(next: SettingsPatch): Promise<boolean> }) {
  const allowed = settings.blockAllowedSites
  const [draft, setDraft] = useState('')
  const [invalid, setInvalid] = useState(false)

  const add = () => {
    // the stored host is lower case with no path (isSettingsHost); a host already listed adds nothing
    const host = draft.trim().toLowerCase()
    if (!isSettingsHost(host)) {
      setInvalid(true)
      return
    }
    setInvalid(false)
    setDraft('')
    if (allowed.includes(host)) return
    void patch({ blockAllowedSites: [...allowed, host] })
  }

  return (
    <>
      <div className="set-r set-r-block">
        <div className="set-l">
          <b>{uiText('settings.disabledSites')}</b>
        </div>
        <span className="tag">{uiText('settings.count', { count: settings.blockDisabledSites.length })}</span>
        {settings.blockDisabledSites.length > 0 && (
          <ul className="sites">
            {settings.blockDisabledSites.map(site => (
              <li key={site}>
                <span className="site-name">{site}</span>
                <button type="button" className="ghost sm" onClick={() => void patch({ blockDisabledSites: settings.blockDisabledSites.filter(item => item !== site) })}>
                  {uiText('settings.remove')}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="set-r set-r-block">
        <div className="set-l">
          <b>{uiText('settings.allowedSites')}</b>
          <small>{uiText('settings.allowedSitesHint')}</small>
        </div>
        <span className="tag">{uiText('settings.count', { count: allowed.length })}</span>
        {allowed.length > 0 && (
          <ul className="sites" data-testid="allowed-sites-list">
            {allowed.map(site => (
              <li key={site}>
                <span className="site-name">{site}</span>
                <button type="button" className="ghost sm" onClick={() => void patch({ blockAllowedSites: allowed.filter(item => item !== site) })}>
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
            add()
          }}
        >
          <input
            className="sites-add-input"
            type="text"
            value={draft}
            onChange={event => {
              setDraft(event.target.value)
              setInvalid(false)
            }}
            placeholder={uiText('settings.addSitePlaceholder')}
            aria-label={uiText('settings.addSite')}
            data-testid="allowed-sites-input"
          />
          <button type="submit" className="ghost sm" data-testid="allowed-sites-add">
            {uiText('settings.addSite')}
          </button>
        </form>
        {invalid && (
          <p className="set-note sites-error" role="alert" data-testid="allowed-sites-error">
            {uiText('settings.error.invalidSite')}
          </p>
        )}
      </div>
    </>
  )
}
