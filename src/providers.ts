import { Injectable } from '@angular/core'
import {
    BaseTabComponent,
    ConfigProvider,
    MenuItemOptions,
    TabContextMenuItemProvider,
    ToolbarButton,
    ToolbarButtonProvider,
} from 'tabby-core'
import { SettingsTabProvider } from 'tabby-settings'
import { TabbySpaceBridge } from './adapters/tabbyBridge'
import { DEFAULT_TABBY_SPACE_CONFIG } from './types'
import { TabbySpaceSettingsTabComponent } from './ui/settingsTab.component'
import { SPACE_TRIGGER_SVG } from './ui/icons'
import { SpaceOverlayService } from './ui/spaceOverlay.service'

@Injectable()
export class TabbySpaceConfigProvider extends ConfigProvider {
    defaults = {
        tabbySpace: {
            ...DEFAULT_TABBY_SPACE_CONFIG,
            userSpaces: DEFAULT_TABBY_SPACE_CONFIG.userSpaces.map(s => ({ ...s })),
        },
    }

    platformDefaults = {}
}

@Injectable()
export class TabbySpaceToolbarButtonProvider extends ToolbarButtonProvider {
    constructor (private readonly overlay: SpaceOverlayService) {
        super()
    }

    provide (): ToolbarButton[] {
        return [
            {
                icon: `<span class="ts-top-icon" data-ts-space-trigger="1">${SPACE_TRIGGER_SVG}</span>`,
                title: 'Spaces (Tabby Space & MCP)',
                // Positive weight places this button in Tabby's rightToolbarButtons alongside sync & settings (weight 10).
                weight: 5,
                click: () => {
                    this.overlay.toggleOverview()
                },
            },
        ]
    }
}

@Injectable()
export class TabbySpaceContextMenuProvider extends TabContextMenuItemProvider {
    weight = 10

    constructor (private readonly bridge: TabbySpaceBridge) {
        super()
    }

    async getItems (tab: BaseTabComponent): Promise<MenuItemOptions[]> {
        const tabId = this.bridge.getTabId(tab)
        const current = this.bridge.spaceManager.getTab(tabId)
        const spaces = this.bridge.spaceManager.listSpaces()
        if (spaces.length <= 1) {
            return []
        }

        const submenu: MenuItemOptions[] = spaces
            .filter(s => s.id !== current?.spaceId)
            .map(space => ({
                label: space.kind === 'agent' ? `[Agent] ${space.name}` : space.name,
                click: () => {
                    this.bridge.spaceManager.moveTabToSpace(tabId, space.id)
                },
            }))

        if (submenu.length === 0) {
            return []
        }

        return [
            {
                label: this.bridge.t('contextMenu.moveToSpace'),
                submenu,
            },
        ]
    }
}

@Injectable()
export class TabbySpaceSettingsTabProvider extends SettingsTabProvider {
    id = 'tabby-space'
    icon = 'layer-group'
    title = 'Spaces & MCP'
    weight = 20

    getComponentType (): any {
        return TabbySpaceSettingsTabComponent
    }
}
