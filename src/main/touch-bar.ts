import { TouchBar, nativeImage, type BrowserWindow } from 'electron'
import { touchBarModel, type TouchBarInput, type TouchBarModel } from '../shared/touch-bar'

const { TouchBarButton, TouchBarScrubber, TouchBarSpacer } = TouchBar

export interface TouchBarActions {
  back(): void
  forward(): void
  reload(): void
  address(): void
  newTab(): void
  selectTab(id: string): void
  toggleMedia(tabId: string): void
}

/** macOS's own Touch Bar pictures; on anything else (the test machine) a character stands in. */
function button(picture: string, fallback: string, click: () => void): Electron.TouchBarButton {
  const icon = process.platform === 'darwin' ? nativeImage.createFromNamedImage(picture) : nativeImage.createEmpty()
  return icon.isEmpty() ? new TouchBarButton({ label: fallback, click }) : new TouchBarButton({ icon, click })
}

/**
 * The browser's Touch Bar. Built once; after that only the parts that changed
 * are touched, and nothing at all when the bar would look the same (pages
 * report progress many times a second; the bar does not care).
 */
export class BrowserTouchBar {
  private model: TouchBarModel | null = null
  private readonly back: Electron.TouchBarButton
  private readonly forward: Electron.TouchBarButton
  private readonly reload: Electron.TouchBarButton
  private readonly address: Electron.TouchBarButton
  private readonly add: Electron.TouchBarButton
  private readonly tabs: Electron.TouchBarScrubber
  private readonly media: Electron.TouchBarButton
  private hasMedia = false

  constructor(
    private readonly win: BrowserWindow,
    actions: TouchBarActions,
  ) {
    this.back = button('NSTouchBarGoBackTemplate', '‹', () => actions.back())
    this.forward = button('NSTouchBarGoForwardTemplate', '›', () => actions.forward())
    this.reload = button('NSTouchBarRefreshTemplate', '↻', () => actions.reload())
    this.address = new TouchBarButton({ label: '', click: () => actions.address() })
    this.add = button('NSTouchBarAddTemplate', '+', () => actions.newTab())
    this.media = new TouchBarButton({ label: '', click: () => this.model?.media && actions.toggleMedia(this.model.media.tabId) })
    this.tabs = new TouchBarScrubber({
      items: [],
      mode: 'free',
      selectedStyle: 'outline',
      overlayStyle: 'none',
      showArrowButtons: false,
      continuous: false,
      select: (index) => {
        const tab = this.model?.tabs[index]
        if (tab) actions.selectTab(tab.id)
      },
    })
    this.install()
  }

  /** (Re)build the row. Only needed when the play/pause button comes or goes. */
  private install() {
    if (this.win.isDestroyed()) return
    const items: NonNullable<Electron.TouchBarConstructorOptions['items']> = [this.back, this.forward, this.reload, new TouchBarSpacer({ size: 'small' }), this.address, this.add]
    if (this.hasMedia) items.push(this.media)
    items.push(new TouchBarSpacer({ size: 'small' }), this.tabs)
    this.win.setTouchBar(new TouchBar({ items }))
  }

  update(input: TouchBarInput): void {
    const next = touchBarModel(input)
    const prev = this.model
    if (prev?.signature === next.signature) return
    this.model = next
    if (prev?.canGoBack !== next.canGoBack) this.back.enabled = next.canGoBack
    if (prev?.canGoForward !== next.canGoForward) this.forward.enabled = next.canGoForward
    if (prev?.address !== next.address) this.address.label = next.address
    if (JSON.stringify(prev?.tabs) !== JSON.stringify(next.tabs)) this.tabs.items = next.tabs.map((t) => ({ label: t.label }))
    if (next.media) this.media.label = next.media.playing ? '❙❙ Pause' : '▶ Play'
    if (!!next.media !== this.hasMedia) {
      this.hasMedia = !!next.media
      this.install()
    }
  }

  /** For the automated tests: what is on the bar right now. */
  shown(): TouchBarModel | null {
    return this.model
  }
}
