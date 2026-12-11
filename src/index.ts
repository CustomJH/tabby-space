import { CommonModule } from '@angular/common'
import { NgModule } from '@angular/core'
import { FormsModule } from '@angular/forms'
import {
    ConfigProvider,
    TabContextMenuItemProvider,
    ToolbarButtonProvider,
} from 'tabby-core'
import { SettingsTabProvider } from 'tabby-settings'
import { TabbySpaceBridge } from './adapters/tabbyBridge'
import {
    TabbySpaceConfigProvider,
    TabbySpaceContextMenuProvider,
    TabbySpaceSettingsTabProvider,
    TabbySpaceToolbarButtonProvider,
} from './providers'
import { TabbySpaceSettingsTabComponent } from './ui/settingsTab.component'
import { SpaceOverlayService } from './ui/spaceOverlay.service'

@NgModule({
    imports: [
        CommonModule,
        FormsModule,
    ],
    declarations: [
        TabbySpaceSettingsTabComponent,
    ],
    providers: [
        { provide: ConfigProvider, useClass: TabbySpaceConfigProvider, multi: true },
        { provide: ToolbarButtonProvider, useClass: TabbySpaceToolbarButtonProvider, multi: true },
        { provide: TabContextMenuItemProvider, useClass: TabbySpaceContextMenuProvider, multi: true },
        { provide: SettingsTabProvider, useClass: TabbySpaceSettingsTabProvider, multi: true },
    ],
})
export default class TabbySpaceModule {
    constructor (
        bridge: TabbySpaceBridge,
        overlay: SpaceOverlayService,
    ) {
        bridge.init()
        overlay.init()
    }
}

export * from './types'
export { SpaceManager } from './core/spaceManager'
export { ApprovalManager } from './core/approvalManager'
export { CommandRunner, stripAnsi, paginateLines } from './core/commandRunner'
export { McpProtocolHandler, MCP_TOOL_DEFINITIONS } from './mcp/protocol'
export { McpHttpServer } from './mcp/httpServer'
export {
    inspectMcpClients,
    installMcpClient,
    uninstallMcpClient,
    installAllDetectedMcpClients,
} from './mcp/clientInstaller'
export type {
    McpClientId,
    McpClientStatus,
    McpInstallBatchOptions,
    McpInstallBatchResult,
} from './mcp/clientInstaller'
export { TabbySpaceBridge } from './adapters/tabbyBridge'
export { SpaceOverlayService } from './ui/spaceOverlay.service'
