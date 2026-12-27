import { definePlugin } from '@syncshio/kano-plugin-sdk'
import { civitaiRedProvider } from './provider'

export const civitaiRedPlugin = definePlugin({ modelMarkets: [civitaiRedProvider] })
export default civitaiRedPlugin
